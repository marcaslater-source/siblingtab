-- Partner promotion codes (e.g. AMICANEWMARKET): which code each family used, and when it first paid.
-- Counts only on the owner's App stats page: no names, emails or family details.
-- Needs 008 (family_billing) and 004 (is_app_owner). Run in Supabase -> SQL Editor. Safe to run twice.

-- 1. Filled in by the stripe-webhook function (service key only; the app can't write here).
alter table public.family_billing add column if not exists promo_code text;
alter table public.family_billing add column if not exists first_paid_at timestamptz;

-- 2. Owner-only totals per code for the App stats page.
--    signed_up: families that used the code at checkout. on_trial: still in the free trial.
--    paid: families that have paid real money at least once (the trial and free month don't count).
--    paid_30d: of those, first paid in the last 30 days. cancelled: plan ended.
create or replace function public.owner_promo_stats()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  result jsonb;
begin
  if not public.is_app_owner() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(row_to_json(c) order by c.signed_up desc, c.code), '[]'::jsonb) into result
  from (
    select coalesce(b.promo_code, 'No code') as code,
           count(*) as signed_up,
           count(*) filter (where b.status = 'trialing') as on_trial,
           count(*) filter (where b.first_paid_at is not null) as paid,
           count(*) filter (where b.first_paid_at > now() - interval '30 days') as paid_30d,
           count(*) filter (where b.status = 'canceled') as cancelled
    from public.family_billing b
    where b.stripe_subscription_id is not null
    group by coalesce(b.promo_code, 'No code')
  ) c;
  return result;
end;
$$;

revoke execute on function public.owner_promo_stats() from public, anon;
grant execute on function public.owner_promo_stats() to authenticated;
