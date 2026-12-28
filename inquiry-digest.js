// Scheduled console command only. No request body or customer can select a recipient.
async function digest({env=process.env,http=fetch,now=new Date()}={}){
 if(env.CRM_DIGEST_ENABLED!=='true')return 'disabled';
 const {SUPABASE_SERVICE_ROLE_KEY:role,SUPABASE_URL:base,RESEND_API_KEY:key,
   CRM_DIGEST_FROM:from,CRM_DIGEST_TO:to}=env;
 const valid=s=>typeof s==='string' && /^[^\s,;<>@]+@[^\s,;<>@]+\.[^\s,;<>@]+$/.test(s);
 if(!role||!key||!base?.startsWith('https://')||new URL(base).origin!==base||
    !valid(from)||!valid(to)||!(env.CRM_TEST_EMAILS||'').split(',').map(s=>s.trim()).includes(to))
   throw Error('configuration');
 const opts=()=>({method:'POST',redirect:'error',signal:AbortSignal.timeout(8000)});
 const result=await http(base+'/rest/v1/rpc/inquiry_backlog',{...opts(),
   headers:{apikey:role,Authorization:'Bearer '+role,'Content-Type':'application/json'},body:'{}'});
 if(!result.ok)throw Error('unavailable');
 const {contacts,orders,overdue}=await result.json();
 if(![contacts,orders,overdue].every(n=>Number.isSafeInteger(n)&&n>=0)||overdue>contacts+orders)
   throw Error('unexpected counts');
 if(!contacts&&!orders)return 'empty';
 const parts=new Intl.DateTimeFormat('en-US',{timeZone:'America/Indiana/Indianapolis',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
 const date=Object.fromEntries(parts.map(x=>[x.type,x.value]));
 const day=[date.year,date.month,date.day].join('-');
 const sent=await http('https://api.resend.com/emails',{...opts(),
   headers:{Authorization:'Bearer '+key,'Content-Type':'application/json','Idempotency-Key':'crm-inbox-'+day},
   body:JSON.stringify({from,to:[to],subject:'10:10 and Healthy follow-up for '+day,
   text:['Open contact messages — '+contacts,'Open order inquiries — '+orders,
     'Open longer than 24 hours — '+overdue,'','Review the private inbox before replying. Order inquiries are unpaid.'].join('\n')})});
 if(!sent.ok||!(await sent.json()).id)throw Error('review required');
 return 'accepted';
}
module.exports=digest;
if(require.main===module)digest().then(s=>console.log(s)).catch(()=>{
 console.error('inquiry_digest_needs_review');process.exitCode=1;
});
