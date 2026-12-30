import pg from 'pg';
import {readFileSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import {deliver} from './mail.mjs';
const e=process.env;
if(e.RAILWAY_PROJECT_ID!=='f2a9e287-7f8b-4b3a-b3fe-8837469589a6'||e.RAILWAY_ENVIRONMENT_ID!=='6420405b-e66e-4b3a-a6de-0ac69573e777'||
 e.RAILWAY_SERVICE_ID!=='1e48f1ad-6e4a-4915-8e65-97cdb0fe1e50'||e.RAILWAY_ENVIRONMENT_NAME!=='staging'||
 !e.RESEND_API_KEY?.startsWith('re_')||!e.NOTIFY_DB_PASSWORD)throw Error('staging configuration required');
const pool=new pg.Pool({host:'db.ozonimlfijsloubmmpzv.supabase.co',database:'postgres',port:5432,
 user:'inbox_notifier',password:e.NOTIFY_DB_PASSWORD,max:1,connectionTimeoutMillis:8000,idleTimeoutMillis:65000,
 ssl:{rejectUnauthorized:true,ca:readFileSync('ca.pem','utf8')},statement_timeout:6000});
pool.on('error',()=>console.warn('connection interrupted'));
let ready=false;
for(;;){
 let pause=30000;
 try{
  const {rows:[item]}=await pool.query('select * from inbox_alerts.take()');
  if(!ready){ready=true;console.log('worker_ready')}
  if(item){
   await deliver(item);
   await pool.query('select inbox_alerts.ack($1)',[item.job]);
   console.log('provider_accepted',item.kind);pause=1100;
  }
 }catch(err){console.warn('worker_retry',/^[A-Z0-9]{5}$/.test(err.code)?err.code:'pending')}
 await sleep(pause);
}
