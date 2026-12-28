// Only the confirmed callback can request creation. Never subscribe via a form.
const tags = new Map([['guide',24975072],['ebook',27822899],['quiz',27822900]]);
async function processRequest(email,source,{env=process.env,http=fetch,confirmedNew=false,wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}) {
  if (env.CONSENT_TAGGING_ENABLED!=='true') return 'disabled';
  const key=env.KIT_V4_API_KEY, role=env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key || !role || !env.SUPABASE_URL?.startsWith('https://')) return 'unavailable';
  if (!tags.has(source) || typeof email!=='string') return 'invalid';
  email=email.trim().toLowerCase();
  if (email.length>254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'invalid';
  if (!require('./consent-recipient')(email,env)) return 'blocked';
  const options=()=>({redirect:'error',signal:AbortSignal.timeout(5000)});
  const guard=async action=>{
    const response=await http(env.SUPABASE_URL.replace(/\/$/,'')+'/rest/v1/rpc/consent_guard',{
      ...options(),method:'POST',headers:{apikey:role,Authorization:'Bearer '+role,'Content-Type':'application/json'},
      body:JSON.stringify({p_email:email,p_source:source,p_action:action})
    });
    if (!response.ok) throw Error();
    return response.json();
  };
  const kit='https://api.kit.com/v4/';
  const headers={'X-Kit-Api-Key':key};
  let claimed=false;
  try {
    const status=await guard('check');
    if (status!=='ready') return status;
    const lookup=()=>lookupKit(email,env,http);
    let user=await lookup();
    if (user==='blocked') return await guard('suppress');
    if (user==='new' && !confirmedNew) return 'pending';
    if (typeof user==='string' && user!=='new') return user;
    const tag=tags.get(source);
    const result=await guard('claim');
    if (result!=='claimed') return result;
    claimed=true;
    if (user==='new') {
      const response=await http(kit+'subscribers',{...options(),method:'POST',
        headers:{...headers,'Content-Type':'application/json'},
        body:JSON.stringify({email_address:email,state:'active'})});
      if (![200,201].includes(response.status)) throw Error();
      const created=(await response.json()).subscriber;
      if (!Number.isSafeInteger(created?.id) || created.id<=0 ||
          created.email_address?.trim().toLowerCase()!==email || created.state!=='active') throw Error();
      // Email search can lag. Verify the specific subscriber returned by Kit.
      const endpoint=kit+'subscribers/'+created.id;
      let read;
      for (const delay of [0,300,800,1500,2500]) {
        if (delay) await wait(delay);
        read=await http(endpoint,{...options(),headers});
        if (read.status!==404) break;
      }
      if (!read.ok) throw Error();
      user=(await read.json()).subscriber;
      if (user?.id!==created.id || user.email_address?.trim().toLowerCase()!==email) throw Error();
      if (['cancelled','bounced','complained','blocked','unsubscribed'].includes(user.state)) return await guard('suppress');
      if (user.state!=='active') throw Error();
      const list=await http(endpoint+'/tags',{...options(),headers});
      if (!list.ok) throw Error();
      const current=await list.json();
      if (current.pagination?.has_next_page!==false || !Array.isArray(current.tags) ||
          !current.tags.every(t=>Number.isSafeInteger(t.id))) throw Error();
      user.tags=current.tags;
    }
    const finalState=await guard('recheck');
    if (finalState==='blocked') return 'blocked';
    if (finalState!=='eligible') throw Error();
    if (!user.tags.some(t=>t.id===tag)) {
      const r=await http(kit+'tags/'+tag+'/subscribers/'+user.id,{...options(),method:'POST',headers});
      if (![200,201,204].includes(r.status)) throw Error();
    }
    return await guard('done');
  } catch {
    if (!claimed) return 'unavailable';
    try { await guard('uncertain'); } catch { /* retained claim prevents replay */ }
    return 'uncertain';
  }
}
async function lookupKit(email,env,http) {
  const query=new URLSearchParams({email_address:email,status:'all',include:'tags'});
  const lookup=await http('https://api.kit.com/v4/subscribers?'+query,{
    redirect:'error',signal:AbortSignal.timeout(5000),headers:{'X-Kit-Api-Key':env.KIT_V4_API_KEY}});
  if (!lookup.ok) return 'unavailable';
  const {subscribers:list,pagination}=await lookup.json();
  if (!Array.isArray(list) || pagination?.has_next_page!==false || list.length>1) return 'review';
  if (!list.length) return 'new';
  const user=list[0];
  if (user.email_address.trim().toLowerCase()!==email || !Number.isSafeInteger(user.id) || user.id<=0) return 'review';
  if (['cancelled','bounced','complained','blocked','unsubscribed'].includes(user.state)) return 'blocked';
  if (user.state!=='active') return 'pending';
  return Array.isArray(user.tags)?user:'review';
}
module.exports=processRequest;
module.exports.lookupKit=lookupKit;

// One reviewed request per invocation. Pass JSON through protected stdin only.
if (require.main===module) {
  (async()=>{
    let data='';
    for await (const chunk of process.stdin) {
      data+=chunk;
      if (data.length>2048) throw Error();
    }
    const {email,source}=JSON.parse(data);
    const outcome=await processRequest(email,source);
    if (!['pending','disabled','invalid','blocked','done','uncertain','unavailable','review','busy'].includes(outcome)) throw Error();
    console.log(outcome);
    if (outcome!=='done') process.exitCode=1;
  })().catch(()=>{console.error('request_failed');process.exitCode=1;});
}
