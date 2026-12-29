-- Only in an isolated database after site-inquiries and operator-access.
begin;
create role inquiry_gateway nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
revoke all on schema inquiry_ops from authenticated;
revoke execute on all functions in schema inquiry_ops from authenticated;
grant usage on schema inquiry_ops to inquiry_gateway;
grant execute on function inquiry_ops.queue(boolean),inquiry_ops.act(uuid,text),inquiry_ops.history(uuid) to inquiry_gateway;
create or replace function private.require_inquiry_operator() returns uuid
language plpgsql security invoker set search_path='' as $$
declare who uuid:=auth.uid(); claims jsonb:=auth.jwt();
begin
 if who is null or claims->>'aal' is distinct from 'aal2'
    or claims->>'role' is distinct from 'authenticated'
    or not exists(select from private.inquiry_operators where uid=who and enabled)
    or not exists(select from auth.sessions s where s.user_id=who and s.id=(claims->>'session_id')::uuid
      and (s.not_after is null or s.not_after>clock_timestamp()))
 then raise exception 'operator access denied' using errcode='42501'; end if;
 return who;
end; $$;
create function inquiry_ops.authorize() returns boolean language sql security definer set search_path=''
 as $$select private.require_inquiry_operator() is not null$$;
revoke all on function inquiry_ops.authorize() from public,anon,authenticated,service_role;
grant execute on function inquiry_ops.authorize() to inquiry_gateway;
commit;
