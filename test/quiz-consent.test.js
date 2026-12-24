const {test} = require('node:test');
const assert = require('node:assert/strict');
const handler = require('../quiz-consent');
const sample = {email:' Demo@Example.org ',marketing_consent:true,consent_version:'quiz-marketing-v1'};
async function run(t,body,enabled=true,ok=true) {
  process.env.QUIZ_CONSENT_ENABLED=String(enabled);
  process.env.SUPABASE_URL='https://mock.invalid';
  process.env.SUPABASE_SERVICE_ROLE_KEY='mock';
  const calls=[];
  t.mock.method(global,'fetch',async(url,opts)=>{calls.push([url,JSON.parse(opts.body)]);return {ok};});
  const res={set(){},status(n){this.code=n;return this;},sendStatus(n){this.code=n;},json(v){this.value=v;}};
  await handler({body},res);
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
