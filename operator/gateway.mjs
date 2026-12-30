import express from 'express';
import {randomBytes} from 'node:crypto';
import {rateLimit} from 'express-rate-limit';
import {fileURLToPath} from 'node:url';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(x);
const events=['claim','view','release','close','reopen','recover'];
const cookie='__Host-operator';
const flags={httpOnly:true,secure:true,sameSite:'strict',path:'/'};
const deny=()=>{throw Object.assign(new Error('Denied'),{code:'42501'})};
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
export async function runQuery(db,claims,op,input={}){
  const {sub,session_id,aal,role}=claims;
  if(!uuid(sub)||!uuid(session_id)||aal!=='aal2'||role!=='authenticated')deny();
  const rows=async(q,params=[])=>(await db.query(q,params)).rows;
  await rows("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub,session_id,aal,role})]);
  if(op==='authorize')return (await rows('select inquiry_ops.authorize() ok'))[0].ok;
  if(op==='queue')return rows(`select q.*, q.status in ('new','working') and q.received < now()-interval '24 hours' as overdue,
    greatest(0,floor(extract(epoch from now()-q.received)/3600))::int as hours_open
    from inquiry_ops.queue($1) q order by q.received,q.request_id`,[input.closed]);
  if(op==='history')return rows('select * from inquiry_ops.history($1)',[input.id]);
  if(op==='act')return (await rows('select inquiry_ops.act($1,$2) result',[input.id,input.event]))[0].result;
  deny();
}
export function makeStore(pool){
 return async (...args)=>{
   const db=await pool.connect();let discard=false;
   try{
     await db.query('begin');
     await db.query('set local role inquiry_gateway');
     const value=await runQuery(db,...args);
     await db.query('commit');return value;
   }catch(e){try{await db.query('rollback')}catch{discard=true}throw e}
   finally{db.release(discard)}
 };
}
export function makeApp({origin,issuer,authClient,store,now=Date.now}){
 const app=express(), sessions=new Map();
 app.disable('x-powered-by');app.disable('etag');
 const expire=async id=>{
   const s=sessions.get(id);sessions.delete(id);
   if(s)try{await s.auth.signOut({scope:'local'})}catch{}
 };
 const stale=s=>now()>=s.until||now()-s.last>=600000;
 const timer=setInterval(()=>{for(const [id,s] of sessions)if(stale(s))void expire(id)},30000);
 timer.unref();app.locals.stop=()=>clearInterval(timer);
 app.use((req,res,next)=>{
  res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
   'X-Frame-Options':'DENY','X-Robots-Tag':'noindex, nofollow',
   'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"});
  if(req.headers.host!==new URL(origin).host||req.originalUrl.includes('?'))return res.sendStatus(400);
  next();
 });
 app.use(express.static(fileURLToPath(new URL('./public',import.meta.url)),{redirect:false,etag:false,lastModified:false}));
 app.use('/operator',(req,res,next)=>{
   if(req.method!=='POST'||req.headers.origin!==origin||!req.is('application/json')||req.get('X-Operator')!=='1')return res.sendStatus(403);
   next();
 },express.json({limit:'3kb',inflate:false,strict:true}));
 // Global ceiling for this private single-instance service. Also require ingress throttling.
 app.use('/operator/login',rateLimit({windowMs:60000,limit:10,keyGenerator:()=> 'login',standardHeaders:true,legacyHeaders:false}));
 app.post('/operator/:op',async(req,res)=>{
  const op=req.params.op,input=req.body;
  const id=(req.headers.cookie||'').split(/; */).find(x=>x.startsWith(cookie+'='))?.slice(cookie.length+1);
  const clear=()=>res.clearCookie(cookie,flags);
  let pending;
  try{
   if(op==='logout'){clear();await expire(id);return res.sendStatus(204)}
   if(op==='login'){
    if(!exact(input,['email','password','code'])||typeof input.email!=='string'||input.email.length>254||
      typeof input.password!=='string'||!input.password||typeof input.code!=='string'||!/^\d{6}$/.test(input.code))return res.sendStatus(400);
    clear();await expire(id);
    const auth=pending=authClient();
    const login=await auth.signInWithPassword({email:input.email.trim(),password:input.password});
    const user=login.data?.user;
    const factor=user?.factors?.find(f=>f.factor_type==='totp'&&f.status==='verified');
    if(login.error||!factor||!user.email_confirmed_at||user.is_anonymous)deny();
    const mfa=await auth.mfa.challengeAndVerify({factorId:factor.id,code:input.code});
    const token=mfa.data?.access_token;
    if(mfa.error||!token)deny();
    const verified=await auth.getClaims(token);
    const c=verified.data?.claims;
    if(verified.error||!c||c.iss!==issuer||c.aud!=='authenticated'||c.sub!==user.id||!uuid(c.sub)||!uuid(c.session_id)||
       c.aal!=='aal2'||c.role!=='authenticated'||!Number.isSafeInteger(c.exp)||c.exp*1000<=now())deny();
    const claims={sub:c.sub,session_id:c.session_id,aal:c.aal,role:c.role};
    if(!await store(claims,'authorize'))deny();
    const key=randomBytes(32).toString('hex'),until=Math.min(c.exp*1000,now()+1800000);
    sessions.set(key,{auth,claims,last:now(),until});pending=null;
    return res.cookie(cookie,key,{...flags,maxAge:until-now()}).sendStatus(204);
   }
   const s=sessions.get(id);
   if(!s||stale(s)){clear();await expire(id);return res.sendStatus(401)}
   if(!(op==='queue'&&exact(input,['closed'])&&typeof input.closed==='boolean'||
        op==='history'&&exact(input,['id'])&&uuid(input.id)||
        op==='act'&&exact(input,['id','event'])&&uuid(input.id)&&events.includes(input.event)))return res.sendStatus(400);
   const result=await store(s.claims,op,input);
   if(sessions.get(id)!==s||stale(s))return res.sendStatus(401);
   s.last=now();
   return result===null?res.sendStatus(409):res.json(result);
  }catch(e){
   if(pending)try{await pending.signOut({scope:'local'})}catch{}
   if(e.code==='42501'){clear();await expire(id);return res.sendStatus(401)}
   return res.sendStatus(503);
  }
 });
 app.use((err,req,res,next)=>res.sendStatus(err.status===413?413:400));
 return app;
}
