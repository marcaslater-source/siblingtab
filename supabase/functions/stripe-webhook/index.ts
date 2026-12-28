// SiblingTab billing, part 2: Stripe tells us when a subscription starts, renews, fails or ends,
// and this keeps the family's plan status up to date. Edge Function "stripe-webhook".
// IMPORTANT: turn "Verify JWT" OFF for this one (Stripe is not a SiblingTab user). Safety comes
// from checking Stripe's signature instead, so a request without a valid signature is rejected.
//
// Secrets: STRIPE_WEBHOOK_SECRET (whsec_..., from the Stripe webhook endpoint). Supabase fills in the rest.
// Stripe events to send: checkout.session.completed, customer.subscription.created,
// customer.subscription.updated, customer.subscription.deleted, invoice.paid
// (invoice.paid records the first time a family actually paid money, for partner codes, and gives the
// family that referred it a free month: see "Family referral codes" in STRIPE.md).
// Optional: REFERRAL_COUPON_ID (set = family referral codes on), REFERRAL_CREDIT_CENTS (default 800 = one month).

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

// Checks Stripe's "Stripe-Signature" header (HMAC-SHA256 of "<timestamp>.<body>") and that it is recent.
export async function verifySignature(payload: string, header: string, secret: string, nowSec = Math.floor(Date.now() / 1000), tolerance = 300) {
  const parts = header.split(',').map((p) => p.split('=') as [string, string]);
  const t = parts.find((p) => p[0] === 't')?.[1];
  const sigs = parts.filter((p) => p[0] === 'v1').map((p) => p[1]);
  if (!t || !sigs.length || Math.abs(nowSec - Number(t)) > tolerance) return false;
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const expected = hex(await crypto.subtle.sign('HMAC', key, enc.encode(t + '.' + payload)));
  return sigs.some((s) => s.length === expected.length && [...s].reduce((d, c, i) => d | (c.charCodeAt(0) ^ expected.charCodeAt(i)), 0) === 0);
}

const iso = (s: any) => (typeof s === 'number' ? new Date(s * 1000).toISOString() : null);

// The partner promotion code a family used at checkout (e.g. "AMICANEWMARKET"), or null.
// Needs the subscription fetched with expand[]=discounts.promotion_code; otherwise only IDs are there.
export function promoCode(sub: any): string | null {
  const list = [...((sub && Array.isArray(sub.discounts)) ? sub.discounts : []), sub && sub.discount];
  for (const d of list) {
    const pc = d && typeof d === 'object' ? d.promotion_code : null;
    if (pc && typeof pc === 'object' && typeof pc.code === 'string' && pc.code) return pc.code.toUpperCase();
  }
  return null;
}

// Turns a Stripe subscription into the row we store.
export function subscriptionRow(sub: any, familyId: string) {
  const item = sub.items && sub.items.data && sub.items.data[0];
  return {
    family_id: familyId,
    stripe_customer_id: typeof sub.customer === 'string' ? sub.customer : sub.customer && sub.customer.id,
    stripe_subscription_id: sub.id,
    status: sub.status,
    trial_end: iso(sub.trial_end),
    current_period_end: iso(sub.current_period_end ?? (item && item.current_period_end)),
    cancel_at_period_end: !!sub.cancel_at_period_end,
    updated_at: new Date().toISOString()
  };
}

// Give a month, get a month. When a family that signed up with another family's referral code pays real money,
// the referring family gets a credit of one month ($8) on its Stripe account, used on its next bill(s).
// Happens once per referred family (referral_credited_at). Returns false if something failed, so Stripe retries.
export async function creditReferrer(customer: string, url: string, svc: string, env: Record<string, string | undefined>, fetchFn: typeof fetch): Promise<boolean> {
  const h = { Authorization: 'Bearer ' + svc, apikey: svc, 'Content-Type': 'application/json' };
  const me = await fetchFn(url + '/rest/v1/family_billing?select=family_id,promo_code,referral_credited_at&stripe_customer_id=eq.' + encodeURIComponent(customer), { headers: h });
  if (!me.ok) return false;
  const row = (await me.json())[0];
  if (!row || !row.promo_code || row.referral_credited_at) return true;
  const ref = await fetchFn(url + '/rest/v1/family_billing?select=family_id,stripe_customer_id&referral_code=eq.' + encodeURIComponent(row.promo_code), { headers: h });
  if (!ref.ok) return false;
  const giver = (await ref.json())[0];
  if (!giver || !giver.stripe_customer_id || giver.family_id === row.family_id) return true; // a partner code, or no one to credit
  const sk = env.STRIPE_SECRET_KEY;
  if (!sk) return false;
  const cents = String(parseInt(env.REFERRAL_CREDIT_CENTS || '800', 10) || 800);
  const c = await fetchFn('https://api.stripe.com/v1/customers/' + encodeURIComponent(giver.stripe_customer_id) + '/balance_transactions', {
    method: 'POST',
    // Same key on a retry, so Stripe never gives the same free month twice.
    headers: { Authorization: 'Bearer ' + sk, 'Content-Type': 'application/x-www-form-urlencoded', 'Idempotency-Key': 'referral-credit-' + row.family_id },
    body: new URLSearchParams({
      amount: '-' + cents, currency: 'cad', description: 'Free month for referring a family to SiblingTab',
      'metadata[kind]': 'family_referral', 'metadata[referred_family_id]': row.family_id
    }).toString()
  });
  if (!c.ok) return false;
  const done = await fetchFn(url + '/rest/v1/family_billing?family_id=eq.' + row.family_id, {
    method: 'PATCH', headers: { ...h, Prefer: 'return=minimal' },
    body: JSON.stringify({ referral_credited_at: new Date().toISOString() })
  });
  return done.ok;
}

