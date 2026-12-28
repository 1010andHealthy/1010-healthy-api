const {randomBytes,createHash}=require('node:crypto');
const worker=require('./consent-guard');
const hash=value=>createHash('sha256').update(value).digest('hex');
const path='/api/confirm-email';
function enabled(env){
  return env.EMAIL_CONFIRMATION_ENABLED==='true' && env.CONSENT_TAGGING_ENABLED==='true'
    && env.KIT_V4_API_KEY && env.SUPABASE_SERVICE_ROLE_KEY && env.SUPABASE_URL?.startsWith('https://');
}
async function rpc(env,http,name,data){
  const key=env.SUPABASE_SERVICE_ROLE_KEY;
  const response=await http(env.SUPABASE_URL.replace(/\/$/,'')+'/rest/v1/rpc/'+name,{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),
    headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},
    body:JSON.stringify(data)});
  if(!response.ok) throw Error();
  return response.json();
}
async function inspect(env,http,action,digest){
  const row=await rpc(env,http,'email_confirmation',{p_action:action,p_hash:digest});
  if(!row) return null;
  if(!row.email) return false;
  if (!require('./consent-recipient')(row.email,env)) return false;
  const state=await worker.lookupKit(row.email,env,http);
  if(state==='blocked'){
    await rpc(env,http,'consent_guard',{p_action:'suppress',p_email:row.email,p_source:row.source});
    return false;
  }
  if(state==='unavailable') throw Error();
  if(typeof state==='string' && state!=='new') return false;
  return {...row,isNew:state==='new'};
}
// Private scheduled command only. No public endpoint accepts a recipient or a sender.
async function dispatch({env=process.env,http=fetch}={}){
  if(!enabled(env) || !env.RESEND_API_KEY || !env.CONFIRMATION_FROM) return 'disabled';
  const origin=new URL(env.CONFIRMATION_ORIGIN);
  if(origin.protocol!=='https:' || origin.origin!==env.CONFIRMATION_ORIGIN) throw Error();
  const token=randomBytes(32).toString('hex');
  const digest=hash(token);
  const next=await inspect(env,http,'reserve',digest);
  if(next===null) return 'empty';
  if(!next) return 'held';
  // A block or withdrawal can arrive while Kit is being queried.
  const current=await rpc(env,http,'email_confirmation',{p_action:'inspect',p_hash:digest});
  if (current?.email!==next.email || current.source!==next.source) return 'held';
  const response=await http('https://api.resend.com/emails',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
    headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'confirm-'+digest},
    body:JSON.stringify({from:env.CONFIRMATION_FROM,to:[next.email],
      subject:'Confirm your email for 10:10 and Healthy',
      text:['Someone requested wellness emails from 10:10 and Healthy using this address.',
        'To receive wellness education and occasional product offers, open the link and select Confirm. You can unsubscribe anytime.',
        origin.origin+path+'#'+token,
        'The link expires in 24 hours. If you did not request these emails, ignore this message.'].join('\n\n')})});
  if(!response.ok || !(await response.json()).id) throw Error();
  return 'accepted';
}
function page(req,res,{env=process.env}={}){
  if(!enabled(env)) return res.sendStatus(404);
  const nonce=randomBytes(18).toString('base64');
  res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex',
    'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; connect-src 'self'; script-src 'nonce-"+nonce+"'; style-src 'nonce-"+nonce+"'"});
  res.type('html').send(`<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Confirm your email | 10:10 and Healthy</title>
<style nonce="${nonce}">body{background:#fafbf6;color:#183e27;font:18px/1.55 system-ui;margin:12vh auto;max-width:32em;padding:1.5rem}button{font:inherit;padding:.7em 1.4em;border:none;border-radius:8px;background:#194128;color:white;cursor:pointer}button:disabled{opacity:.55}h1{line-height:1.2}</style>
<main><b>10:10 and Healthy</b><h1>Confirm your email</h1>
<p id="message" role="status">Select Confirm to receive wellness education and occasional product offers by email. You can unsubscribe anytime.</p>
<button disabled>Confirm</button><noscript>Enable JavaScript to confirm your email.</noscript></main>
<script nonce="${nonce}">
const token=location.hash.slice(1),button=document.querySelector('button'),msg=document.getElementById('message');
history.replaceState(null,'',location.pathname);
if(/^[a-f0-9]{64}$/.test(token))button.disabled=false;
else msg.textContent='Open the complete link in your confirmation email.';
button.onclick=async()=>{
 button.disabled=true;
 try{
 const r=await fetch(location.pathname,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token})});
 msg.textContent=r.status===200?'Thank you. Your email is confirmed.':r.status===202?'We received your confirmation. Your signup is still pending.':r.status===410?'This link is expired or no longer available. If you already confirmed, no action is needed.':'We could not verify your request. Please reopen the email link later.';
 }catch{msg.textContent='Please check your connection and reopen the email link.'}
 button.hidden=true;
};
</script></html>`);
}
async function confirm(req,res,{env=process.env,http=fetch}={}){
  res.set('Cache-Control','no-store');
  if(!enabled(env)) return res.sendStatus(404);
  const token=req.body?.token;
  if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token)) return res.sendStatus(410);
  const digest=hash(token);
  try{
    const next=await inspect(env,http,'inspect',digest);
    if(!next) return res.sendStatus(410);
    const row=await rpc(env,http,'email_confirmation',{p_action:'confirm',p_hash:digest});
    if(row?.email!==next.email||row?.source!==next.source) return res.sendStatus(410);
    const result=await worker(row.email,row.source,{env,http,confirmedNew:next.isNew});
    return res.sendStatus(result==='done'?200:202);
  }catch{return res.sendStatus(503);}
}
// Scheduler has an independent kill switch. Never run on web-server startup.
async function runBatch({env=process.env,send=dispatch}={}) {
  const counts={accepted:0,held:0};
  if (env.CONFIRMATION_SENDER_ENABLED!=='true') return {...counts,status:'disabled'};
  if (!enabled(env) || !env.RESEND_API_KEY || !env.CONFIRMATION_FROM ||
      !env.CONSENT_TEST_INBOXES?.trim() || !env.CONFIRMATION_ORIGIN ||
      new URL(env.CONFIRMATION_ORIGIN).origin!==env.CONFIRMATION_ORIGIN ||
      !env.CONFIRMATION_ORIGIN.startsWith('https://')) throw Error('invalid sender configuration');
  for(let i=0;i<10;i++){
    const state=await send({env});
    if(state==='empty')return {...counts,status:'empty'};
    if(state!=='accepted' && state!=='held')throw Error('unexpected sender state');
    counts[state]++;
  }
  return {...counts,status:'batch_limit'};
}
module.exports={dispatch,page,confirm,runBatch};
if(require.main===module){
  runBatch().then(result=>console.log(JSON.stringify(result))).catch(()=>{
    console.error('confirmation_dispatch_needs_review');process.exitCode=1;
  });
}
