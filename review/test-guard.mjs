import syncKit from '../kit-suppressions.js';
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
await step('check','pending');
const sync=async(action,id=null,emails=[])=>(await db.query('select public.kit_suppression_sync($1,$2,$3) as r',[action,id,emails])).rows[0].r;
const id=await sync('begin');
assert.equal(await sync('begin'),'busy');
await assert.rejects(sync('block',id,['malformed']));
assert.equal(await sync('block',id,[' other@example.org ','OTHER@example.org']),'blocked');
await step('check','pending');
assert.equal(await sync('finish',id),'complete');
await assert.rejects(sync('finish',id));
await step('check','ready');
await step('recheck','pending');
await step('claim','claimed');
await step('claim','busy');
await db.exec("reset role;update private.kit_sync_state set last_complete_start=now()-interval '31 minutes';set role service_role");
await step('recheck','pending');
await sync('finish',await sync('begin'));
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
await db.exec('reset role');
assert.equal((await db.query("select count(*)::int n from private.marketing_blocks where email='other@example.org'")).rows[0].n,1);
for(const role of ['anon','authenticated']){
 await db.exec('set role '+role);
 await assert.rejects(sync('begin'),/permission denied/);
 await db.exec('reset role');
}
// Exercise the actual worker against this database with synthetic Kit responses.
await db.exec("set role service_role");
let interrupt=true;
const env={KIT_SUPPRESSION_SYNC_ENABLED:'true',KIT_V4_API_KEY:'fake',SUPABASE_URL:'https://mock.invalid',SUPABASE_SERVICE_ROLE_KEY:'fake'};
const http=async(url,opts)=>{
 const u=new URL(url);
 if(u.hostname==='mock.invalid'){
   assert.equal(u.pathname,'/rest/v1/rpc/kit_suppression_sync');
   const b=JSON.parse(opts.body);
   const value=await sync(b.p_action,b.p_run,b.p_emails);
   return {ok:true,json:async()=>value};
 }
 assert.equal(u.hostname,'api.kit.com');
 assert.equal(opts.method,'GET');
 const state=u.searchParams.get('status');
 if(interrupt&&state==='bounced')return {ok:false};
 return {ok:true,json:async()=>({pagination:{has_next_page:false},subscribers:[{state,email_address:state+'@example.org'}]})};
};
await db.exec("reset role;update private.kit_sync_state set last_complete_start=null;set role service_role");
await assert.rejects(syncKit({env,http}),/Kit unavailable/);
await db.exec('reset role');
assert.equal((await db.query('select private.kit_sync_current() ok')).rows[0].ok,false);
assert.equal((await db.query("select count(*)::int n from private.marketing_blocks where email='cancelled@example.org'")).rows[0].n,1);
await db.exec("update private.kit_sync_state set started_at=now()-interval '11 minutes';set role service_role");
interrupt=false;
assert.equal((await syncKit({env,http})).status,'complete');
for(const state of ['bounced','complained','cancelled']){
 const r=await db.query("select public.consent_guard($1,'quiz','check') as status",[state+'@example.org']);
 assert.equal(r.rows[0].status,'blocked');
}
await db.exec('reset role');
assert.equal((await db.query('select private.kit_sync_current() ok')).rows[0].ok,true);
await db.close();
console.log('PASS: interrupted sync, durable blocks, lease recovery and all three Kit exclusions');
console.log('PASS: access, independent approval, CRM veto, exclusive claim, duplicate, cross-source suppression');
