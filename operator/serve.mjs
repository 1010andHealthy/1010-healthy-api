import {createServer} from 'node:http';
import {protect} from './access.mjs';
import {createClient} from '@supabase/supabase-js';
import {readFileSync} from 'node:fs';
import pg from 'pg';
import {makeApp,makeStore} from './gateway.mjs';
const e=process.env, origin=e.OPERATOR_ORIGIN, base=e.OPERATOR_SUPABASE_URL;
if(e.RAILWAY_SERVICE_ID!=='6a11bb20-df1f-42c0-a804-2fa09d93fc9a'||e.RAILWAY_PROJECT_ID!=='f2a9e287-7f8b-4b3a-b3fe-8837469589a6'||
   e.RAILWAY_ENVIRONMENT_ID!=='6420405b-e66e-4b3a-a6de-0ac69573e777'||
   e.OPERATOR_ENABLED!=='staging-only'||e.RAILWAY_ENVIRONMENT_NAME!=='staging'||
   origin!=='https://dashboard.1010andhealthy.com'||
   base!=='https://ozonimlfijsloubmmpzv.supabase.co'||
   !e.OPERATOR_PUBLISHABLE_KEY?.startsWith('sb_publishable_')||!e.OPERATOR_DB_PASSWORD||
   e.OPERATOR_DB_HOST!=='db.'+new URL(base).hostname||e.OPERATOR_DB_USER!=='operator_app'||
   Object.keys(e).some(k=>/^(SUPABASE_SERVICE|STRIPE_|KIT_|RESEND_|DATABASE_URL|PGPASSWORD|PGHOST)/.test(k)))
 throw Error('Isolated operator staging configuration required');
const pool=new pg.Pool({host:e.OPERATOR_DB_HOST,port:5432,database:'postgres',user:e.OPERATOR_DB_USER,
 password:e.OPERATOR_DB_PASSWORD,ssl:{ca:readFileSync('ca.pem','utf8'),rejectUnauthorized:true},max:4,connectionTimeoutMillis:5000,statement_timeout:5000});
pool.on('error',()=>console.error('operator_pool_unavailable'));
const access=await pool.query(`select current_user='operator_app' and not rolsuper and not rolbypassrls
  and not rolcreaterole and not rolcreatedb and not rolinherit
  and pg_has_role(current_user,'inquiry_gateway','MEMBER')
  and not has_schema_privilege(current_user,'private','USAGE') as safe
  from pg_roles where rolname=current_user`);
if(access.rows[0]?.safe!==true)throw Error('Restricted database login required');
const authClient=()=>createClient(base,e.OPERATOR_PUBLISHABLE_KEY,{auth:{persistSession:false,
 autoRefreshToken:false,detectSessionInUrl:false},global:{fetch:(url,options)=>fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(8000)})}}).auth;
const probe=await pool.connect();
try {
 await probe.query('begin');
 await probe.query('set local role inquiry_gateway');
 let denied=false;
 try {await probe.query('select inquiry_ops.authorize()')} catch(err) {
  if(err.code!=='42501'||err.message!=='operator access denied')throw err;
  denied=true;
 }
 if(!denied)throw Error('Session guard required');
}finally{await probe.query('rollback');probe.release()}
const settings=await fetch(base+'/auth/v1/settings',{headers:{apikey:e.OPERATOR_PUBLISHABLE_KEY},redirect:'error',signal:AbortSignal.timeout(8000)});
if(!settings.ok||(await settings.json()).disable_signup!==true)throw Error('Check signup configuration');
const app=makeApp({origin,issuer:base+'/auth/v1',authClient,store:makeStore(pool)});
const server=createServer(protect(app,e.ACCESS_AUD,e.ACCESS_OWNER)).listen(Number(e.PORT||3000),'::',async()=>{
 const local='http://127.0.0.1:'+server.address().port;
 const {request}=await import('node:http');
 async function check(path,method,expected){
  await new Promise((resolve,reject)=>{
   const req=request(local+path,{method,headers:{Host:new URL(origin).host,Origin:origin,'Content-Type':'application/json','X-Operator':'1'}},r=>{
    r.resume();if(r.statusCode!==expected||r.headers['cache-control']!=='no-store')return reject(Error('Private HTTP check failed'));resolve();
   });
   req.on('error',reject);req.end(method==='POST'?'{"closed":false}':undefined);
  });
 }
 await check('/','GET',403);await check('/operator/queue','POST',403);
 const privateHost=e.RAILWAY_PRIVATE_DOMAIN;
 if(/^([a-z0-9-]+)\.railway\.internal$/.test(privateHost)){
  console.log('operator_private_endpoint',privateHost+':'+server.address().port);
 }else console.log('operator_private_endpoint unavailable');
 console.log('operator_ready tls role session_guard signup_closed access_enforced anonymous_denied');
});
