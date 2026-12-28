// SiblingTab billing, part 1: starts a Stripe Checkout page or the Stripe billing portal.
// Edge Function "stripe-checkout". Leave "Verify JWT" ON (only signed-in people can call it).
// Body: { family_id, action: 'checkout' | 'portal' }  -> returns { url } to send the browser to.
//       { family_id, action: 'referral' } -> returns { code }: the family's "give a month, get a month" code.
// Only the person who started the family space (its owner) can do this.
//
// Secrets (Edge Functions -> Secrets):
//   STRIPE_SECRET_KEY   sk_test_... while testing (sk_live_... only at launch)
// Optional: STRIPE_PRICE_ID (use a price made in the Stripe Dashboard; otherwise $8 CAD/month is built in),
//           TRIAL_DAYS (default 14), APP_URL (default https://app.siblingtab.com/)
//           STRIPE_AUTOMATIC_TAX=on adds GST/HST on top of the price, worked out by Stripe Tax from the
//           family's billing address. Leave it unset until SiblingTab has a GST/HST number (see STRIPE.md).
//           REFERRAL_COUPON_ID turns family referral codes on (the Stripe coupon a referred family gets,
//           e.g. "First month free"). Unset = referral codes off. See STRIPE.md.
// Supabase fills in SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY by itself.

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}
const form = (o: Record<string, string>) => new URLSearchParams(o).toString();

// A family's referral code, e.g. "SIBK7M2QX". Worked out from the family ID, so asking twice gives the same code
// (and Stripe's idempotency key can't make two). No 0/O/1/I/L, so it's easy to read out or type.
const ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export async function referralCode(familyId: string, attempt = 0): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('siblingtab-referral:' + familyId + ':' + attempt)));
  let out = 'SIB';
  for (let i = 0; i < 6; i++) out += ALPHA[d[i] % ALPHA.length];
  return out;
}

