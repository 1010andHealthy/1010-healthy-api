-- Read-only before the first install. No customer rows or secrets returned.
with expected(name,typ) as (values
 ('id','uuid'),('first_name','text'),('email','text'),('email_marketing_consent','boolean'),
 ('email_consent_at','timestamp with time zone'),('email_consent_source','text'),
 ('lead_magnet_electrolytes','boolean'),('lead_magnet_4_hormones','boolean')
), dependencies as (
 select name,to_regprocedure('public.'||name||'(text,text,text,text,boolean,text,text,text,text,text,text,text)') as oid
 from (values ('submit_ebook_lead'),('submit_electrolyte_lead')) f(name)
)
select
 (select count(*) from expected e where not exists (
 select from information_schema.columns c where table_schema='public' and table_name='persons'
 and column_name=e.name and data_type=e.typ)) as incompatible_columns,
 (select count(*) from information_schema.columns where table_schema='public' and table_name='persons'
 and is_nullable='NO' and column_default is null and is_identity='NO' and is_generated='NEVER'
 and column_name not in ('email','first_name','email_marketing_consent','email_consent_source','email_consent_at')) as extra_required_fields,
 (select count(*) from dependencies d left join pg_proc p on p.oid=d.oid
 where p.prorettype is distinct from 'jsonb'::regtype) as incompatible_rpcs,
 (select count(*) from dependencies where has_function_privilege('anon',oid,'execute')
 or has_function_privilege('authenticated',oid,'execute')) as browser_callable_legacy_rpcs,
 (select count(*) from pg_proc where pronamespace='public'::regnamespace and proname in
 ('kit_suppression_sync','record_quiz_consent_request','record_resource_request','consent_guard','queue_email_confirmation','record_pending_resource','email_confirmation')) as function_conflicts,
 (select count(*) from pg_class c join pg_namespace n on c.relnamespace=n.oid
 where n.nspname='private' and c.relname in ('kit_sync_state','quiz_consent_requests','resource_consent_requests','marketing_blocks','consent_reviews','email_confirmations')) as table_conflicts,
 (select count(*) from pg_roles where rolname in ('anon','authenticated','service_role')) as required_roles;
