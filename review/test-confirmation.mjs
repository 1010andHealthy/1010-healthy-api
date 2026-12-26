import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import flow from '../email-confirmation.js';
import intake from '../quiz-consent.js';
const db=new PGlite();
const staging=process.env.CONSENT_FIXTURE_SQL;
await db.exec('create role anon; create role authenticated; create role service_role;');
await db.exec(staging?readFileSync(staging,'utf8'):`
create table public.persons(email text unique,first_name text,email_marketing_consent boolean,email_consent_at timestamptz,
email_consent_source text,lead_magnet_electrolytes boolean,lead_magnet_4_hormones boolean,id uuid default gen_random_uuid());`);
for(const f of ['quiz-consent.sql','consent-guard.sql','email-confirmation.sql'])
 await db.exec(readFileSync(new URL(f,import.meta.url),'utf8'));
for(const role of ['anon','authenticated']){
 await db.exec('set role '+role);
 for(const s of ["select public.email_confirmation('reserve','x')","select public.queue_email_confirmation('demo@example.org','quiz',true,'quiz-marketing-v1')",'select * from private.email_confirmations'])
   await assert.rejects(db.exec(s),/permission denied/);
 await db.exec('reset role');
}
const env={QUIZ_CONSENT_ENABLED:'true',RESOURCE_CONSENT_ENABLED:'true',EMAIL_CONFIRMATION_ENABLED:'true',CONSENT_TAGGING_ENABLED:'true',
 KIT_V4_API_KEY:'fake',SUPABASE_URL:'https://db.invalid',SUPABASE_SERVICE_ROLE_KEY:'fake',RESEND_API_KEY:'fake',CONFIRMATION_FROM:'test@example.org',CONFIRMATION_ORIGIN:'https://test.invalid'};
