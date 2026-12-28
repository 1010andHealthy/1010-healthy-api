import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import express from 'express';
const db=new PGlite();
const sql=name=>readFileSync(new URL(name,import.meta.url),'utf8');
await db.exec('create role anon;create role authenticated;create role service_role;');
await db.exec(sql('site-inquiries.sql'));
const record=async (id,form,data)=>(await db.query('select public.record_site_inquiry($1,$2,$3::jsonb) as r',[id,form,JSON.stringify(data)])).rows[0].r;
const data={email:'demo@example.org',first_name:'Demo',channel:'social'};
for(const role of ['anon','authenticated']){
 await db.exec('set role '+role);
 await assert.rejects(record(randomUUID(),'start',data),/permission denied/);
 await assert.rejects(db.query('select public.inquiry_backlog()'),/permission denied/);
 for(const t of ['site_inquiries','inquiry_receipts'])await assert.rejects(db.query('select * from private.'+t),/permission denied/);
 await db.exec('reset role');
}
await db.exec('set role service_role');
for(const key of ['goal','tags','notes','marketing_consent','phone','message'])
 await assert.rejects(record(randomUUID(),'start',{...data,[key]:'private'}),/invalid fields/);
await db.exec('reset role');
const real=global.fetch;
const warn=console.warn, failures=[];
console.warn=(...args)=>failures.push(args);
const env=process.env;
Object.assign(env,{CRM_INTAKE_ENABLED:'true',CRM_TEST_EMAILS:data.email,CRM_TEST_PHONES:'+13175550100',
 SUPABASE_URL:'https://db.invalid',SUPABASE_SERVICE_ROLE_KEY:'test',STRIPE_SECRET_KEY:'fake'});
let server,lose=false;
const listen=express.application.listen;
express.application.listen=function(){return server=listen.call(this,0,'127.0.0.1')};
global.fetch=async(url,opts)=>{
 assert.equal(url,'https://db.invalid/rest/v1/rpc/record_site_inquiry');
 const {p_request,p_form,p_data}=JSON.parse(opts.body);
 await db.exec('set role service_role');
 let result;
 try{result=await record(p_request,p_form,p_data);}finally{await db.exec('reset role');}
 if(lose){lose=false;throw Error('lost acknowledgement');}
 return Response.json(result);
};
try{
 await import('../server.js');
 if(!server.listening)await once(server,'listening');
 const endpoint='http://127.0.0.1:'+server.address().port+'/api/site-inquiry';
 const preview='https://brandon-mullen-health.sintra.site';
 const post=async(body,origin=preview)=>real(endpoint,{method:'POST',headers:{'Content-Type':'application/json',...(origin?{Origin:origin}:{})},body:JSON.stringify(body)});
 for(const Origin of [preview,'https://www.1010andhealthy.com']){
   const r=await real(endpoint,{method:'OPTIONS',headers:{Origin,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'content-type'}});
   assert.equal(r.headers.get('access-control-allow-methods'),'POST,OPTIONS');
   assert.equal(r.headers.get('access-control-allow-headers'),'Content-Type');
   assert.equal(r.status,204);assert.equal(r.headers.get('access-control-allow-origin'),Origin);
 }
 const blocked=await real(endpoint,{method:'OPTIONS',headers:{Origin:'https://blocked.invalid','Access-Control-Request-Method':'POST'}});
 assert.equal(blocked.status,403);
 assert.equal(blocked.headers.get('access-control-allow-origin'),null);
 assert.equal((await post({form:'private',message:'sensitive'})).status,400);
 const quiz={...data,form:'start',request_id:randomUUID()};
 assert.equal((await post(quiz,null)).status,403);
 assert.equal((await post({...quiz,goal:'private'})).status,400);
 assert.equal((await post({...quiz,notes:'x'.repeat(13000)})).status,413);
 lose=true;
 assert.equal((await post(quiz)).status,503);
 assert.equal((await post(quiz)).status,202);
 assert.equal((await post({...quiz,first_name:'Changed'})).status,409);
 assert.equal((await post({...quiz,request_id:randomUUID()})).status,202);
 assert.equal((await post({...quiz,form:'shop-quiz',request_id:randomUUID()})).status,202);
 const contact={...data,request_id:randomUUID(),form:'contact',topic:'product',message:'Can you help?'};
 const order={form:'order-text',request_id:randomUUID(),first_name:'Demo',phone:'3175550100',fulfillment:'shipping',
   items:[{priceId:'price_1UiEnWGaIkBjCnN2aBbbSanB',quantity:2}]};
 for(const req of [contact,order]){
   assert.equal((await post(req)).status,202);
   assert.equal((await post(req)).status,202);
   assert.equal((await post({...req,request_id:randomUUID()})).status,202);
 }
 assert.equal((await db.query('select count(*)::int n from private.site_inquiries')).rows[0].n,4);
 const queue=async()=>(await db.query(sql('inquiry-queue.sql'))).rows;
 await db.exec('set role service_role');
 assert.deepEqual((await db.query('select public.inquiry_backlog() r')).rows[0].r,{contacts:1,orders:1,overdue:0});
 await db.exec('reset role');
 const open=await queue();assert.equal(open.length,2);
 assert(!JSON.stringify(open).includes('@'));
 const move=async(from,to)=>(await db.query('select private.move_inquiry($1,$2,$3) as ok',[open[0].id,from,to])).rows[0].ok;
 assert(await move('new','working'));assert(!await move('new','working'));
 assert(await move('working','closed'));assert.equal((await queue()).length,1);
 for(let i=0;i<9;i++)assert.equal((await post({...contact,request_id:randomUUID(),message:'Synthetic '+i})).status,202);
 assert.equal((await post({...contact,request_id:randomUUID(),message:'One over'})).status,429);
 assert.deepEqual(failures.map(([line])=>JSON.parse(line).status),[403,400,403,400,413,503,409,429]);
 for(const args of failures){
   assert.equal(args.length,1);
   const event=JSON.parse(args[0]);
   assert.deepEqual(Object.keys(event),['event','method','funnel','status']);
   assert.equal(event.event,'inquiry_failure');
   assert(['POST','OPTIONS'].includes(event.method));
   assert(['unknown','start','contact'].includes(event.funnel));
 }
 console.log('PASS: redacted failure logs and restricted preflight');
 console.log('PASS: four forms, permissions, CORS, lost reply, deduplication, conflict, limits and operator queue');
}finally{
 console.warn=warn;express.application.listen=listen;global.fetch=real;server?.close();await db.close();
}
