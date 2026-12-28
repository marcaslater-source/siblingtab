# Stripe billing (test mode first)

SiblingTab uses **Stripe Billing with Checkout**, not Stripe Connect: families pay SiblingTab a subscription,
and no money moves between siblings. Defaults: $8 CAD/month, 14-day free trial, one plan per family,
managed by the person who started the family space (the owner). Card details only ever go to Stripe's own pages.
The publishable key (`pk_...`) is **not needed**, because the server creates the hosted Checkout page.

Use a SiblingTab-only Stripe account, never Need the Heat's. Never put keys in files, chat or git.

## What was added
- `supabase/migrations/008_billing.sql`: `family_billing` table (members can read their plan status; only the functions write).
- `supabase/functions/stripe-checkout`: opens Stripe Checkout or the Stripe customer portal. Keep "Verify JWT" ON.
- `supabase/functions/stripe-webhook`: receives Stripe's notices and updates the plan status. Turn "Verify JWT" OFF (it checks Stripe's signature instead).
- App: a "Plan" card on the Family tab (hidden until the table exists). Nothing is blocked behind payment yet.
- Tests: `node --experimental-strip-types tests/stripe.test.js`

## Turning the Plan card on or off
The Plan card and "Start free trial" button are hidden unless `billingEnabled: true` in `app/config.js` (it ships as `false`). To switch it on, set it to `true`, bump the `?v=` numbers in `index.html` and the cache name in `sw.js`, and merge. Do this only after live keys are in place (step 6).

## Setup order
1. Supabase SQL Editor: run `008_billing.sql`.
2. Secrets already set: `STRIPE_SECRET_KEY` (`sk_test_...`). Optional: `TRIAL_DAYS`, `STRIPE_PRICE_ID`, `APP_URL`.
3. Deploy both functions (`stripe-webhook` without JWT verification).
4. Stripe Dashboard (test mode) -> Developers -> Webhooks -> Add endpoint:
   URL `https://oeoztluulroglfbvwyon.supabase.co/functions/v1/stripe-webhook`, events
   `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`.
   Copy the signing secret (`whsec_...`) into the Supabase secret `STRIPE_WEBHOOK_SECRET`.
5. Test: Family tab -> Start free trial -> card `4242 4242 4242 4242`, any future date and CVC. The Plan card should show the trial.
   Then "Manage billing" to cancel. Failure card: `4000 0000 0000 0341`.
6. Going live later: new `sk_live_` key and webhook secret, and Stripe business details (registered name, bank). Taxes (GST/HST) to be decided with the accountant.

## GST/HST: switching on "$8 plus tax" (prepared Dec 14 2026, OFF)
Marc chose **$8 plus HST** (tax added on top, not included). SiblingTab has no GST/HST number yet, so this stays off.
You can't charge GST/HST without a number. When the number arrives (ask the accountant for its start date):
1. Stripe Dashboard (live) -> Tax: turn on Stripe Tax, set the head office address, and add a Canada registration
   with the GST/HST number. Turn on "include tax ID on invoices" if offered.
2. Supabase -> Edge Functions -> Secrets: add `STRIPE_AUTOMATIC_TAX` = `on`, then redeploy `stripe-checkout`
   (merging does not deploy the functions). New checkouts then ask for a billing address and add 5% to 15%
   by province (13% in Ontario, so $9.04 a month).
3. `app/config.js`: set `pricePlusTax: true`, bump the `?v=` numbers and the `sw.js` cache name, and merge.
4. Website: change "$8 CAD a month" to "$8 CAD a month plus tax" in `landing-page/index.html`
   (hero box, FAQ, and the `offers` description in the JSON-LD), and merge.
