-- Review only. Access via service role; this does not authorize email sends.
begin;
create schema if not exists private;
create table private.quiz_consent_requests (
  email text primary key,
  requested_at timestamptz not null default now(),
  copy_version text not null check (copy_version='quiz-marketing-v1'),
  state text not null default 'pending_review' check (state in ('pending_review','blocked','processed'))
);
alter table private.quiz_consent_requests enable row level security;
revoke all on private.quiz_consent_requests from public, anon, authenticated;
create function public.record_quiz_consent_request(p_email text, p_opt_in boolean, p_version text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_email text := lower(btrim(p_email));
begin
  if p_opt_in is not true then return; end if;
  if p_version is distinct from 'quiz-marketing-v1' or v_email is null
     or length(v_email)>254 or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
  then raise exception 'invalid consent request'; end if;
  insert into private.quiz_consent_requests(email,copy_version) values(v_email,p_version)
  on conflict(email) do nothing;
end;
$$;
revoke all on function public.record_quiz_consent_request(text,boolean,text) from public,anon,authenticated;
grant execute on function public.record_quiz_consent_request(text,boolean,text) to service_role;
commit;
