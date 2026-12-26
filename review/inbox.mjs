// Single isolated staging run. No production database, checkout, or public intake.
import express from 'express';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import flow from '../email-confirmation.js';
import worker from '../consent-guard.js';
const env={...process.env,SUPABASE_URL:'https://local.invalid',SUPABASE_SERVICE_ROLE_KEY:'local',
  EMAIL_CONFIRMATION_ENABLED:'true',CONSENT_TAGGING_ENABLED:'true',
  CONFIRMATION_FROM:'10:10 and Healthy <brandon@1010andhealthy.com>',
  CONFIRMATION_ORIGIN:'https://consent-recheck-staging.up.railway.app'};
const email=env.CONSENT_TEST_INBOXES;
function requireSafe(condition){if(!condition)throw Error('held')}
async function run(){
 requireSafe(env.RAILWAY_ENVIRONMENT_NAME==='staging' && env.RAILWAY_SERVICE_ID==='5f884d64-9b28-4bca-936c-5cc6c31dde7f');
 requireSafe(email && createHash('sha256').update(email).digest('hex')==='4ef3db45f053cb3a5ded07eaba01b802c6b96f2f9d4fb870de88cfc2717b1d7c');
 for(const k of ['KIT_V4_API_KEY','RESEND_API_KEY']){
  if(!env[k]||env[k].includes('${{')){console.log(k,'unresolved');throw Error()}
 }
 const db=new PGlite();
 await db.exec(`create role anon; create role authenticated; create role service_role;
 create table public.persons(email text unique,first_name text,email_marketing_consent boolean,email_consent_at timestamptz,
 email_consent_source text,lead_magnet_electrolytes boolean,lead_magnet_4_hormones boolean,id uuid default gen_random_uuid());`);
 for(const f of ['quiz-consent.sql','consent-guard.sql','email-confirmation.sql'])
  await db.exec(readFileSync(new URL(f,import.meta.url),'utf8'));
 await db.exec('set role service_role');
 let sent=false,createdId=null;
 const http=async(url,opts)=>{
   const u=new URL(url),b=JSON.parse(opts.body||'{}');
   if(u.origin===env.SUPABASE_URL){
     const fn=u.pathname.split('/').at(-1);
     requireSafe(['email_confirmation','consent_guard'].includes(fn));
     const args=fn==='email_confirmation'?[b.p_action,b.p_hash]:[b.p_email,b.p_source,b.p_action];
     const sql='select public.'+fn+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as result';
     const data=(await db.query(sql,args)).rows[0].result;
     return {ok:true,json:async()=>data};
   }
   if(u.origin==='https://api.resend.com'){
     requireSafe(!sent && u.pathname==='/emails' && b.to.length===1 && b.to[0]===email);
     opts.headers['Idempotency-Key']='consent-inbox-staging-single-20261226-v2';
     sent=true;
   }else{
     requireSafe(u.origin==='https://api.kit.com');
     if(opts.method!=='POST')requireSafe(u.pathname==='/v4/subscribers'&&u.searchParams.get('email_address')===email);
     else if(u.pathname==='/v4/subscribers')requireSafe(b.email_address===email&&sent&&!createdId);
     else requireSafe(createdId && u.pathname==='/v4/tags/27822900/subscribers/'+createdId);
   }
   const r=await fetch(url,opts);
   console.log(u.hostname,opts.method||'GET',r.status);
   if(r.ok&&u.pathname==='/v4/subscribers'&&opts.method==='POST'){
     const s=(await r.clone().json()).subscriber;
     requireSafe(s.email_address.toLowerCase()===email&&s.state==='active'&&Number.isSafeInteger(s.id));
     createdId=s.id;
   }
   if(createdId && r.ok && opts.method!=='POST' && u.hostname==='api.kit.com'){
     const rows=(await r.clone().json()).subscribers;
     console.log('post-create lookup',rows?.length===0?'empty':rows?.length===1&&rows[0].id===createdId&&rows[0].state==='active'&&Array.isArray(rows[0].tags)?'matched':'review');
   }
   return r;
 };
 const before=await worker.lookupKit(email,env,http);
 requireSafe(before==='new');
 await db.query("select public.queue_email_confirmation($1,'quiz',true,'quiz-marketing-v1')",[email]);
 const app=express(),path='/api/confirm-email';
 app.disable('x-powered-by');
 app.get(path,(req,res)=>flow.page(req,res,{env}));
 app.post(path,express.json({limit:'2kb'}),async(req,res)=>{
   if(req.headers.origin!==env.CONFIRMATION_ORIGIN)return res.sendStatus(403);
   await flow.confirm(req,res,{env,http});
   console.log('confirmation',res.statusCode);
   if(res.statusCode===200)setTimeout(()=>process.exit(0),60000).unref();
 });
 app.use((err,req,res,next)=>res.sendStatus(400));
 await new Promise(resolve=>app.listen(8080,'0.0.0.0',resolve));
 await new Promise(resolve=>setTimeout(resolve,5000));
 const result=await flow.dispatch({env,http});
 console.log('dispatch',result);
 requireSafe(result==='accepted');
}
setTimeout(()=>process.exit(0),86400000).unref();
run().catch(()=>{console.log('staging stopped; review required');process.exit(1)});
