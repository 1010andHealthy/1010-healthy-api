const {test}=require('node:test');
const assert=require('node:assert/strict');
const sync=require('../kit-suppressions');
const env={KIT_SUPPRESSION_SYNC_ENABLED:'true',SUPABASE_SERVICE_ROLE_KEY:'db',SUPABASE_URL:'https://db.invalid',KIT_V4_API_KEY:'kit'};
function setup(mode){
 const writes=[],reads=[];
 const ok=data=>({ok:true,json:async()=>data});
 async function http(url,opts){
   assert.equal(opts.redirect,'error');
   if(url.startsWith(env.SUPABASE_URL+'/')){
     assert.equal(opts.headers.apikey,'db');assert.equal(opts.headers['X-Kit-Api-Key'],undefined);
     const body=JSON.parse(opts.body);writes.push(body);
     if(body.p_action==='begin')return ok(mode==='busy'?'busy':'test-run');
     assert.equal(body.p_run,'test-run');
     if(body.p_action==='block')return ok(mode==='db-error'?null:'blocked');
     assert.equal(body.p_action,'finish');return ok('complete');
   }
   const u=new URL(url);
   assert.equal(u.origin+u.pathname,'https://api.kit.com/v4/subscribers');
   assert.equal(opts.method,'GET');assert.equal(opts.headers['X-Kit-Api-Key'],'kit');
   assert.equal(opts.headers.Authorization,undefined);
   const state=u.searchParams.get('status'),after=u.searchParams.get('after');
   reads.push([state,after]);
   if(state==='bounced'&&mode==='rate-limit')return {ok:false,status:429};
   if(mode==='no-pagination')return ok({subscribers:[]});
   const more=state==='cancelled'&&(!after||mode==='loop');
   return ok({subscribers:mode==='empty'?[]:[{state:mode==='wrong'?'active':state,
     email_address:mode==='bad'?'bad':' Demo@Example.org ',first_name:'private'}],
     pagination:{has_next_page:mode==='empty'?false:more,end_cursor:mode==='cursor'?null:'cursor'}});
 }
 return {writes,reads,run:()=>sync({env,http})};
}
test('sync requires explicit enablement and credentials before any access',async()=>{
 let calls=0;const http=()=>calls++;
 assert.equal((await sync({env:{},http})).status,'disabled');
 await assert.rejects(sync({env:{...env,KIT_V4_API_KEY:''},http}));
 assert.equal(calls,0);
});
test('only reads negative Kit states, follows cursors and logs counts only',async()=>{
 const f=setup();const result=await f.run();
 assert.deepEqual(f.reads,[['cancelled',null],['cancelled','cursor'],['bounced',null],['complained',null]]);
 assert.deepEqual(result,{status:'complete',scanned:{cancelled:2,bounced:1,complained:1}});
 for(const b of f.writes.slice(1,-1))assert.deepEqual(b,{p_run:'test-run',p_action:'block',p_emails:['demo@example.org']});
 assert.equal(f.writes.at(-1).p_action,'finish');
});
test('empty scan never clears historical exclusions',async()=>{
 const f=setup('empty');await f.run();assert.deepEqual(f.writes.map(w=>w.p_action),['begin','finish']);
});
for(const mode of ['busy','rate-limit','db-error','no-pagination','loop','wrong','bad','cursor']){
 test('incomplete sync cannot mark fresh: '+mode,async()=>{
   const f=setup(mode);await assert.rejects(f.run());assert(!f.writes.some(w=>w.p_action==='finish'));
 });
}
