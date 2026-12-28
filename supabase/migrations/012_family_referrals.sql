-- Family referral codes ("give a month, get a month"). Each family with a plan can get its own code
-- (e.g. SIBK7M2QX) to share. A new family that uses it gets its first paid month free; once that family
-- has paid real money, the family that shared the code gets a free month (a credit on its Stripe account).
-- Needs 008 (family_billing), 004 (is_app_owner) and 011 (promo_code, first_paid_at).
-- Run in Supabase -> SQL Editor. Safe to run twice.

-- 1. Filled in by the Stripe functions (service key only; family members can read their own row, as before).
alter table public.family_billing add column if not exists referral_code text unique;        -- this family's code to share
alter table public.family_billing add column if not exists referral_promo_id text;           -- the Stripe promotion code ID
alter table public.family_billing add column if not exists referral_credited_at timestamptz; -- when the family that referred
                                                                                              -- this one got its free month

-- 2. App stats: all family referral codes count as one row, "Family referrals", next to the partner codes.
--    free_months: free months given to families who referred someone.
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
    select g.code,
           count(*) as signed_up,
           count(*) filter (where g.status = 'trialing') as on_trial,
           count(*) filter (where g.first_paid_at is not null) as paid,
           count(*) filter (where g.first_paid_at > now() - interval '30 days') as paid_30d,
           count(*) filter (where g.status = 'canceled') as cancelled,
           count(*) filter (where g.referral_credited_at is not null) as free_months
    from (
      select b.*,
             case when b.promo_code is null then 'No code'
                  when exists (select 1 from public.family_billing r where r.referral_code = b.promo_code) then 'Family referrals'
                  else b.promo_code end as code
      from public.family_billing b
      where b.stripe_subscription_id is not null
    ) g
    group by g.code
  ) c;
  return result;
end;
$$;

revoke execute on function public.owner_promo_stats() from public, anon;
grant execute on function public.owner_promo_stats() to authenticated;
