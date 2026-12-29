import {createClient} from '@supabase/supabase-js';
import pg from 'pg';
import {makeApp,makeStore} from './gateway.mjs';
const e=process.env, origin=e.OPERATOR_ORIGIN, base=e.OPERATOR_SUPABASE_URL;
if(e.RAILWAY_PROJECT_ID!=='f2a9e287-7f8b-4b3a-b3fe-8837469589a6'||
   e.RAILWAY_ENVIRONMENT_ID!=='6420405b-e66e-4b3a-a6de-0ac69573e777'||
   e.OPERATOR_ENABLED!=='staging-only'||e.RAILWAY_ENVIRONMENT_NAME!=='staging'||
   !/^https:\/\/[a-z0-9.-]+$/.test(origin)||new URL(origin).origin!==origin||
   /(^|\.)(1010andhealthy\.com|sintra\.site)$/.test(new URL(origin).hostname)||
   !/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(base)||
   !e.OPERATOR_PUBLISHABLE_KEY?.startsWith('sb_publishable_')||!e.OPERATOR_DB_PASSWORD||
   e.OPERATOR_DB_HOST!=='db.'+new URL(base).hostname||e.OPERATOR_DB_USER!=='operator_app'||
   Object.keys(e).some(k=>/^(SUPABASE_SERVICE|STRIPE_|KIT_|RESEND_|DATABASE_URL|PGPASSWORD|PGHOST)/.test(k)))
 throw Error('Isolated operator staging configuration required');
const pool=new pg.Pool({host:e.OPERATOR_DB_HOST,port:5432,database:'postgres',user:e.OPERATOR_DB_USER,
 password:e.OPERATOR_DB_PASSWORD,ssl:{rejectUnauthorized:true},max:4,connectionTimeoutMillis:5000,statement_timeout:5000});
pool.on('error',()=>console.error('operator_pool_unavailable'));
const access=await pool.query(`select current_user='operator_app' and not rolsuper and not rolbypassrls
  and not rolcreaterole and not rolcreatedb and not rolinherit
  and pg_has_role(current_user,'inquiry_gateway','MEMBER')
  and not has_schema_privilege(current_user,'private','USAGE') as safe
  from pg_roles where rolname=current_user`);
if(access.rows[0]?.safe!==true)throw Error('Restricted database login required');
const authClient=()=>createClient(base,e.OPERATOR_PUBLISHABLE_KEY,{auth:{persistSession:false,
 autoRefreshToken:false,detectSessionInUrl:false},global:{fetch:(url,options)=>fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(8000)})}}).auth;
makeApp({origin,issuer:base+'/auth/v1',authClient,store:makeStore(pool)}).listen(Number(e.PORT||3000),'0.0.0.0');
