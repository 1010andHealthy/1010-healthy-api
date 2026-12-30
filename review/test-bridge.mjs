import {makeBridge,fixtures} from './inquiry-bridge.mjs';
import {createInquiry} from './inquiry-client.mjs';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {createInterface} from 'node:readline';
const relay=process.argv.includes('--relay');
const input=relay?createInterface({input:process.stdin})[Symbol.asyncIterator]():null;
const receipts=new Map();
let count=0,down=false;
const app=makeBridge(async args=>{
 count++;
 assert.equal(args.p_form,"contact");
 assert.equal(args.p_data.topic,args.p_data.message.startsWith("Starting Point")?"start-help":args.p_data.message.startsWith("Shop quiz")?"shop-quiz-help":"general");
 if(down)throw Error();
 if(relay){
  console.log('RECORD '+JSON.stringify(args));
  return (await input.next()).value;
 }
 const data=JSON.stringify(args.p_data);
 if(receipts.has(args.p_request)&&receipts.get(args.p_request)!==data)return 'conflict';
 receipts.set(args.p_request,data);
 return 'received';
});
const server=app.listen(0,'127.0.0.1');
await once(server,'listening');
const url='http://127.0.0.1:'+server.address().port+'/api/site-inquiry';
const origin='https://preview.example.org';
const headers={Origin:origin,'Content-Type':'application/json'};
const post=(body,h=headers)=>fetch(url,{headers:h,method:'POST',body:JSON.stringify(body)});
try{
 const pre=await fetch(url,{method:'OPTIONS',headers:{Origin:origin,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'content-type'}});
 assert.equal(pre.status,204);
 assert.equal(pre.headers.get('access-control-allow-origin'),origin);
 const sample={...fixtures[0],request_id:crypto.randomUUID()};
 for(const o of ['https://www.1010andhealthy.com','https://brandon-mullen-health.sintra.site','https://dashboard.1010andhealthy.com','null'])
  assert.equal((await post(sample,{...headers,Origin:o})).status,403);
 for(const add of [{email:'other@example.org'},{tags:['marketing']},{goal:'test'},{marketing_consent:true},{form:'order-text'},{notes:'extra'}])
  assert.equal((await post({...sample,...add})).status,403);
 assert.equal((await post({...sample,request_id:'bad'})).status,400);
 assert.equal((await post(sample,{Origin:origin,'Content-Type':'text/plain'})).status,415);
 assert.equal((await post({...sample,message:'x'.repeat(5000)})).status,413);
 assert.equal(count,0);
 down=true;
 assert.equal((await post(sample)).status,503);
 down=false;
 let first,drop=true,sends=0;
 for(const f of fixtures){
  const client=createInquiry(f.form,async(path,opts)=>{
   assert.equal(path,'/api/site-inquiry');
   sends++;
   const body=JSON.parse(opts.body);
   first??=body;
   const response=await fetch(url,{...opts,headers:{...opts.headers,Origin:origin}});
   assert.equal(response.status,202);
   if(drop){drop=false;await response.text();throw Error('lost reply')}
   return response;
  },30000);
  const start=sends;
  const results=await Promise.all([client.submit(f),client.submit(f)]);
  assert.equal(sends,start+1);
  if(f.form==='contact'){
   assert.equal(results[0],'unconfirmed');
   assert.equal(await client.submit(f),'received');
  }else assert.equal(results[0],'received');
  console.log('PASS '+f.form);
 }
 assert.equal((await post({...fixtures[1],request_id:first.request_id})).status,409);
 assert.equal((await post({...first,request_id:crypto.randomUUID()})).status,202);
 console.log('PASS conflict, duplicate, lost reply, double click, fail closed, preflight and exclusions');
}finally{server.close();process.stdin.unref?.()}
