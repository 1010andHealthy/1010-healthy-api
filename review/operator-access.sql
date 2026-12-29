-- Review migration after site-inquiries.sql. Run as the original owner.
-- Keep inquiry_ops and private OUT of the schemas exposed to the Data API.
begin;
create schema inquiry_ops;
revoke all on schema inquiry_ops from public,anon,authenticated,service_role;
grant usage on schema inquiry_ops to authenticated;
create table private.inquiry_operators(
 uid uuid primary key references auth.users(id) on delete cascade,
 enabled boolean not null default false
);
create table private.inquiry_history(
 seq bigint generated always as identity primary key,
 inquiry uuid not null references private.site_inquiries(id) on delete restrict,
 actor uuid not null, event text not null check(event in ('claim','view','release','close','reopen','recover')),
 happened_at timestamptz not null default clock_timestamp()
);
create index inquiry_history_lookup on private.inquiry_history(inquiry,seq);
alter table private.inquiry_operators enable row level security;
alter table private.inquiry_history enable row level security;
revoke all on private.inquiry_history,private.inquiry_operators from public,anon,authenticated,service_role;
-- Reject an ambiguous upgrade. Never infer who owns a pre-existing working item.
alter table private.site_inquiries add column claimed_by uuid,
 add constraint inquiry_assignment check ((state='working')=(claimed_by is not null));
-- Retire the old unassigned state transition helper on this installation.
drop function private.move_inquiry(uuid,text,text);
create function private.require_inquiry_operator() returns uuid
language plpgsql security invoker set search_path='' as $$
declare who uuid:=auth.uid();
begin
 if who is null or (auth.jwt()->>'aal') is distinct from 'aal2'
    or (auth.jwt()->>'role') is distinct from 'authenticated'
    or not exists(select from private.inquiry_operators where uid=who and enabled)
 then raise exception 'operator access denied' using errcode='42501'; end if;
 return who;
end; $$;
revoke all on function private.require_inquiry_operator() from public,anon,authenticated,service_role;

create function inquiry_ops.queue(p_closed boolean default false)
returns table (request_id uuid,topic text,status text,received timestamptz,mine boolean)
language plpgsql security definer set search_path='' as $$
declare who uuid:=private.require_inquiry_operator();
begin
 return query select i.id,i.data->>'topic',i.state,i.created_at,coalesce(i.claimed_by=who,false)
 from private.site_inquiries i where i.form='contact' and
 ((p_closed and i.state='closed') or (not p_closed and i.state in ('new','working')))
 order by i.created_at,i.id;
end; $$;

create function inquiry_ops.act(p_id uuid,p_event text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=private.require_inquiry_operator(); item private.site_inquiries%rowtype; target text;
begin
 if p_event is null or p_event not in ('claim','view','release','close','reopen','recover') then
   raise exception 'invalid action'; end if;
 select * into item from private.site_inquiries where id=p_id and form='contact' for update;
 if not found then return null; end if;
 if p_event='claim' and item.state='new' then target:='working';
 elsif p_event='reopen' and item.state='closed' then target:='working';
 elsif p_event='recover' and item.state='working' and not exists(select from private.inquiry_operators where uid=item.claimed_by and enabled) then target:='working';
 elsif item.state='working' and item.claimed_by=who then
   if p_event='view' then
     insert into private.inquiry_history(inquiry,actor,event) values(p_id,who,p_event);
     return item.data-'channel';
   elsif p_event='close' then target:='closed';
   elsif p_event='release' then target:='new';
   end if;
 end if;
 if target is null then return null; end if;
 update private.site_inquiries set state=target,updated_at=clock_timestamp(),
   claimed_by=case when target='working' then who else null end where id=p_id;
 insert into private.inquiry_history(inquiry,actor,event) values(p_id,who,p_event);
 return jsonb_build_object('state',target);
end; $$;

create function inquiry_ops.history(p_id uuid)
returns table(action text,at_time timestamptz,by_me boolean)
language plpgsql security definer set search_path='' as $$
declare who uuid:=private.require_inquiry_operator();
begin
 return query select h.event,h.happened_at,h.actor=who from private.inquiry_history h
 where h.inquiry=p_id order by h.seq;
end; $$;
revoke all on all functions in schema inquiry_ops from public,anon,authenticated,service_role;
grant execute on function inquiry_ops.queue(boolean),inquiry_ops.act(uuid,text),inquiry_ops.history(uuid) to authenticated;
commit;
