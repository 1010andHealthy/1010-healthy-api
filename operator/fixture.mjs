// Local fixture only. Never package this module for deployment.
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {makeApp,makeStore} from './gateway.mjs';
export async function fixture(origin){
 const db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create role service_role;
 create schema auth;create table auth.users(id uuid primary key);
 create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);
 create function auth.jwt() returns jsonb language sql stable as $$ select current_setting('request.jwt.claims',true)::jsonb $$;
 create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;`);
 for(const f of ['../review/site-inquiries','../review/operator-access','gateway'])
   await db.exec(readFileSync(new URL(f+'.sql',import.meta.url),'utf8'));
 const user=randomUUID(),sid=randomUUID();
 await db.query('insert into auth.users values($1)',[user]);
 await db.query('insert into auth.sessions values($1,$2,null)',[sid,user]);
 await db.query('insert into private.inquiry_operators values($1,true)',[user]);
 await db.query("select public.record_site_inquiry($1,'contact',$2)",[randomUUID(),JSON.stringify({
   first_name:'Demo',email:'customer@example.org',message:'<b>Example</b> help',topic:'product',channel:'direct'})]);
 const issuer='https://example.invalid/auth/v1';
 let time=Date.now(),calls=0;
 const session={sub:user,session_id:sid,role:'authenticated',aal:'aal2',aud:'authenticated',iss:issuer,exp:Math.floor(time/1000)+3600};
 const authClient=()=>({
   async signInWithPassword({email,password}){
    calls++;
    if(email!=='demo@example.org'||password!=='example-only')return {error:true};
    return {data:{user:{id:user,email_confirmed_at:'confirmed',factors:[{id:'fake',factor_type:'totp',status:'verified'}]}}};
   },
   mfa:{async challengeAndVerify({code,factorId}){return code==='123456'&&factorId==='fake'?{data:{access_token:'test-only'}}:{error:true}}},
   async getClaims(){return {data:{claims:session}}},async signOut(){}
 });
 await db.exec('create role operator_app noinherit;grant inquiry_gateway to operator_app;set role operator_app');
 const store=makeStore({connect:async()=>({query:(q,p)=>db.query(q,p),release(){}})});
 const app=makeApp({origin,issuer,authClient,store,now:()=>time});
 return {app,db,session,advance:ms=>time+=ms,calls:()=>calls};
}