env.CONSENT_TEST_INBOXES=['a','skip','new','late','bounced','expired','error','guide','ebook','declined'].map(n=>n+'@example.org').join(',');
Object.assign(process.env,env);
let createdSubscriber;
let states=new Map(),links=[],tags=[],created=[],rejectSend=false;
const response=data=>({ok:true,status:200,json:async()=>data});
const http=async(url,opts)=>{
 const u=new URL(url),b=JSON.parse(opts.body||'{}');
 if(u.hostname==='db.invalid'){
   const fn=u.pathname.split('/').at(-1);
   const keys={record_pending_resource:['p_email','p_source','p_opt_in','p_version','p_lead'],queue_email_confirmation:['p_email','p_source','p_opt_in','p_version'],email_confirmation:['p_action','p_hash'],consent_guard:['p_email','p_source','p_action']}[fn];
   assert.deepEqual(Object.keys(b).sort(),[...keys].sort());
   const sql='select public.'+fn+'('+keys.map((_,i)=>'$'+(i+1)).join(',')+') as result';
   try{return response((await db.query(sql,keys.map(k=>b[k]))).rows[0].result);}
   catch(err){console.log(err.message);throw err;}
 }
 if(u.hostname==='api.resend.com'){
   if(rejectSend) return {ok:false};
   assert(!b.text.includes(b.to[0]));
   links.push(b.text.match(/#([a-f0-9]{64})/)[1]);
   return response({id:'fake'});
 }
 assert.equal(u.hostname,'api.kit.com');
 if(u.pathname==='/v4/subscribers' && opts.method==='POST'){
   assert.equal(b.state,'active');assert(!states.has(b.email_address));
   states.set(b.email_address,'active');created.push(b.email_address);
   createdSubscriber={id:10,email_address:b.email_address,state:'active'};
   return response({subscriber:createdSubscriber});
 }
 if(u.pathname==='/v4/subscribers/10')return response({subscriber:createdSubscriber});
 if(u.pathname==='/v4/subscribers/10/tags')return response({tags:[],pagination:{has_next_page:false}});
 if(u.pathname==='/v4/subscribers'){
   assert.equal(u.searchParams.get('status'),'all');
   const email_address=u.searchParams.get('email_address'),state=states.get(email_address);
   return response({pagination:{has_next_page:false},subscribers:state?[{email_address,state,id:10,tags:[]}]:[]});
 }
 assert.match(u.pathname,/^\/v4\/tags\/\d+\/subscribers\/10$/);tags.push(u.pathname.split('/')[3]);return response({});
};
const apiFetch=global.fetch;
global.fetch=http;
const live=staging?await (await import('./test-http.mjs')).start(apiFetch):null;
const deps={http,env},send=()=>flow.dispatch(deps);
const res=()=>({set(){},sendStatus(n){return n},status(n){this.statusCode=n;return this},json(){return this.statusCode}});
async function queue(email,source='quiz',marketing_consent=true){
 const body={email,marketing_consent,consent_version:source+'-marketing-v1',lead:{first_name:'Test',utm_campaign:'stage-check',extra:'ignored'}};
 const code=live?await live.queue(source,body):await intake({body},res(),source);
 assert.equal(code,marketing_consent?202:200);
}
const click=token=>live?live.click(token):flow.confirm({body:{token}},res(),deps);
await db.exec('set role service_role');
await queue('skip@example.org','quiz',false);
assert.equal(await send(),'empty');
await queue('new@example.org');await queue('new@example.org');
assert.equal(await send(),'accepted');assert.equal(await send(),'empty');
assert.equal(created.length,0);
const link=links.at(-1);
assert.equal(await click('0'.repeat(64)),410);
assert.equal(await click(link),200);
assert.equal(await click(link),410);
assert.deepEqual(created,['new@example.org']);assert.deepEqual(tags,['27822900']);
await queue('new@example.org');assert.equal(await send(),'empty');
await queue('late@example.org');await send();
states.set('late@example.org','cancelled');
assert.equal(await click(links.at(-1)),410);
if(live) await queue('late@example.org','guide');
else await db.exec("select public.queue_email_confirmation('late@example.org','guide',true,'guide-marketing-v1')");
assert.equal(await send(),'empty');
states.set('bounced@example.org','bounced');
await queue('bounced@example.org');assert.equal(await send(),'held');
await queue('expired@example.org');await send();
await db.exec("reset role; update private.email_confirmations set issued_at=now()-interval '25 hours' where email='expired@example.org';set role service_role");
assert.equal(await click(links.at(-1)),410);
await queue('error@example.org');rejectSend=true;
await assert.rejects(send());rejectSend=false;
assert.equal(await send(),'empty');
for(const source of ['guide','ebook']){
 const email=source+'@example.org';
 await db.exec('reset role');
 if (!staging) await db.query("insert into persons values($1,'Audit',true,now(),'test',true,true,default)",[email]);
 await db.exec('set role service_role');
 states.set(email,'active');
 if (live) {
   await queue(email,source);
   await db.exec('reset role');
   assert.equal((await db.query('select email_marketing_consent from persons where email=$1',[email])).rows[0].email_marketing_consent,false);
   assert.equal((await db.query("select count(*)::int n from ebook_downloads d join persons p on p.id=d.person_id where utm_campaign='stage-check' and p.email=$1",[email])).rows[0].n,1);
   await db.exec('set role service_role');
 } else {
   await db.exec("select public.queue_email_confirmation('"+email+"','"+source+"',true,'"+source+"-marketing-v1')");
 }
 assert.equal(await send(),'accepted');
 assert.equal(await click(links.at(-1)),200);
}
if(live){
 await db.exec("reset role;insert into persons(email,first_name,email_marketing_consent) values('declined@example.org','Audit',false);set role service_role");
 await queue('declined@example.org','guide');
 assert.equal(await send(),'held');
 await db.exec('reset role');
 assert.equal((await db.query("select email_marketing_consent from persons where email='declined@example.org'")).rows[0].email_marketing_consent,false);
 console.log('PASS: loopback HTTP, origin checks, preview preflight, resource attribution and existing CRM veto');
}
assert.deepEqual(tags,['27822900','24975072','27822899']);assert.equal(created.length,1);
await db.exec('reset role');
assert.equal((await db.query("select count(*)::int n from private.consent_reviews where state='done'")).rows[0].n,3);
await db.exec(`insert into private.email_confirmations(email,source,requested_at,copy_version)
 select 'cap'||i||'@example.org','quiz',now(),'quiz-marketing-v1' from generate_series(1,100) i`);
await assert.rejects(db.exec("select public.queue_email_confirmation('over@example.org','quiz',true,'quiz-marketing-v1')"),/confirmation limit/);
if(live) live.close();
await db.close();
console.log('PASS: database-backed confirmation across 3 sources, role restrictions, duplicates, expiry, suppression, send failure and replay');
