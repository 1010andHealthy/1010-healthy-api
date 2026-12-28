const test=require('node:test');
const assert=require('node:assert/strict');
const {normalize,intake}=require('../crm-intake');
const base={request_id:'8fbb15c4-df89-4351-94cb-f2ae8af7445b',form:'start',email:' Demo@Example.org ',first_name:' Test '};
const env={CRM_INTAKE_ENABLED:'true',CRM_TEST_EMAILS:'demo@example.org',SUPABASE_URL:'https://db.invalid',SUPABASE_SERVICE_ROLE_KEY:'test'};
const order={...base,form:'order-text',phone:'317-555-0100',items:[{priceId:'price_1UiEnWGaIkBjCnN2aBbbSanB',quantity:2}],fulfillment:'shipping'};
async function run(body,settings=env,reply='received'){
 const calls=[];
 const http=async(url,opts)=>{
   calls.push([url,JSON.parse(opts.body)]);
   if(reply==='timeout')throw Error('timeout');
   return {ok:reply!=='failed',json:async()=>reply};
 };
 const res={set(){},status(code){this.code=code;return this},json(result){this.result=result}};
 await intake({body},res,{env:settings,http});
 return {code:res.code,result:res.result,calls};
}
for(const form of ['start','shop-quiz']){
 test(form+' records minimal fields only',async()=>{
   const r=await run({...base,form});
   assert.equal(r.code,202);
   assert.deepEqual(r.calls,[['https://db.invalid/rest/v1/rpc/record_site_inquiry',{p_request:base.request_id,p_form:form,p_data:{first_name:'Test',email:'demo@example.org',channel:'other'}}]]);
   assert.deepEqual(r.result,{status:'received'});
 });
 for(const key of ['tags','notes','challenge','location','goal','lifestyle','support_type','phone','message','marketing_consent','referrer','landing_page']){
   test(form+' refuses '+key,async()=>{
     const r=await run({...base,form,[key]:'private'});
     assert.equal(r.code,400);assert.equal(r.calls.length,0);
   });
 }
}
test('off and out-of-scope submissions make zero calls',async()=>{
 for(const settings of [{},{...env,CRM_TEST_EMAILS:''},{...env,CRM_TEST_EMAILS:'*@example.org'}]){
   const r=await run(base,settings);assert([403,404].includes(r.code));assert(!r.calls.length);
 }
 assert.equal((await run(order)).code,403);
});
test('contact request requires a topic and a bounded message',()=>{
 const contact={...base,form:'contact',topic:'general',message:'Please call me.'};
 assert.equal(normalize(contact).p_data.message,contact.message);
 for(const message of ['',null,'x'.repeat(2001)])assert.throws(()=>normalize({...contact,message}));
});
test('order inquiries use catalog IDs and quantities only',()=>{
 assert.equal(normalize(order).p_data.phone,'+13175550100');
 for(const change of [{quantity:0},{priceId:'price_fake'},{amount:10},{notes:'secret'}]){
  assert.throws(()=>normalize({...order,items:[{...order.items[0],...change}]}));
 }
 for(const key of ['address','promo_code','total','card','notes'])assert.throws(()=>normalize({...order,[key]:'private'}));
});
for(const [reply,code] of [['conflict',409],['limited',429],['timeout',503],['failed',503],['unexpected',503]]){
 test('no fallback or false success for '+reply,async()=>{
   const r=await run(base,env,reply);assert.equal(r.code,code);assert.equal(r.calls.length,1);
   assert(!JSON.stringify(r.result).includes('@'));
 });
}

const digest=require('../inquiry-digest');
const config={...env,CRM_DIGEST_ENABLED:'true',RESEND_API_KEY:'fake',CRM_DIGEST_FROM:'test@example.org',CRM_DIGEST_TO:'demo@example.org'};
test('operator summary defaults off and only goes to a listed test address',async()=>{
 const http=()=>assert.fail();
 assert.equal(await digest({env,http}),'disabled');
 await assert.rejects(digest({env:{...config,CRM_DIGEST_TO:'other@example.org'},http}),/configuration/);
});
test('empty inbox and invalid counts never send',async()=>{
 let reads=0;
 const http=async()=>({ok:true,json:()=>({contacts:0,orders:0,overdue:reads++})});
 assert.equal(await digest({env:config,http}),'empty');
 await assert.rejects(digest({env:config,http}),/unexpected counts/);
 assert.equal(reads,2);
});
test('digest sends counts only and uses the Indiana calendar date',async()=>{
 const http=async(url,opts)=>{
   if(url.endsWith('/inquiry_backlog'))return {ok:true,json:()=>({contacts:3,orders:1,overdue:2,email:'unrelated@example.org'})};
   assert.equal(url,'https://api.resend.com/emails');
   assert.equal(opts.headers['Idempotency-Key'],'crm-inbox-2026-12-28');
   assert(!opts.body.includes('unrelated'));
   assert.deepEqual(JSON.parse(opts.body).to,['demo@example.org']);
   return {ok:true,json:()=>({id:'mock'})};
 };
 assert.equal(await digest({env:config,http,now:new Date('2026-12-29T02:00:00Z')}),'accepted');
});
