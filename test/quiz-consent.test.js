const {test} = require('node:test');
const assert = require('node:assert/strict');
const handler = require('../quiz-consent');
const sample = {email:' Demo@Example.org ',marketing_consent:true,consent_version:'quiz-marketing-v1'};
async function run(t,body,enabled=true,ok=true,source="quiz") {
  process.env.CONSENT_TEST_INBOXES='demo@example.org';
  process.env.QUIZ_CONSENT_ENABLED=String(enabled);
  process.env.SUPABASE_URL='https://mock.invalid';
  process.env.SUPABASE_SERVICE_ROLE_KEY='mock';
  const calls=[];
  t.mock.method(global,'fetch',async(url,opts)=>{calls.push([url,JSON.parse(opts.body)]);return {ok};});
  const res={set(){},status(n){this.code=n;return this;},sendStatus(n){this.code=n;},json(v){this.value=v;}};
  await handler({body},res,source);
  return {...res,calls};
}
test('disabled by default',async t=>assert.equal((await run(t,sample,false)).code,404));
test('unchecked does not revoke or write',async t=>{
  const r=await run(t,{...sample,marketing_consent:false,tags:['email-consent']});
  assert.equal(r.value.status,'skipped');assert.equal(r.calls.length,0);
});
for (const bad of [{marketing_consent:'true'},{marketing_consent:undefined,tags:['email-consent']},{consent_version:'old'},{email:'invalid'}]) {
  test('reject '+JSON.stringify(bad),async t=>{
    const r=await run(t,{...sample,...bad});assert.equal(r.code,400);assert.equal(r.calls.length,0);
  });
}
test('only minimal fields reach private queue, never a Kit send',async t=>{
  const r=await run(t,{...sample,goal:'private',notes:'private',phone:'private',tags:['email-consent']});
  assert.equal(r.code,202);
  assert.deepEqual(r.calls,[['https://mock.invalid/rest/v1/rpc/record_quiz_consent_request',
    {p_email:'demo@example.org',p_opt_in:true,p_version:'quiz-marketing-v1'}]]);
});
test('database failure cannot claim success',async t=>assert.equal((await run(t,sample,true,false)).code,503));

const processRequest=require('../consent-guard');
const env={CONSENT_TEST_INBOXES:"demo@example.org",CONSENT_TAGGING_ENABLED:'true',KIT_V4_API_KEY:'test',SUPABASE_SERVICE_ROLE_KEY:'role',SUPABASE_URL:'https://mock.invalid'};
async function simulate({state='active',source='quiz',status='ready',claim='claimed',recheck='eligible',tags=[],fail=false,duplicate=false,lookup=true}={}){
  const calls=[];
  const http=async(url,config)=>{
    if(url.startsWith(env.SUPABASE_URL+'/')){
      const a=JSON.parse(config.body).p_action;calls.push(a);
      return {ok:true,json:()=>({check:status,claim,recheck,suppress:'blocked'}[a]||a)};
    }
    if(config.method==='POST'){
      calls.push(url);if(fail)throw Error();return {status:201};
    }
    calls.push('lookup');
    const u={state,id:9,tags,email_address:'demo@example.org'};
    return {ok:lookup,json:()=>({pagination:{has_next_page:false},subscribers:duplicate?[u,u]:state==='new'?[]:[u]})};
  };
  const result=await processRequest(sample.email,source,{http,env});
  return {result,calls};
}
for(const state of ['cancelled','complained','bounced','blocked','unsubscribed']){
 test(state+' persists a suppression without sending',async()=>assert.deepEqual(await simulate({state}),{result:'blocked',calls:['check','lookup','suppress']}));
}
for(const state of ['inactive','new','unknown']){
 test(state+' stays pending',async()=>assert.deepEqual(await simulate({state}),{result:'pending',calls:['check','lookup']}));
}
for(const status of ['blocked','done','pending','uncertain','busy']){
 test(status+' prevents Kit access',async()=>assert.deepEqual((await simulate({status})).calls,['check']));
}
for(const [source,id] of [['guide',24975072],['ebook',27822899],['quiz',27822900]]){
 test(source+' only applies its source tag',async()=>assert.deepEqual((await simulate({source})).calls,['check','lookup','claim','recheck','https://api.kit.com/v4/tags/'+id+'/subscribers/9','done']));
}
test('disabled by default',async()=>assert.equal(await processRequest(sample.email,'quiz',{env:{}}),'disabled'));
test('existing tag is not re-applied',async()=>assert.deepEqual((await simulate({tags:[{id:27822900}]})).calls,['check','lookup','claim','recheck','done']));
test('suppression between lookup and claim wins',async()=>assert.deepEqual((await simulate({claim:'blocked'})).calls,['check','lookup','claim']));
test('ambiguous lookup stops',async()=>assert.equal((await simulate({duplicate:true})).result,'review'));
test('failed lookup stops',async()=>assert.equal((await simulate({lookup:false})).result,'unavailable'));
test('timeout after claim quarantines request',async()=>assert.equal((await simulate({fail:true})).calls.at(-1),'uncertain'));
for (const source of ['guide','ebook']){
 test(source+' consent request strips extra fields and binds the route',async t=>{
   process.env.RESOURCE_CONSENT_ENABLED='true';
   const version=source+'-marketing-v1';
   const r=await run(t,{...sample,consent_version:version,source:'quiz',tags:[27734972],notes:'omit'},true,true,source);
   assert.equal(r.code,202);
   assert.deepEqual(r.calls,[['https://mock.invalid/rest/v1/rpc/record_resource_request',
     {p_source:source,p_email:'demo@example.org',p_version:version,p_opt_in:true}]]);
 });
 test(source+' rejects a quiz version',async t=>{
   process.env.RESOURCE_CONSENT_ENABLED='true';
   assert.equal((await run(t,sample,true,true,source)).code,400);
 });
 test(source+' skips unchecked',async t=>{
   process.env.RESOURCE_CONSENT_ENABLED='true';
   assert.equal((await run(t,{...sample,marketing_consent:false},true,true,source)).calls.length,0);
 });
}

