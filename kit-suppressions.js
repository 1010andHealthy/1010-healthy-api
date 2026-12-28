// Private scheduled job. Read Kit only. Never remove or reactivate an address.
const statuses=['cancelled','bounced','complained'];
const normalize=value=>{
  if(typeof value!=='string')throw Error('invalid address');
  const email=value.trim().toLowerCase();
  if(email.length>254||!/^\S+@[^\s@]+\.[^\s@]+$/.test(email)||email.split('@').length!==2)throw Error('invalid address');
  return email;
};
async function sync({env=process.env,http=fetch}={}){
  if(env.KIT_SUPPRESSION_SYNC_ENABLED!=='true')return {status:'disabled'};
  const {KIT_V4_API_KEY:key,SUPABASE_URL:base,SUPABASE_SERVICE_ROLE_KEY:role}=env;
  if(!key||!role||!base?.startsWith('https://')||new URL(base).origin!==base)
    throw Error('invalid sync configuration');
  const options=()=>({redirect:'error',signal:AbortSignal.timeout(15000)});
  async function rpc(action,run=null,emails=[]){
    const res=await http(base+'/rest/v1/rpc/kit_suppression_sync',{...options(),method:'POST',
      headers:{apikey:role,Authorization:'Bearer '+role,'Content-Type':'application/json'},
      body:JSON.stringify({p_action:action,p_run:run,p_emails:emails})});
    if(!res.ok)throw Error('sync write failed');
    return res.json();
  }
  const run=await rpc('begin');
  if(typeof run!=='string'||!run||run==='busy')throw Error('sync unavailable');
  const counts={};
  for(const status of statuses){
    const cursors=new Set();
    let cursor=null;
    counts[status]=0;
    for(let page=0;;page++){
      if(page>=200)throw Error('sync page limit');
      const url=new URL('https://api.kit.com/v4/subscribers');
      url.searchParams.set('status',status);
      url.searchParams.set('per_page','250');
      if(cursor)url.searchParams.set('after',cursor);
      const res=await http(url.href,{...options(),method:'GET',headers:{'X-Kit-Api-Key':key}});
      if(!res.ok)throw Error('Kit unavailable');
      const {subscribers,pagination}=await res.json();
      if(!Array.isArray(subscribers)||subscribers.length>250||typeof pagination?.has_next_page!=='boolean')
        throw Error('invalid Kit page');
      const emails=subscribers.map(s=>{
        if(s?.state!==status)throw Error('unexpected Kit status');
        return normalize(s.email_address);
      });
      if(emails.length&&await rpc('block',run,emails)!=='blocked')throw Error('block not acknowledged');
      counts[status]+=emails.length;
      if(!pagination.has_next_page)break;
      cursor=pagination.end_cursor;
      if(!emails.length||typeof cursor!=='string'||!cursor||cursors.has(cursor))throw Error('bad cursor');
      cursors.add(cursor);
    }
  }
  if(await rpc('finish',run)!=='complete')throw Error('sync incomplete');
  return {status:'complete',scanned:counts};
}
module.exports=sync;
if(require.main===module)sync().then(r=>console.log(JSON.stringify(r))).catch(()=>{
  console.error('suppression_sync_needs_review');process.exitCode=1;
});
