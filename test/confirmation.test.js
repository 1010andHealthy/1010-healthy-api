const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const flow=require('../email-confirmation');
const env={EMAIL_CONFIRMATION_ENABLED:'true',CONSENT_TAGGING_ENABLED:'true',
  SUPABASE_URL:'https://mock.invalid',SUPABASE_SERVICE_ROLE_KEY:'role',KIT_V4_API_KEY:'key'};
function response(){
 return {set(h){this.headers=h},sendStatus(n){return n},type(){return this},send(body){this.body=body}};
}
test('confirmation routes and dispatcher default off',async()=>{
 assert.equal(flow.page({},response(),{env:{}}),404);
 assert.equal(await flow.confirm({},response(),{env:{}}),404);
 assert.equal(await flow.dispatch({env:{}}),'disabled');
});
test('invalid link cannot query any provider',async()=>{
 let calls=0;
 assert.equal(await flow.confirm({body:{token:'bad'}},response(),{env,http:()=>calls++}),410);
 assert.equal(calls,0);
});
for(const [status,copy] of [[200,'confirmed'],[202,'pending'],[410,'expired'],[503,'could not verify']]){
 test('opening link is read-only and click handles '+status,async()=>{
   const res=response(),token='f'.repeat(64),button={disabled:true},msg={},calls=[];
   flow.page({},res,{env});
   assert.equal(res.headers['Referrer-Policy'],'no-referrer');
   assert.equal(res.headers['Cache-Control'],'no-store');
   assert(!res.body.includes(token));
   let cleaned=false;
   vm.runInNewContext(res.body.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)[1],{
     location:{hash:'#'+token,pathname:'/api/confirm-email'},
     history:{replaceState(a,b,url){cleaned=url==='/api/confirm-email'}},
     document:{querySelector:()=>button,getElementById:()=>msg},
     fetch:async(url,opts)=>{calls.push([url,opts.method,JSON.parse(opts.body)]);return {status}}
   });
   assert(cleaned);assert.equal(button.disabled,false);assert.equal(calls.length,0);
   await button.onclick();
   assert.deepEqual(calls,[['/api/confirm-email','POST',{token}]]);
   assert(button.disabled);assert(msg.textContent.includes(copy));
 });
}
test('dispatcher fails closed on an untrusted origin format',async()=>{
 let calls=0;
 await assert.rejects(flow.dispatch({env:{...env,RESEND_API_KEY:'test',CONFIRMATION_FROM:'test@example.org',
   CONFIRMATION_ORIGIN:'http://example.org'},http:()=>calls++}));
 assert.equal(calls,0);
});
test('staging inbox list defaults to deny, exact addresses only',()=>{
 const allowed=require('../consent-recipient');
 assert(!allowed('test@example.org',{}));
 const settings={CONSENT_TEST_INBOXES:' Test@example.org,other@example.org '};
 assert(allowed('test@example.org',settings));
 assert(!allowed('test+new@example.org',settings));
 assert(!allowed('test@example.org',{CONSENT_TEST_INBOXES:'*@example.org'}));
});
test('out-of-scope queued email never reaches Kit or Resend',async()=>{
 const calls=[];
 const http=async url=>{calls.push(url);return {ok:true,json:async()=>({email:'outside@example.org',source:'quiz'})}};
 assert.equal(await flow.dispatch({env:{...env,RESEND_API_KEY:'test',CONFIRMATION_FROM:'test@example.org',
   CONFIRMATION_ORIGIN:'https://example.org',CONSENT_TEST_INBOXES:'test@example.org'},http}),'held');
 assert.deepEqual(calls,['https://mock.invalid/rest/v1/rpc/email_confirmation']);
});

const settings={...env,CONFIRMATION_SENDER_ENABLED:'true',CONSENT_TEST_INBOXES:'a@example.org',
 RESEND_API_KEY:'fake',CONFIRMATION_FROM:'test@example.org',CONFIRMATION_ORIGIN:'https://test.invalid'};
test('sender disabled by default and refuses incomplete configuration before reserve',async()=>{
 let calls=0;
 const send=async()=>{calls++;return 'empty'};
 assert.equal((await flow.runBatch({env,send})).status,'disabled');
 for(const k of Object.keys(settings).filter(k=>k!=='CONFIRMATION_SENDER_ENABLED')){
   await assert.rejects(flow.runBatch({env:{...settings,[k]:''},send}));
 }
 assert.equal(calls,0);
});
test('sender processes held and accepted results then exits at empty',async()=>{
 const states=['held','accepted','empty'];
 assert.deepEqual(await flow.runBatch({env:settings,send:async()=>states.shift()}),{status:'empty',accepted:1,held:1});
});
test('sender has bounded batches and never retries uncertain sends',async()=>{
 let calls=0;
 assert.equal((await flow.runBatch({env:settings,send:async()=>{calls++;return 'accepted'}})).status,'batch_limit');
 assert.equal(calls,10);
 await assert.rejects(flow.runBatch({env:settings,send:async()=>{calls++;throw Error()}}));
 assert.equal(calls,11);
});
test('withdrawal during Kit lookup holds the email before delivery',async()=>{
 const actions=[];
 const http=async(url,opts)=>{
   if(url.startsWith('https://api.kit.com/'))return {ok:true,json:()=>({subscribers:[],pagination:{has_next_page:false}})};
   assert.ok(url.endsWith('/email_confirmation'));
   const {p_action}=JSON.parse(opts.body);actions.push(p_action);
   return {ok:true,json:()=>p_action==='reserve'?{email:'a@example.org',source:'quiz'}:{}};
 };
 assert.equal(await flow.dispatch({env:settings,http}),'held');
 assert.deepEqual(actions,['reserve','inspect']);
});
