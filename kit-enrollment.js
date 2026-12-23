'use strict';
const TAGS = { consent: 27734972, guide: 24975072, max2o: 24975074 };
const emailKey = value => String(value || '').trim().toLowerCase();
function configuration(env) {
  const since = env.KIT_ENROLLMENT_SINCE;
  if (!since || !Number.isFinite(Date.parse(since)) || Date.parse(since) > Date.now())
    throw new Error('Set KIT_ENROLLMENT_SINCE to the approved activation timestamp');
  const productIds = (env.KIT_MAX2O_PRODUCT_IDS || '').split(',').map(s => s.trim()).filter(Boolean);
  if (productIds.some(s => !/^prod_[A-Za-z0-9]+$/.test(s))) throw new Error('Invalid Max2O product allowlist');
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY || !env.KIT_API_KEY)
    throw new Error('Required server-side integration credentials are missing');
  if (new URL(env.SUPABASE_URL).protocol !== 'https:') throw new Error('Supabase HTTPS required');
  return { since: new Date(since).toISOString(), productIds, live: env.KIT_ENROLLMENT_ENABLED === 'true',
    supabaseUrl: env.SUPABASE_URL.replace(/\/$/,''), supabaseKey: env.SUPABASE_SERVICE_ROLE_KEY, kitKey:env.KIT_API_KEY };
}
function makeClient(config, fetchImpl=fetch) {
  async function request(url, headers, method='GET', body) {
    const res=await fetchImpl(url,{method,headers:{...headers,'Content-Type':'application/json'}, ...(body===undefined?{}:{body:JSON.stringify(body)}), signal:AbortSignal.timeout(10000)});
    // Do not log response bodies, keys, addresses or query URLs.
    if (!res.ok) throw new Error('integration HTTP '+res.status);
    return res.json();
  }
  const kit=(path,method='GET',body)=>request('https://api.kit.com/v4'+path,{'X-Kit-Api-Key':config.kitKey},method,body);
  const sbHeaders={apikey:config.supabaseKey,...(config.supabaseKey.startsWith('sb_secret_')?{}:{Authorization:'Bearer '+config.supabaseKey})};
  return {
    async candidates() {
      const rows=await request(config.supabaseUrl+'/rest/v1/rpc/kit_enrollment_candidates',sbHeaders,'POST',{p_since:config.since,p_max2o_product_ids:config.productIds});
      if(!Array.isArray(rows)||rows.some(r=>!r||!emailKey(r.email)||!Object.hasOwn(TAGS,r.journey)||r.journey==='consent')) throw new Error('Unexpected candidate response');
      return rows;
    },
    async lookup(email) {
      const result=await kit('/subscribers?'+new URLSearchParams({email_address:email,status:'all',include:'tags',per_page:'100',slim:'true'}));
      if(!Array.isArray(result.subscribers)||result.pagination?.has_next_page!==false) throw new Error('Incomplete Kit lookup');
      const exact=result.subscribers.filter(s=>emailKey(s.email_address)===emailKey(email));
      if(exact.length!==1||result.subscribers.length!==1) return null;
      if(exact[0].state!=='active'||!Array.isArray(exact[0].tags)) return null;
      return exact[0];
    },
    async current(id) {
      const result=await kit('/subscribers/'+encodeURIComponent(id));
      return result.subscriber;
    },
    async tag(id,tagId) {
      await kit('/tags/'+tagId+'/subscribers/'+encodeURIComponent(id),'POST',{});
    }
  };
}
async function processCandidate(row, client, live=false) {
  const journey=row.journey, email=emailKey(row.email);
  if (!['guide','max2o'].includes(journey) || !email.includes('@') || /\+audit-/.test(email)) return 'invalid';
  const subscriber=await client.lookup(email);
  // No automatic creation/reactivation: missing or inactive addresses require a confirmation flow.
  if (!subscriber || subscriber.state!=='active') return 'not_active_or_missing';
  const fresh=await client.current(subscriber.id);
  if(!fresh||fresh.state!=='active'||emailKey(fresh.email_address)!==email) return 'not_active_or_missing';
  const tagIds=new Set(subscriber.tags.map(t=>Number(t.id)));
  // Existing source tag = no replay/re-enroll. If manually pre-tagged, owner must review.
  if(tagIds.has(TAGS[journey])) return 'already_tagged';
  if(!live) return 'would_enroll';
  // Re-read CRM eligibility immediately before making any writes.
  const eligible=await client.candidates();
  if(!eligible.some(r=>emailKey(r.email)===email && r.journey===journey)) return 'consent_changed';
  if(!tagIds.has(TAGS.consent)) await client.tag(subscriber.id,TAGS.consent);
  // Strongly consistent Kit read immediately before the trigger tag.
  const again=await client.current(subscriber.id);
  if(!again||again.state!=='active'||emailKey(again.email_address)!==email) return 'not_active_or_missing';
  await client.tag(subscriber.id,TAGS[journey]);
  return 'trigger_tag_added';
}
async function run(client,live=false) {
  const candidates=await client.candidates();
  const seen=new Set(), counts={};
  for (const row of candidates) {
    const key=emailKey(row.email)+'|'+row.journey;
    if(seen.has(key)) continue;
    seen.add(key);
    // Stop on integration failure; existing tags make the next run replay-safe.
    const result=await processCandidate(row,client,live);
    counts[result]=(counts[result]||0)+1;
  }
  return counts;
}
async function main() {
  require('dotenv').config();
  const config=configuration(process.env);
  const result=await run(makeClient(config),config.live);
  console.log(JSON.stringify({event:'kit_enrollment_job',mode:config.live?'live':'dry-run',max2oConfigured:config.productIds.length>0,counts:result}));
}
if(require.main===module)main().catch(e=>{console.error(JSON.stringify({event:'kit_enrollment_failed',error:e.message.startsWith('integration HTTP')?e.message:'configuration or invalid response'}));process.exitCode=1;});
module.exports={TAGS,configuration,makeClient,processCandidate,run};