export async function handle(req: Request, env: Record<string, string | undefined>, fetchFn: typeof fetch = fetch): Promise<Response> {
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405 });
  const url = env.SUPABASE_URL, svc = env.SUPABASE_SERVICE_ROLE_KEY, secret = env.STRIPE_WEBHOOK_SECRET;
  if (!url || !svc || !secret) return new Response('not set up', { status: 503 });

  const payload = await req.text();
  if (!(await verifySignature(payload, req.headers.get('Stripe-Signature') || '', secret))) return new Response('bad signature', { status: 400 });
  let event: any;
  try { event = JSON.parse(payload); } catch { return new Response('bad json', { status: 400 }); }

  const obj = event.data && event.data.object;
  let sub: any = null, familyId: string | null = null;
  if (event.type === 'checkout.session.completed' && obj && obj.mode === 'subscription' && obj.subscription) {
    // The session only names the subscription; ask Stripe for the full details.
    const sk = env.STRIPE_SECRET_KEY;
    if (!sk) return new Response('not set up', { status: 503 });
    const r = await fetchFn('https://api.stripe.com/v1/subscriptions/' + encodeURIComponent(obj.subscription) +
      '?expand[]=discounts.promotion_code', { headers: { Authorization: 'Bearer ' + sk } });
    if (!r.ok) return new Response('retry', { status: 502 });
    sub = await r.json();
    familyId = obj.client_reference_id || (sub.metadata && sub.metadata.family_id) || null;
  } else if (/^customer\.subscription\.(created|updated|deleted)$/.test(event.type) && obj) {
    sub = obj;
    familyId = (sub.metadata && sub.metadata.family_id) || null;
  } else if (event.type === 'invoice.paid' && obj && obj.amount_paid > 0 && typeof obj.customer === 'string') {
    // First real payment (not the $0 trial or free-month invoices). Only fills an empty first_paid_at.
    const paidAt = iso(obj.status_transitions && obj.status_transitions.paid_at) || new Date().toISOString();
    const r = await fetchFn(url + '/rest/v1/family_billing?stripe_customer_id=eq.' + encodeURIComponent(obj.customer) + '&first_paid_at=is.null', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + svc, apikey: svc, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ first_paid_at: paidAt })
    });
    if (!r.ok) return new Response('retry', { status: 502 });
    if (!env.REFERRAL_COUPON_ID) return new Response('ok', { status: 200 });
    return (await creditReferrer(obj.customer, url, svc, env, fetchFn)) ? new Response('ok', { status: 200 }) : new Response('retry', { status: 502 });
  } else {
    return new Response('ignored', { status: 200 });
  }
  if (!familyId || !/^[0-9a-f-]{36}$/i.test(familyId)) return new Response('no family', { status: 200 });

  const row: Record<string, unknown> = subscriptionRow(sub, familyId);
  // Only set the code when we can see it, so later updates never wipe it.
  const code = promoCode(sub);
  if (code) row.promo_code = code;
  const save = await fetchFn(url + '/rest/v1/family_billing?on_conflict=family_id', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + svc, apikey: svc, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify(row)
  });
  // A non-2xx makes Stripe retry later, which is what we want if the database hiccups.
  return save.ok ? new Response('ok', { status: 200 }) : new Response('retry', { status: 502 });
}

// @ts-ignore: Deno is provided by Supabase when the function runs
if (typeof Deno !== 'undefined') Deno.serve((req: Request) => handle(req, Deno.env.toObject()));
