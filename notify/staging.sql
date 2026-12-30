-- Isolated operator staging only. No existing submissions are replayed.
create role inbox_notifier nologin noinherit nosuperuser nocreatedb nocreaterole nobypassrls connection limit 2;
create schema inbox_alerts;
revoke all on schema inbox_alerts from public, anon, authenticated;
grant usage on schema inbox_alerts to inbox_notifier;
create table inbox_alerts.jobs(
 id uuid primary key default gen_random_uuid(),
 kind text not null check(kind in ('new','daily')),
 day_local date, counts jsonb not null,
 created timestamptz not null default now(), due timestamptz not null default now(),
 tries int not null default 0, sent timestamptz,
 unique(day_local)
);
alter table inbox_alerts.jobs enable row level security;
revoke all on inbox_alerts.jobs from public,anon,authenticated,inbox_notifier;
create function inbox_alerts.new_request() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into inbox_alerts.jobs(kind,counts) values ('new',public.inquiry_backlog());
 return null;
end $$;
create trigger notify_on_new after insert on private.site_inquiries for each row
 when (new.state='new' and new.form='contact') execute function inbox_alerts.new_request();
create function inbox_alerts.schedule(at_time timestamptz) returns void language plpgsql security definer set search_path='' as $$
declare local_time timestamp:=at_time at time zone 'America/Indiana/Indianapolis';
begin
 if extract(hour from local_time)=7 and not exists(select from inbox_alerts.jobs where day_local=local_time::date) then
  insert into inbox_alerts.jobs(kind,day_local,counts) values ('daily',local_time::date,public.inquiry_backlog()) on conflict(day_local) do nothing;
 end if;
end $$;
create function inbox_alerts.take() returns table(job uuid,kind text,day_local date,counts jsonb,created timestamptz)
language plpgsql security definer set search_path='' as $$
begin
 perform inbox_alerts.schedule(now());
 return query
 with pick as (select j.id from inbox_alerts.jobs j where j.sent is null and j.due<=now() and j.tries<5
 and j.created>now()-interval '3 hours' and (j.kind='new' or (j.counts->>'contacts')::int+(j.counts->>'orders')::int>0)
 order by j.created limit 1 for update skip locked)
 update inbox_alerts.jobs j set due=now()+interval '90 seconds'*(1+j.tries),tries=j.tries+1
 from pick where j.id=pick.id returning j.id,j.kind,j.day_local,j.counts,j.created;
end $$;
create function inbox_alerts.ack(job uuid) returns void language sql security definer set search_path='' as $$
 update inbox_alerts.jobs set sent=now() where id=job and sent is null and tries>0
$$;
revoke all on all functions in schema inbox_alerts from public, anon, authenticated;
grant execute on function inbox_alerts.take(),inbox_alerts.ack(uuid) to inbox_notifier;