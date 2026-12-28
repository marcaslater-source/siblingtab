// Run with: node --experimental-strip-types tests/stripe.test.js   (Node 22+)
// Tests the two Stripe functions with fake Supabase and fake Stripe (nothing real is called).
const assert = require('assert');
const crypto = require('crypto');
(async () => {
  const co = await import('../supabase/functions/stripe-checkout/index.ts');
  const wh = await import('../supabase/functions/stripe-webhook/index.ts');
  const FID = '11111111-1111-1111-1111-111111111111';
  const reply = (o, status = 200) => new Response(JSON.stringify(o), { status });
  const env = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'svc', STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_test' };

  // ---- checkout
  function fake({ role = 'owner', billing = [], signedIn = true } = {}) {
    const calls = [];
    const f = async (url, init) => {
      url = String(url); calls.push({ url, init });
      if (url.endsWith('/auth/v1/user')) return signedIn ? reply({ id: 'u1', email: 'a@b.c' }) : reply({}, 401);
      if (url.includes('/rest/v1/family_members')) return reply(role ? [{ role }] : []);
      if (url.includes('/rest/v1/family_billing?select')) return reply(billing);
      if (url.includes('/rest/v1/family_billing')) return reply({}, 201);
      if (url.endsWith('/v1/customers')) return reply({ id: 'cus_1' });
      if (url.endsWith('/checkout/sessions')) return reply({ url: 'https://checkout.stripe.com/c/1' });
      if (url.endsWith('/billing_portal/sessions')) return reply({ url: 'https://billing.stripe.com/p/1' });
      throw new Error('unexpected ' + url);
    };
    return { f, calls };
  }
  const req = (body, h = { Authorization: 'Bearer t' }) => new Request('https://x/f', { method: 'POST', headers: h, body: JSON.stringify(body) });

  let t = fake(); let res = await co.handle(req({ family_id: FID, action: 'checkout' }), env, t.f);
  assert.strictEqual(res.status, 200);
  assert.strictEqual((await res.json()).url, 'https://checkout.stripe.com/c/1');
  const sess = t.calls.find((c) => c.url.endsWith('/checkout/sessions')).init.body;
  assert.ok(sess.includes('trial_period_days%5D=14') && sess.includes('unit_amount%5D=800') && sess.includes('cad'), 'trial, $8, CAD');
  assert.ok(!sess.includes('sk_test'), 'no secrets in body');
  assert.ok(!sess.includes('automatic_tax'), 'no tax unless switched on');
  assert.strictEqual(new URLSearchParams(sess).get('allow_promotion_codes'), 'true', 'promo code box shown');

  t = fake(); res = await co.handle(req({ family_id: FID, action: 'checkout' }), { ...env, STRIPE_AUTOMATIC_TAX: 'on' }, t.f);
  assert.strictEqual(res.status, 200);
  const taxed = new URLSearchParams(t.calls.find((c) => c.url.endsWith('/checkout/sessions')).init.body);
  assert.strictEqual(taxed.get('automatic_tax[enabled]'), 'true');
  assert.strictEqual(taxed.get('billing_address_collection'), 'required');
  assert.strictEqual(taxed.get('customer_update[address]'), 'auto');
  assert.strictEqual(taxed.get('line_items[0][price_data][tax_behavior]'), 'exclusive', '$8 plus tax');
  assert.strictEqual(taxed.get('line_items[0][price_data][unit_amount]'), '800');

  t = fake({ role: 'member' }); res = await co.handle(req({ family_id: FID, action: 'checkout' }), env, t.f);
  assert.strictEqual(res.status, 403);
  t = fake({ signedIn: false }); res = await co.handle(req({ family_id: FID, action: 'checkout' }), env, t.f);
  assert.strictEqual(res.status, 401);
  t = fake(); res = await co.handle(req({ family_id: 'nope', action: 'checkout' }), env, t.f);
  assert.strictEqual(res.status, 400);
  t = fake({ billing: [{ stripe_customer_id: 'cus_9', status: 'active' }] });
  res = await co.handle(req({ family_id: FID, action: 'checkout' }), env, t.f);
  assert.strictEqual(res.status, 409);
  res = await co.handle(req({ family_id: FID, action: 'portal' }), env, t.f);
  assert.strictEqual((await res.json()).url, 'https://billing.stripe.com/p/1');
  res = await co.handle(req({ family_id: FID, action: 'checkout' }), { ...env, STRIPE_SECRET_KEY: undefined }, t.f);
  assert.strictEqual(res.status, 503);

  // ---- webhook
  const sign = (payload, secret = env.STRIPE_WEBHOOK_SECRET, ts = Math.floor(Date.now() / 1000)) =>
    `t=${ts},v1=${crypto.createHmac('sha256', secret).update(ts + '.' + payload).digest('hex')}`;
  const sub = { id: 'sub_1', customer: 'cus_1', status: 'trialing', trial_end: 1800000000, current_period_end: 1800000000, cancel_at_period_end: false, metadata: { family_id: FID } };
  function wfake(ok = true) {
    const calls = [];
    return { calls, f: async (url, init) => { calls.push({ url: String(url), init }); return String(url).includes('api.stripe.com') ? reply(sub) : new Response('', { status: ok ? 201 : 500 }); } };
  }
  const post = (payload, sig) => new Request('https://x/w', { method: 'POST', headers: { 'Stripe-Signature': sig }, body: payload });

  let p = JSON.stringify({ type: 'customer.subscription.updated', data: { object: sub } });
  let w = wfake(); res = await wh.handle(post(p, sign(p)), env, w.f);
  assert.strictEqual(res.status, 200);
  const saved = JSON.parse(w.calls[0].init.body);
  assert.strictEqual(saved.family_id, FID); assert.strictEqual(saved.status, 'trialing'); assert.strictEqual(saved.stripe_customer_id, 'cus_1');

  res = await wh.handle(post(p, sign(p, 'whsec_wrong')), env, wfake().f); assert.strictEqual(res.status, 400);
  res = await wh.handle(post(p, sign(p, env.STRIPE_WEBHOOK_SECRET, 1000)), env, wfake().f); assert.strictEqual(res.status, 400, 'old timestamp');
  res = await wh.handle(post(p + ' ', sign(p)), env, wfake().f); assert.strictEqual(res.status, 400, 'tampered body');
  res = await wh.handle(post(p, sign(p)), env, wfake(false).f); assert.strictEqual(res.status, 502, 'db failure -> Stripe retries');

  p = JSON.stringify({ type: 'checkout.session.completed', data: { object: { mode: 'subscription', subscription: 'sub_1', client_reference_id: FID } } });
  w = wfake(); res = await wh.handle(post(p, sign(p)), env, w.f);
  assert.strictEqual(res.status, 200); assert.ok(w.calls[0].url.includes('/subscriptions/sub_1'));

  assert.ok(w.calls[0].url.includes('expand[]=discounts.promotion_code'), 'asks Stripe for the promo code');
  assert.ok(!('promo_code' in JSON.parse(w.calls[1].init.body)), 'no code used -> promo_code left alone');

  // Partner code used at checkout -> saved with the family's plan.
  const subCode = { ...sub, discounts: [{ id: 'di_1', promotion_code: { id: 'promo_1', code: 'AmicaNewmarket' } }] };
  const wc = []; res = await wh.handle(post(p, sign(p)), env, async (url, init) => { wc.push({ url: String(url), init });
    return String(url).includes('api.stripe.com') ? reply(subCode) : new Response('', { status: 201 }); });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(JSON.parse(wc[1].init.body).promo_code, 'AMICANEWMARKET');
  assert.strictEqual(wh.promoCode({ discounts: ['di_1'] }), null, 'unexpanded IDs give no code');
  assert.strictEqual(wh.promoCode({}), null);

  // Later subscription updates never wipe the code.
  p = JSON.stringify({ type: 'customer.subscription.updated', data: { object: { ...sub, discounts: ['di_1'] } } });
  w = wfake(); res = await wh.handle(post(p, sign(p)), env, w.f);
  assert.ok(!('promo_code' in JSON.parse(w.calls[0].init.body)));

  // invoice.paid: $0 invoices (trial, free month) are ignored; the first real payment is recorded once.
  p = JSON.stringify({ type: 'invoice.paid', data: { object: {} } });
  w = wfake(); res = await wh.handle(post(p, sign(p)), env, w.f); assert.strictEqual(res.status, 200); assert.strictEqual(w.calls.length, 0);
  p = JSON.stringify({ type: 'invoice.paid', data: { object: { customer: 'cus_1', amount_paid: 0 } } });
  w = wfake(); res = await wh.handle(post(p, sign(p)), env, w.f); assert.strictEqual(w.calls.length, 0, 'free invoice ignored');
  p = JSON.stringify({ type: 'invoice.paid', data: { object: { customer: 'cus_1', amount_paid: 800, status_transitions: { paid_at: 1800000000 } } } });
  w = wfake(); res = await wh.handle(post(p, sign(p)), env, w.f);
  assert.strictEqual(res.status, 200);
  assert.strictEqual(w.calls[0].init.method, 'PATCH');
  assert.ok(w.calls[0].url.includes('stripe_customer_id=eq.cus_1') && w.calls[0].url.includes('first_paid_at=is.null'), 'only fills an empty date');
  assert.strictEqual(JSON.parse(w.calls[0].init.body).first_paid_at, new Date(1800000000 * 1000).toISOString());
  w = wfake(false); res = await wh.handle(post(p, sign(p)), env, w.f); assert.strictEqual(res.status, 502, 'db failure -> retry');

  // ---- family referral codes (give a month, get a month)
  {
    const code1 = await co.referralCode(FID);
    assert.match(code1, /^SIB[A-HJ-NP-Z2-9]{6}$/, 'readable code');
    assert.strictEqual(code1, await co.referralCode(FID), 'same family, same code');
    const renv = { ...env, REFERRAL_COUPON_ID: 'ugPDIOZH' };
    function rfake({ billing = [{ stripe_customer_id: 'cus_1', status: 'active', referral_code: null }], role = 'owner', taken = 0 } = {}) {
      const calls = []; let n = 0;
      const f = async (url, init) => {
        url = String(url); calls.push({ url, init });
        if (url.endsWith('/auth/v1/user')) return reply({ id: 'u1', email: 'a@b.c' });
        if (url.includes('/rest/v1/family_members')) return reply([{ role }]);
        if (url.includes('/rest/v1/family_billing?select')) return reply(billing);
        if (url.includes('/rest/v1/family_billing')) return new Response(null, { status: 204 });
        if (url.endsWith('/promotion_codes')) {
          if (n++ < taken) return reply({ error: { code: 'resource_already_exists' } }, 400);
          const b = new URLSearchParams(init.body); return reply({ id: 'promo_9', code: b.get('code') });
        }
        throw new Error('unexpected ' + url);
      };
      return { f, calls };
    }
    let r = rfake(); res = await co.handle(req({ family_id: FID, action: 'referral' }), env, r.f);
    assert.strictEqual(res.status, 503, 'off until REFERRAL_COUPON_ID is set');
    assert.ok(!r.calls.some((c) => c.url.includes('stripe.com')), 'nothing made in Stripe while off');

    r = rfake(); res = await co.handle(req({ family_id: FID, action: 'referral' }), renv, r.f);
    assert.strictEqual(res.status, 200); assert.strictEqual((await res.json()).code, code1);
    const pc = r.calls.find((c) => c.url.endsWith('/promotion_codes'));
    const pb = new URLSearchParams(pc.init.body);
    assert.strictEqual(pb.get('promotion[coupon]'), 'ugPDIOZH');
    assert.strictEqual(pb.get('restrictions[first_time_transaction]'), 'true', 'new families only');
    assert.strictEqual(pb.get('metadata[referrer_family_id]'), FID);
    assert.ok(pc.init.headers['Idempotency-Key'].includes(FID), 'no duplicate codes on a double tap');
    assert.ok(!r.calls.some((c) => c.url.endsWith('/v1/customers')), 'no new Stripe customer');
    const saved = r.calls.find((c) => c.init && c.init.method === 'PATCH');
    assert.deepStrictEqual(JSON.parse(saved.init.body), { referral_code: code1, referral_promo_id: 'promo_9' });

    r = rfake({ taken: 1 }); res = await co.handle(req({ family_id: FID, action: 'referral' }), renv, r.f);
    assert.strictEqual((await res.json()).code, await co.referralCode(FID, 1), 'code taken -> next one');

    r = rfake({ billing: [{ stripe_customer_id: 'cus_1', status: 'active', referral_code: 'SIBAAAAAA' }] });
    res = await co.handle(req({ family_id: FID, action: 'referral' }), renv, r.f);
    assert.strictEqual((await res.json()).code, 'SIBAAAAAA', 'existing code returned');
    assert.ok(!r.calls.some((c) => c.url.includes('stripe.com')));

    for (const billing of [[], [{ stripe_customer_id: 'cus_1', status: 'canceled' }]]) {
      r = rfake({ billing }); res = await co.handle(req({ family_id: FID, action: 'referral' }), renv, r.f);
      assert.strictEqual(res.status, 409, 'only families with a plan get a code');
    }
    r = rfake({ role: 'member' }); res = await co.handle(req({ family_id: FID, action: 'referral' }), renv, r.f);
    assert.strictEqual(res.status, 403);
  }

  // Referrer gets a free month when the referred family first pays real money.
  {
    const FID2 = '22222222-2222-2222-2222-222222222222';
    const renv = { ...env, REFERRAL_COUPON_ID: 'ugPDIOZH' };
    function cfake({ me = [{ family_id: FID2, promo_code: 'SIBK7M2QX', referral_credited_at: null }], giver = [{ family_id: FID, stripe_customer_id: 'cus_1' }], creditOk = true } = {}) {
      const calls = [];
      const f = async (url, init) => {
        url = String(url); calls.push({ url, init });
        if (url.includes('select=family_id,promo_code')) return reply(me);
        if (url.includes('referral_code=eq.')) return reply(giver);
        if (url.includes('/balance_transactions')) return creditOk ? reply({ id: 'cbtxn_1' }) : reply({}, 500);
        return new Response(null, { status: 204 });
      };
      return { f, calls };
    }
    const pp = JSON.stringify({ type: 'invoice.paid', data: { object: { customer: 'cus_2', amount_paid: 800 } } });
    let c = cfake(); res = await wh.handle(post(pp, sign(pp)), env, c.f);
    assert.strictEqual(res.status, 200); assert.strictEqual(c.calls.length, 1, 'off: only first_paid_at');

    c = cfake(); res = await wh.handle(post(pp, sign(pp)), renv, c.f);
    assert.strictEqual(res.status, 200);
    const cr = c.calls.find((x) => x.url.includes('/balance_transactions'));
    assert.ok(cr.url.includes('/customers/cus_1/'), 'credit goes to the family that shared the code');
    const cb = new URLSearchParams(cr.init.body);
    assert.strictEqual(cb.get('amount'), '-800'); assert.strictEqual(cb.get('currency'), 'cad');
    assert.strictEqual(cr.init.headers['Idempotency-Key'], 'referral-credit-' + FID2, 'never twice for the same family');
    const mark = c.calls[c.calls.length - 1];
    assert.ok(mark.url.includes('family_id=eq.' + FID2) && 'referral_credited_at' in JSON.parse(mark.init.body));

    c = cfake({ me: [{ family_id: FID2, promo_code: 'SIBK7M2QX', referral_credited_at: '2027-01-01T00:00:00Z' }] });
    res = await wh.handle(post(pp, sign(pp)), renv, c.f);
    assert.ok(!c.calls.some((x) => x.url.includes('/balance_transactions')), 'already given');
    c = cfake({ me: [{ family_id: FID2, promo_code: 'AMICANEWMARKET', referral_credited_at: null }], giver: [] });
    res = await wh.handle(post(pp, sign(pp)), renv, c.f);
    assert.strictEqual(res.status, 200); assert.ok(!c.calls.some((x) => x.url.includes('/balance_transactions')), 'partner code: no credit');
    c = cfake({ me: [{ family_id: FID2, promo_code: null, referral_credited_at: null }] });
    res = await wh.handle(post(pp, sign(pp)), renv, c.f);
    assert.ok(!c.calls.some((x) => x.url.includes('/balance_transactions')), 'no code: no credit');
    c = cfake({ giver: [{ family_id: FID2, stripe_customer_id: 'cus_2' }] });
    res = await wh.handle(post(pp, sign(pp)), renv, c.f);
    assert.ok(!c.calls.some((x) => x.url.includes('/balance_transactions')), 'own code: no credit');
    c = cfake({ creditOk: false }); res = await wh.handle(post(pp, sign(pp)), renv, c.f);
    assert.strictEqual(res.status, 502, 'Stripe failure -> retry');
  }
  console.log('stripe tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
