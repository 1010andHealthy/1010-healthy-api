-- Apply after quiz-consent.sql. Only service-role code can claim a request.
begin;
create table private.resource_consent_requests (
  email text not null, source text not null check(source in ('guide','ebook')),
  requested_at timestamptz not null default now(), copy_version text not null,
  state text not null default 'pending_review' check(state in ('pending_review','blocked','processed')),
  primary key(email, source)
);
alter table private.resource_consent_requests enable row level security;
revoke all on private.resource_consent_requests from public, anon, authenticated;

create table private.marketing_blocks (
  email text primary key check(email=lower(btrim(email))),
  recorded_at timestamptz not null default now()
);
alter table private.marketing_blocks enable row level security;
revoke all on private.marketing_blocks from public, anon, authenticated;

create function public.record_resource_request(p_email text,p_source text,p_opt_in boolean,p_version text)
returns void language plpgsql security definer set search_path='' as $$
declare e text := lower(btrim(p_email));
begin
  if p_opt_in is not true then return; end if;
  if p_source is null or p_source not in ('guide','ebook') or p_version is distinct from p_source||'-marketing-v1'
     or e is null or length(e)>254 or e !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
  then raise exception 'invalid consent request'; end if;
  insert into private.resource_consent_requests(email,source,copy_version)
    values(e,p_source,p_version) on conflict do nothing;
end;
$$;

-- Only a private reviewer can approve a specific request after checking the
-- opt-in evidence. A browser checkbox alone does not prove mailbox ownership.
create table private.consent_reviews (
  email text not null, source text not null check(source in ('guide','ebook','quiz')),
  requested_at timestamptz not null, verified_at timestamptz not null default now(),
  evidence_ref text not null check(length(btrim(evidence_ref))>0),
  state text not null default 'ready' check(state in ('ready','claimed','done','blocked','uncertain')),
  primary key(email,source), check(verified_at>=requested_at)
);
alter table private.consent_reviews enable row level security;
revoke all on private.consent_reviews from public, anon, authenticated;

-- One checkpoint, no raw provider payloads. Partial runs can only add blocks.
create table private.kit_sync_state (
 singleton boolean primary key default true check(singleton),
 run_id uuid, started_at timestamptz, last_complete_start timestamptz
);
alter table private.kit_sync_state enable row level security;
revoke all on private.kit_sync_state from public,anon,authenticated;
insert into private.kit_sync_state default values;

create function private.kit_sync_current() returns boolean language sql stable
 set search_path='' as $$
 select exists(select 1 from private.kit_sync_state
   where last_complete_start between now()-interval '30 minutes' and now())
$$;
revoke all on function private.kit_sync_current() from public,anon,authenticated;

create function public.kit_suppression_sync(p_action text,p_run uuid,p_emails text[])
returns text language plpgsql security definer set search_path='' as $$
declare s private.kit_sync_state%rowtype; e text; new_run uuid;
begin
 select * into strict s from private.kit_sync_state where singleton for update;
 if p_action='begin' then
   if s.run_id is not null and s.started_at>now()-interval '10 minutes' then return 'busy'; end if;
   new_run:=gen_random_uuid();
   update private.kit_sync_state set run_id=new_run,started_at=now() where singleton;
   return new_run::text;
 end if;
 if p_run is null or s.run_id is distinct from p_run or s.started_at<=now()-interval '10 minutes'
   then raise exception 'invalid run'; end if;
 if p_action='block' then
   if p_emails is null or cardinality(p_emails) not between 1 and 250 then raise exception 'invalid batch'; end if;
   for e in select distinct lower(btrim(x)) from unnest(p_emails) x order by 1 loop
     if e is null or length(e)>254 or e !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
       then raise exception 'invalid address'; end if;
     perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(e,0));
     insert into private.marketing_blocks(email) values(e) on conflict do nothing;
     update private.consent_reviews set state='blocked' where email=e and state not in ('done','blocked');
   end loop;
   return 'blocked';
 elsif p_action='finish' then
   update private.kit_sync_state set last_complete_start=started_at,run_id=null where singleton;
   return 'complete';
 end if;
 raise exception 'invalid sync action';
end;
$$;
revoke all on function public.kit_suppression_sync(text,uuid,text[]) from public,anon,authenticated;
grant execute on function public.kit_suppression_sync(text,uuid,text[]) to service_role;

create function public.consent_guard(p_email text,p_source text,p_action text)
returns text language plpgsql security definer set search_path='' as $$
declare
  e text := lower(btrim(p_email));
  r private.consent_reviews%rowtype;
  eligible boolean;
begin
  if p_source is null or p_source not in ('quiz','guide','ebook') or e is null or e=''
     then return 'blocked'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(e,0));
  if p_action='suppress' then
    insert into private.marketing_blocks(email) values(e) on conflict do nothing;
    update private.consent_reviews set state='blocked' where email=e and state<>'done';
    return 'blocked';
  end if;
  if exists(select 1 from private.marketing_blocks where email=e)
     or exists(select 1 from private.quiz_consent_requests where email=e and state='blocked')
     or exists(select 1 from private.resource_consent_requests where email=e and state='blocked')
     then return 'blocked'; end if;
  select * into r from private.consent_reviews where email=e and source=p_source for update;
  if not found then return 'pending'; end if;
  if r.state='done' then return 'done'; end if;
  if r.state in ('blocked','uncertain') then return r.state; end if;
  if p_action in ('done','uncertain') and r.state='claimed' then
    update private.consent_reviews set state=p_action where email=e and source=p_source;
    if p_action='done' then
      if p_source='quiz' then
        update private.quiz_consent_requests set state='processed' where email=e;
      else
        update private.resource_consent_requests set state='processed' where email=e and source=p_source;
      end if;
    end if;
    return p_action;
  end if;
  if not private.kit_sync_current() then return 'pending'; end if;
  -- A claim serializes writes. It does not guarantee consent is still valid.
  if p_action='recheck' then
    if r.state<>'claimed' then return 'pending'; end if;
  elsif r.state<>'ready' then return 'busy'; end if;
  if p_source='quiz' then
    eligible := exists(select 1 from private.quiz_consent_requests where email=e
      and state='pending_review' and requested_at=r.requested_at);
  else
    eligible := exists(select 1 from private.resource_consent_requests where email=e
      and source=p_source and state='pending_review' and requested_at=r.requested_at);
  end if;
  if not eligible then return 'pending'; end if;
  select count(*)=1 and bool_and(email_marketing_consent is true and email_consent_at is not null
    and email_consent_at<=r.verified_at and case p_source when 'guide' then lead_magnet_electrolytes is true
      when 'ebook' then lead_magnet_4_hormones is true else true end)
    into eligible from public.persons where lower(btrim(email))=e;
  if eligible is not true then return 'pending'; end if;
  if p_action='recheck' then return 'eligible'; end if;
  if p_action='claim' then
    update private.consent_reviews set state='claimed' where email=e and source=p_source;
    return 'claimed';
  end if;
  return 'ready';
end;
$$;
revoke all on function public.record_resource_request(text,text,boolean,text),public.consent_guard(text,text,text) from public,anon,authenticated;
grant execute on function public.record_resource_request(text,text,boolean,text),public.consent_guard(text,text,text) to service_role;
commit;
