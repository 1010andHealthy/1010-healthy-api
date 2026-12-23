-- Staged migration: apply only after review. No send, trigger, network call, or data mutation.
-- Caller must be service_role; no anonymous or authenticated access.
begin;
create or replace function public.kit_enrollment_candidates(p_since timestamptz, p_max2o_product_ids text[])
returns table(email text, journey text)
language sql stable security invoker
set search_path = pg_catalog, public
as $$
  with consent as (
    select lower(trim(c.email)) as email, c.email_consent as allowed, c.email_consent_at as granted_at,
      (c.email_consent_source like 'Owner confirmed direct email-marketing permission%'
        or c.email_consent_source = 'wellness_event_form_2026_09_26') as direct
    from public.contacts c
    union all
    select lower(trim(p.email)), p.email_marketing_consent, p.email_consent_at,
      p.email_consent_source in ('Website Guide Form — /electrolytes','Website eBook Form — /ebook',
        'Wellness Event Giveaway Form — /wellness-event','wellness_letter_signup')
    from public.persons p
    where coalesce(p.original_source,'') <> 'sintra_audit'
  ), guide_events as (
    select lower(trim(p.email)) as email, d.downloaded_at as event_at, 'guide'::text as journey
    from public.persons p
    join public.ebook_downloads d on d.person_id=p.id and d.ebook_key='electrolytes_guide'
    where p.email_marketing_consent is true
      and p.email_consent_source='Website Guide Form — /electrolytes'
      and p.email_consent_at >= p_since and p.email_consent_at <= d.downloaded_at
      and p.lead_magnet_electrolytes is true
      and coalesce(p.original_source,'') <> 'sintra_audit'
      and d.downloaded_at >= p_since
  ), purchase_events as (
    select lower(trim(c.email)) as email, sp.purchased_at as event_at, 'max2o'::text as journey
    from public.stripe_customer_purchases sp
    join public.contacts c on c.id=sp.contact_id
    where sp.purchased_at >= p_since
      and sp.amount_total > 0
      and exists (
        select 1 from jsonb_array_elements(case when jsonb_typeof(sp.line_items)='array' then sp.line_items else '[]'::jsonb end) li
        where li->>'stripe_product_id' = any(p_max2o_product_ids)
      )
  ), events as (
    select * from guide_events union all select * from purchase_events
  )
  select distinct e.email,e.journey from events e
  where p_since is not null and p_since <= now()
    and e.email is not null and e.email like '%@%'
    and e.email not like '%+audit-%'
    and exists (select 1 from consent c where c.email=e.email and c.allowed is true
      and c.direct is true and c.granted_at is not null and c.granted_at <= e.event_at)
    -- A conflicting/negative CRM record is a manual review, even with other positive evidence.
    and not exists (select 1 from consent c where c.email=e.email and c.allowed is distinct from true)
    -- Legacy consent alone never qualifies; an unresolved legacy marker also blocks.
    and not exists (select 1 from public.contacts c where lower(trim(c.email))=e.email
      and c.email_consent_source like 'Market on Main Rewards;%')
  order by 1,2
$$;
revoke all on function public.kit_enrollment_candidates(timestamptz,text[]) from public, anon, authenticated;
grant execute on function public.kit_enrollment_candidates(timestamptz,text[]) to service_role;
commit;
