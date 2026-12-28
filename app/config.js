// Fill these two in from Supabase: Project Settings -> API (or "Data API").
// Both are meant to be public; the database rules keep each family's data private.
// NEVER put the "service_role" / "secret" key here.
window.SIBLINGTAB_CONFIG = {
  supabaseUrl: 'https://oeoztluulroglfbvwyon.supabase.co',
  supabaseAnonKey: 'sb_publishable_4aPpt4-26ewsdMeoTjguCA_qJdI-Tqv',
  // Plan card + Start free trial button on the Family tab. On since Dec 2026 (live Stripe keys set).
  billingEnabled: true,
  // Says "plus tax" after the price on the Plan card. Turn on together with STRIPE_AUTOMATIC_TAX (see STRIPE.md).
  pricePlusTax: false,
  // "Give a month, get a month" family referral code on the Plan card. Off until turned on (see STRIPE.md).
  referralsEnabled: false
};