for (const scenario of ['delayed','missing','blocked','wrong id','already tagged','revoked','wrong email','bad tags','pending','wrong create']) {
  test('after confirmed creation: '+scenario,async()=>{
    let reads=0,creates=0,writes=0,claimed=false;
    const waits=[],email='demo@example.org';
    const reply=data=>({ok:true,status:200,json:async()=>data});
    const http=async(url,opts)=>{
      if(url.startsWith(env.SUPABASE_URL+'/')){
        const action=JSON.parse(opts.body).p_action;
        if(action==='claim'){claimed=true;return reply('claimed');}
        if(action==='check')return reply(!claimed?'ready':'busy');
        if(action==='recheck')return reply(scenario==='revoked'?'pending':'eligible');
        return reply(action==='suppress'?'blocked':action);
      }
      if(opts.method==='POST'){
        if(url.endsWith('/subscribers')){creates++;return reply({subscriber:{id:9,state:'active',email_address:scenario==='wrong create'?'other@example.org':email}});}
        writes++;return reply({});
      }
      if(url.includes('/subscribers?')) return reply({pagination:{has_next_page:false},subscribers:[]});
      if(url.endsWith('/subscribers/9/tags')) return reply({pagination:{has_next_page:scenario==='bad tags'},tags:scenario==='already tagged'?[{id:27822900}]:[]});
      assert.equal(url,'https://api.kit.com/v4/subscribers/9');
      if(++reads<=2||scenario==='missing')return {ok:false,status:404};
      return reply({subscriber:{email_address:scenario==='wrong email'?'other@example.org':email,
        id:scenario==='wrong id'?10:9,state:scenario==='blocked'?'cancelled':scenario==='pending'?'inactive':'active'}});
    };
    const result=await processRequest(email,'quiz',{env,http,confirmedNew:true,wait:async ms=>waits.push(ms)});
    assert.equal(creates,1);
    assert.equal(writes,scenario==='delayed'?1:0);
    assert.deepEqual(waits,scenario==='wrong create'?[]:scenario==='missing'?[300,800,1500,2500]:[300,800]);
    assert.equal(result,['already tagged','delayed'].includes(scenario)?'done':scenario==='blocked'?'blocked':'uncertain');
  });
}

for (const source of ['guide','ebook']) {
  test(source+' sanitizes URL fields before saving and keeps explicit campaign fields',async t=>{
    const vars=process.env;
    vars.RESOURCE_CONSENT_ENABLED='true';
    vars.EMAIL_CONFIRMATION_ENABLED='true';
    t.after(()=>{delete vars.EMAIL_CONFIRMATION_ENABLED;});
    const lead={first_name:'Demo',utm_campaign:'january_2027',
      landing_page:'https://www.1010andhealthy.com/ebook?email=private&foo='+'x'.repeat(3000),
      referrer:'https://example.org/article?token=private#section'};
    const r=await run(t,{...sample,consent_version:source+'-marketing-v1',lead},true,true,source);
    assert.equal(r.code,202);
    assert.deepEqual(r.calls[0][1].p_lead,{...lead,landing_page:'https://www.1010andhealthy.com/ebook',referrer:'https://example.org/article'});
  });
  test(source+' retains relative paths and drops credential URLs',async t=>{
    process.env.RESOURCE_CONSENT_ENABLED='true';
    process.env.EMAIL_CONFIRMATION_ENABLED='true';
    t.after(()=>{delete process.env.EMAIL_CONFIRMATION_ENABLED;});
    const lead={first_name:'Demo',landing_page:'/electrolytes#secret',referrer:'https://user:password@example.org/path'};
    const r=await run(t,{...sample,consent_version:source+'-marketing-v1',lead},true,true,source);
    assert.deepEqual(r.calls[0][1].p_lead,{first_name:'Demo',landing_page:'/electrolytes'});
  });
}
for(const recheck of ['pending','blocked','busy','done']){
  test('existing Kit subscriber cannot be tagged on final '+recheck,async()=>{
    const r=await simulate({recheck});
    assert.deepEqual(r.calls,['check','lookup','claim','recheck',...(recheck==='blocked'?[]:['uncertain'])]);
    assert.equal(r.result,recheck==='blocked'?'blocked':'uncertain');
  });
}
