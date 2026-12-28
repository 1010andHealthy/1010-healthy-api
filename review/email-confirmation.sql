-- Third migration. No historical requests are queued.
begin;
create table private.email_confirmations (
  email text not null, source text not null check(source in ('guide','ebook','quiz')),
  requested_at timestamptz not null, copy_version text not null,
  new_person_id uuid, token_hash text unique, issued_at timestamptz, confirmed_at timestamptz,
  primary key(email,source), check(copy_version=source||'-marketing-v1')
);
alter table private.email_confirmations enable row level security;
revoke all on private.email_confirmations from public, anon, authenticated;
create index confirmation_queue on private.email_confirmations(requested_at) where issued_at is null;

create function public.queue_email_confirmation(p_email text,p_source text,p_opt_in boolean,p_version text)
returns void language plpgsql security definer set search_path='' as $$
declare e text:=lower(btrim(p_email)); t timestamptz;
begin
  if p_opt_in is not true then return; end if;
  if p_source is null or p_source not in ('quiz','guide','ebook') then raise exception 'invalid source'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(e,0));
  -- Bound queue growth even across separate API processes. Set upstream per-IP limits too.
  perform pg_catalog.pg_advisory_xact_lock(714203,202612);
  if (select count(*) from private.email_confirmations where requested_at>now()-interval '1 hour')>=100
    then raise exception 'confirmation limit'; end if;
  if public.consent_guard(e,p_source,'check') <> 'pending'
     or exists(select 1 from private.consent_reviews where email=e and source=p_source)
     then return; end if;
  if p_source='quiz' then
    perform public.record_quiz_consent_request(e,true,p_version);
    update private.quiz_consent_requests set requested_at=now()
      where email=e and state='pending_review' and requested_at < now()-interval '25 hours';
    select requested_at into t from private.quiz_consent_requests where email=e and state='pending_review';
  else
    perform public.record_resource_request(e,p_source,true,p_version);
    update private.resource_consent_requests set requested_at=now()
      where email=e and source=p_source and state='pending_review' and requested_at < now()-interval '25 hours';
    select requested_at into t from private.resource_consent_requests where email=e and source=p_source and state='pending_review';
  end if;
  if t is null then return; end if;
  -- A fresh explicit request may recover a missed dispatch window. Never extend a live link.
  if t <= now()-interval '1 hour' and not exists(
    select 1 from private.email_confirmations where email=e and source=p_source and issued_at is not null
  ) then
    t:=now();
    if p_source='quiz' then
      update private.quiz_consent_requests set requested_at=t where email=e;
    else
      update private.resource_consent_requests set requested_at=t where email=e and source=p_source;
    end if;
  end if;
  insert into private.email_confirmations as c(email,source,requested_at,copy_version)
    values(e,p_source,t,p_version)
    on conflict(email,source) do update set requested_at=t,token_hash=null,issued_at=null
    where c.confirmed_at is null and c.requested_at<t;
end;
$$;

-- Only new profiles created inside this transaction can acquire fresh permission.
create function public.record_pending_resource(p_email text,p_source text,p_opt_in boolean,p_version text,p_lead jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare e text:=lower(btrim(p_email)); saved jsonb;
begin
  if p_opt_in is not true then return; end if;
  if p_source is null or p_source not in ('guide','ebook') or p_version is distinct from p_source||'-marketing-v1'
    or nullif(btrim(p_lead->>'first_name'),'') is null then raise exception 'invalid resource request'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(e,0));
  if p_source='guide' then
    saved:=public.submit_electrolyte_lead(p_lead->>'first_name',e,p_lead->>'last_name',p_lead->>'phone',
      false,p_lead->>'utm_source',p_lead->>'utm_medium',p_lead->>'utm_campaign',p_lead->>'utm_content',
      p_lead->>'landing_page',p_lead->>'referrer',p_lead->>'first_visit');
  else
    saved:=public.submit_ebook_lead(p_lead->>'first_name',e,p_lead->>'last_name',p_lead->>'phone',
      false,p_lead->>'utm_source',p_lead->>'utm_medium',p_lead->>'utm_campaign',p_lead->>'utm_content',
      p_lead->>'landing_page',p_lead->>'referrer',p_lead->>'first_visit');
  end if;
  if saved->>'success' is distinct from 'true' then raise exception 'resource save failed'; end if;
  perform public.queue_email_confirmation(e,p_source,true,p_version);
  if saved->>'is_new'='true' then
    update private.email_confirmations set new_person_id=(saved->>'person_id')::uuid
      where email=e and source=p_source and issued_at is null and requested_at=now();
  end if;