5. Families who started before the switch are not taxed automatically. In Stripe, turn on automatic tax for
   each existing subscription (it needs the customer's address), or ask the accountant how to handle them.
6. If you use `STRIPE_PRICE_ID` instead of the built-in price, set that price's tax behaviour to "Exclusive".

## Partner codes (prepared Dec 21 2026)
Partners who send families to SiblingTab (first one: Amica Newmarket) each get their own Stripe promotion code,
for example `AMICANEWMARKET`. A family types it on the Stripe checkout page ("Add promotion code") and gets the
coupon's discount. Nothing is paid to a partner by Stripe: Marc pays partners himself, based on the App stats page.
No paid affiliate software.

What this change does:
- `stripe-checkout` shows the "Add promotion code" box (`allow_promotion_codes`). Only codes switched on in Stripe work.
- `stripe-webhook` saves the code a family used (`family_billing.promo_code`) and the date it first paid real
  money (`first_paid_at`, from `invoice.paid` with an amount over $0, so the trial and a free month don't count).
- `011_partner_codes.sql` adds those two columns and `owner_promo_stats()`.
- App stats page (owner only): a "Partner codes" table with Signed up, On trial, Paid and Cancelled per code.

Turning it on (in this order):
1. Supabase SQL Editor: run `011_partner_codes.sql`.
2. Redeploy `stripe-checkout` and `stripe-webhook` (merging does not deploy the functions; keep "Verify JWT" OFF on the webhook).
3. Stripe Dashboard (live) -> Developers -> Webhooks -> the SiblingTab endpoint: add the event `invoice.paid`.
Already in Stripe (made Dec 22 2026): coupon "First month free" (100% off for 1 month, so the first paid month
after the 14-day trial is free) with promotion code `AMICANEWMARKET` (first-time customers only). The code shows
as Active in Stripe, but families can't use it until steps 1-3 are done, because checkout has no code box before that.
To pause a code later: Coupons -> First month free -> the code's ... menu -> Archive.

Adding another partner later: Coupons -> the partner coupon -> Promotion codes -> New, with a code like
`PARTNERNAME`, "Eligible for first-time order only" ticked, and metadata `partner` = the partner's name.
Stripe's own coupon page also shows how many times each code was used.

## Family referral codes: give a month, get a month (prepared Dec 28 2026, OFF)
A family with a plan can get its own code on the Family tab (Plan card -> "Get our family code"), for example
`SIBK7M2QX`, and send it to another family by text, email or copy. The new family types it on the Stripe checkout
page ("Add promotion code") and gets its first paid month free (the same "First month free" coupon as
`AMICANEWMARKET`, new families only). Once that family has paid real money for the first time, the family that
shared the code gets a free month: a $8 credit on its Stripe account, used on its next bill. Only one free month
per family referred, and only once that family has actually paid, so trials alone earn nothing.

What this change does:
- `stripe-checkout` action `referral` (owner only, family must have a plan): makes the family's Stripe promotion
  code on the referral coupon and saves it. Asking again gives the same code.
- `stripe-webhook`: on `invoice.paid` (real money), if the family used another family's code, adds the $8 credit
  to that family's Stripe customer balance (once; Stripe idempotency key per referred family).
- `012_family_referrals.sql`: `referral_code`, `referral_promo_id` and `referral_credited_at` on `family_billing`;
  App stats shows all referral codes as one "Family referrals" row and counts free months given.
- App: "Give a month, get a month" on the Plan card, hidden unless `referralsEnabled: true` in `app/config.js`.
- Tests: `node --experimental-strip-types tests/stripe.test.js`

Turning it on (in this order):
1. Supabase SQL Editor: run `012_family_referrals.sql`.
2. Supabase -> Edge Functions -> Secrets: add `REFERRAL_COUPON_ID` = `ugPDIOZH` (the "First month free" coupon).
   This one secret switches both functions on. Optional: `REFERRAL_CREDIT_CENTS` (default 800 = one month).
3. Redeploy `stripe-checkout` and `stripe-webhook` (keep "Verify JWT" OFF on the webhook).
4. `app/config.js`: set `referralsEnabled: true`, bump the `?v=` numbers and the `sw.js` cache name, and merge.
To turn it off again: set `referralsEnabled: false` (merge) and remove `REFERRAL_COUPON_ID`. Codes already made
can be archived in Stripe under the coupon's promotion codes.
If "$8 plus tax" is switched on later, the $8 credit covers most but not all of a taxed month ($9.04 in Ontario);
set `REFERRAL_CREDIT_CENTS` to 904 then if a full month should be free.
