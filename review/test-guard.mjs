import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const db=new PGlite();
await db.exec(`create role anon; create role authenticated; create role service_role;
create table public.persons(email text,email_marketing_consent boolean,email_consent_at timestamptz,
lead_magnet_electrolytes boolean,lead_magnet_4_hormones boolean);`);
for(const f of ['quiz-consent.sql','consent-guard.sql'])await db.exec(readFileSync(new URL(f,import.meta.url),'utf8'));
const req="select public.record_resource_request('Demo@example.org','guide',true,'guide-marketing-v1')";
const check="select public.consent_guard('demo@example.org','guide','check')";
for(const role of ['anon','authenticated']){
 await db.exec('set role '+role);
 for(const sql of [req,check,'select * from private.consent_reviews','select * from private.marketing_blocks'])
   await assert.rejects(db.exec(sql),/permission denied/);
 await db.exec('reset role');
}
const step=async (action,expected,source='guide')=>{
 const q=check.replace('guide',source).replace('check',action);
 assert.equal((await db.query(q)).rows[0].consent_guard,expected);
};
await db.exec('set role service_role;'+req+';'+req+';reset role;');
await step('claim','pending');
await db.exec(`insert into private.consent_reviews(email,source,requested_at,evidence_ref)
 select email,source,requested_at,'test' from private.resource_consent_requests;`);
await step('claim','pending');
await db.exec("insert into persons values('demo@example.org',false,now()-interval '1 minute',true,false)");
await step('claim','pending');
await db.exec('update persons set email_marketing_consent=true;set role service_role;');
await step('check','ready');
await step('recheck','pending');
await step('claim','claimed');
await step('claim','busy');
await step('recheck','eligible');
await db.exec("reset role; update persons set email_marketing_consent=false;set role service_role;");
await step('recheck','pending');
await db.exec("reset role; update persons set email_marketing_consent=true;set role service_role;");
await step('recheck','eligible');
await step('done','done');
await db.exec(req);
await step('claim','done');
await step('suppress','blocked','quiz');
await step('claim','blocked');
await step('claim','blocked','ebook');
await db.close();
console.log('PASS: access, independent approval, CRM veto, exclusive claim, duplicate, cross-source suppression');