end;
$$;
revoke all on function public.record_pending_resource(text,text,boolean,text,jsonb) from public,anon,authenticated;
grant execute on function public.record_pending_resource(text,text,boolean,text,jsonb) to service_role;

create function public.email_confirmation(p_action text,p_hash text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c private.email_confirmations%rowtype; eligible boolean; result jsonb;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then return null; end if;
  -- Keep pending links unconsumed while suppression data is stale.
  if not private.kit_sync_current() then raise exception 'suppression sync required'; end if;
  if p_action='reserve' then
    select * into c from private.email_confirmations where issued_at is null
      and requested_at>now()-interval '1 hour' order by requested_at limit 1 for update skip locked;
    if not found then return null; end if;
    update private.email_confirmations set issued_at=now(),token_hash=p_hash
      where email=c.email and source=c.source;
  elsif p_action in ('inspect','confirm') then
    select * into c from private.email_confirmations where token_hash=p_hash;
    if not found then return null; end if;
  else return null;
  end if;
  if p_action <> 'reserve' then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(c.email,0));
    select * into c from private.email_confirmations where token_hash=p_hash and confirmed_at is null
      and issued_at>now()-interval '24 hours' for update;
    if not found then return null; end if;
  end if;
  if exists(select 1 from private.marketing_blocks where email=c.email)
    or exists(select 1 from private.quiz_consent_requests where email=c.email and state='blocked')
    or exists(select 1 from private.resource_consent_requests where email=c.email and state='blocked')
    or exists(select 1 from private.consent_reviews where email=c.email and source=c.source)
    then return '{}'::jsonb; end if;
  if c.source='quiz' then
    eligible:=exists(select 1 from private.quiz_consent_requests where email=c.email
      and requested_at=c.requested_at and state='pending_review');
  else
    eligible:=exists(select 1 from private.resource_consent_requests where email=c.email and source=c.source
      and requested_at=c.requested_at and state='pending_review');
  end if;
  if not eligible then return '{}'::jsonb; end if;
  -- Veto ambiguous, revoked or incomplete existing profiles. Never overwrite them.
  select (count(*)=0 and c.source='quiz') or (count(*)=1 and bool_and(
    ((email_marketing_consent is true and email_consent_at is not null and email_consent_at<=now())
     or (id=c.new_person_id and email_marketing_consent is false and email_consent_at is null and email_consent_source is null))
    and case c.source when 'guide' then lead_magnet_electrolytes is true
    when 'ebook' then lead_magnet_4_hormones is true else true end))
    into eligible from public.persons where lower(btrim(email))=c.email;
  if eligible is not true then return '{}'::jsonb; end if;
  result:=jsonb_build_object('email',c.email,'source',c.source);
  if p_action='confirm' then
    if c.new_person_id is not null then
      update public.persons set email_marketing_consent=true,email_consent_source=c.copy_version,email_consent_at=now()
        where id=c.new_person_id and lower(btrim(email))=c.email and email_marketing_consent is false
          and email_consent_at is null and email_consent_source is null;
    end if;
    if c.source='quiz' and not exists(select 1 from public.persons where lower(btrim(email))=c.email) then
      insert into public.persons(email,first_name,email_marketing_consent,email_consent_source,email_consent_at)
        values(c.email,'Friend',true,'quiz-marketing-v1',now());
    end if;
    insert into private.consent_reviews(email,source,requested_at,evidence_ref)
      values(c.email,c.source,c.requested_at,'email-confirmed/'||c.copy_version);
    update private.email_confirmations set confirmed_at=now(),token_hash=null where token_hash=p_hash;
  end if;
  return result;
end;
$$;
revoke all on function public.queue_email_confirmation(text,text,boolean,text),public.email_confirmation(text,text) from public,anon,authenticated;
grant execute on function public.queue_email_confirmation(text,text,boolean,text),public.email_confirmation(text,text) to service_role;
commit;