export async function handle(req: Request, env: Record<string, string | undefined>, fetchFn: typeof fetch = fetch): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'bad_request' }, 405);
  const url = env.SUPABASE_URL, svc = env.SUPABASE_SERVICE_ROLE_KEY, sk = env.STRIPE_SECRET_KEY;
  if (!url || !svc || !sk) return json({ error: 'not_set_up' }, 503);

  const auth = req.headers.get('Authorization') || '';
  const who = await fetchFn(url + '/auth/v1/user', { headers: { Authorization: auth, apikey: svc } });
  if (!who.ok) return json({ error: 'not_signed_in' }, 401);
  const user = await who.json();
  if (!user || !user.id) return json({ error: 'not_signed_in' }, 401);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: 'bad_request' }, 400); }
  const fid = body && body.family_id, action = body && body.action;
  if (typeof fid !== 'string' || !/^[0-9a-f-]{36}$/i.test(fid) || !['checkout', 'portal', 'referral'].includes(action)) {
    return json({ error: 'bad_request' }, 400);
  }

  const svcHeaders = { Authorization: 'Bearer ' + svc, apikey: svc, 'Content-Type': 'application/json' };
  // Must be the owner of this family.
  const mem = await fetchFn(`${url}/rest/v1/family_members?select=role&family_id=eq.${fid}&user_id=eq.${user.id}&left_at=is.null`, { headers: svcHeaders });
  if (!mem.ok) return json({ error: 'unavailable' }, 502);
  const rows = await mem.json();
  if (!Array.isArray(rows) || !rows.length || rows[0].role !== 'owner') return json({ error: 'owner_only' }, 403);

  const stripe = (path: string, params: Record<string, string>) => fetchFn('https://api.stripe.com/v1/' + path, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + sk, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form(params)
  });
  const app = env.APP_URL || 'https://app.siblingtab.com/';

  // Existing billing row?
  const br = await fetchFn(`${url}/rest/v1/family_billing?select=${action === 'referral' ? 'stripe_customer_id,status,referral_code' : 'stripe_customer_id,status'}&family_id=eq.${fid}`, { headers: svcHeaders });
  if (!br.ok) return json({ error: 'unavailable' }, 502);
  const billing = (await br.json())[0] || null;
  let customer: string | null = billing && billing.stripe_customer_id;

  if (action === 'referral') {
    // Give a month, get a month: a Stripe promotion code that gives a new family the referral coupon
    // (first paid month free). The family that shared it gets a free month once the new family has paid
    // real money (stripe-webhook does that). Only families with a plan get a code.
    const coupon = env.REFERRAL_COUPON_ID;
    if (!coupon) return json({ error: 'not_set_up' }, 503);
    if (billing && billing.referral_code) return json({ code: billing.referral_code });
    if (!billing || !['trialing', 'active', 'past_due'].includes(billing.status)) return json({ error: 'no_plan' }, 409);
    let made: any = null;
    for (let attempt = 0; attempt < 3 && !made; attempt++) {
      const code = await referralCode(fid, attempt);
      const r = await fetchFn('https://api.stripe.com/v1/promotion_codes', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + sk, 'Content-Type': 'application/x-www-form-urlencoded',
          'Idempotency-Key': 'referral-code-' + fid + '-' + attempt,
          'Stripe-Version': '2025-09-30.clover' // the version that takes promotion[coupon]
        },
        body: form({
          code, 'promotion[type]': 'coupon', 'promotion[coupon]': coupon,
          'restrictions[first_time_transaction]': 'true', // new families only
          'metadata[kind]': 'family_referral', 'metadata[referrer_family_id]': fid
        })
      });
      if (r.ok) made = await r.json();
      else if (r.status !== 400) return json({ error: 'unavailable' }, 502); // 400 = code taken: try the next one
    }
    if (!made || !made.code) return json({ error: 'unavailable' }, 502);
    const keep = await fetchFn(`${url}/rest/v1/family_billing?family_id=eq.${fid}`, {
      method: 'PATCH',
      headers: { ...svcHeaders, Prefer: 'return=minimal' },
      body: JSON.stringify({ referral_code: made.code.toUpperCase(), referral_promo_id: made.id })
    });
    if (!keep.ok) return json({ error: 'unavailable' }, 502);
    return json({ code: made.code.toUpperCase() });
  }

  if (!customer) {
    const c = await stripe('customers', { email: user.email || '', 'metadata[family_id]': fid });
    if (!c.ok) return json({ error: 'unavailable' }, 502);
    customer = (await c.json()).id;
    const save = await fetchFn(url + '/rest/v1/family_billing?on_conflict=family_id', {
      method: 'POST',
      headers: { ...svcHeaders, Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ family_id: fid, stripe_customer_id: customer })
    });
    if (!save.ok) return json({ error: 'unavailable' }, 502);
  }

  if (action === 'portal') {
    const p = await stripe('billing_portal/sessions', { customer: customer!, return_url: app + '#/f/' + fid + '/family' });
    if (!p.ok) return json({ error: 'unavailable' }, 502);
    return json({ url: (await p.json()).url });
  }

  if (billing && ['trialing', 'active', 'past_due'].includes(billing.status)) return json({ error: 'already_subscribed' }, 409);
  const trial = String(parseInt(env.TRIAL_DAYS || '14', 10) || 14);
  const params: Record<string, string> = {
    mode: 'subscription', customer: customer!, client_reference_id: fid,
    success_url: app + '#/f/' + fid + '/family', cancel_url: app + '#/f/' + fid + '/family',
    'subscription_data[trial_period_days]': trial, 'subscription_data[metadata][family_id]': fid,
    'line_items[0][quantity]': '1', billing_address_collection: 'auto',
    // Shows an "Add promotion code" box, for partner codes like AMICANEWMARKET (see STRIPE.md).
    // Only codes that are switched on in Stripe work; with none switched on, nothing changes for families.
    allow_promotion_codes: 'true'
  };
  const tax = env.STRIPE_AUTOMATIC_TAX === 'on';
  if (env.STRIPE_PRICE_ID) params['line_items[0][price]'] = env.STRIPE_PRICE_ID;
  else {
    params['line_items[0][price_data][currency]'] = 'cad';
    params['line_items[0][price_data][unit_amount]'] = '800';
    params['line_items[0][price_data][recurring][interval]'] = 'month';
    params['line_items[0][price_data][product_data][name]'] = 'SiblingTab family plan';
    if (tax) {
      // $8 plus tax (Marc's choice, Dec 14 2026). Tax code: SaaS, personal use.
      params['line_items[0][price_data][tax_behavior]'] = 'exclusive';
      params['line_items[0][price_data][product_data][tax_code]'] = 'txcd_10103000';
    }
  }
  if (tax) {
    params['automatic_tax[enabled]'] = 'true';
    params.billing_address_collection = 'required'; // Stripe needs the province to pick the rate
    params['customer_update[address]'] = 'auto';
  }
  const s = await stripe('checkout/sessions', params);
  if (!s.ok) return json({ error: 'unavailable' }, 502);
  return json({ url: (await s.json()).url });
}

// @ts-ignore: Deno is provided by Supabase when the function runs
if (typeof Deno !== 'undefined') Deno.serve((req: Request) => handle(req, Deno.env.toObject()));
