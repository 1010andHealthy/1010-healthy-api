import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {stage,sample} from './help-stage.mjs';
import {createInquiry} from './inquiry-client.mjs';
import digest from '../inquiry-digest.js';
const origin='https://separate.example.org';
const env={RAILWAY_PROJECT_ID:'f2a9e287-7f8b-4b3a-b3fe-8837469589a6',RAILWAY_ENVIRONMENT_NAME:'staging',HELP_TEST_ORIGIN:origin};
const published=['https://1010andhealthy.com','https://www.1010andhealthy.com','https://brandon-mullen-health.sintra.site'];
for(const value of [...published,'*',origin+'/path','http://example.org'])
  await assert.rejects(stage({...env,HELP_TEST_ORIGIN:value}));
for(const change of [{RAILWAY_ENVIRONMENT_NAME:'production'},{RAILWAY_PROJECT_ID:'wrong'},{STRIPE_SECRET_KEY:'fake'},{SUPABASE_URL:'fake'}])
  await assert.rejects(stage({...env,...change}));
const {app,db}=await stage(env);
const server=app.listen(0,'127.0.0.1');
await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
const path='/api/site-inquiry';
const request=(where,options={})=>fetch(base+where,options);
const post=body=>request(path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
const queue=async()=> (await db.query(readFileSync(new URL('inquiry-queue.sql',import.meta.url),'utf8'))).rows;
try{
  assert.equal((await (await request('/health')).json()).mode,'synthetic-only');
  for(const host of [...published,origin]){
    const pre=await request(path,{method:'OPTIONS',headers:{Origin:host,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'content-type'}});
    assert.equal(pre.status,host===origin?204:403);
    assert.equal(pre.headers.get('access-control-allow-origin'),host===origin?origin:null);
  }
  for(const route of ['create-checkout-session','quiz-consent','checkout-session/123','inbox','stripe/webhook'])
    for(const method of ['GET','POST'])assert.equal((await request('/api/'+route,{method})).status,404);
  for(const extra of [{goal:'x'},{message:'other'},{email:'other@example.org'},{marketing_consent:true},{form:'shop-quiz'}])
    assert.equal((await post({...sample,request_id:crypto.randomUUID(),...extra})).status,403);
  assert.equal((await queue()).length,0);
  let drop=true;
  const client=createInquiry('contact',async(route,opts)=>{
    const r=await request(route,{...opts,headers:{...opts.headers,Origin:origin}});
    assert.equal(r.status,202);
    if(drop){drop=false;throw Error('lost acknowledgement');}
    return r;
  });
  assert.equal(await client.submit(sample),'unconfirmed');
  assert.equal(await client.submit(sample),'received');
  assert.equal(await client.submit(sample),'already-received');
  const rows=await queue();
  assert.equal(rows.length,1);assert.equal(rows[0].topic,'product');
  assert.equal(rows[0].state,'new');
  const move=async(from,to)=>(await db.query('select private.move_inquiry($1,$2,$3) ok',[rows[0].id,from,to])).rows[0].ok;
  assert(await move('new','working'));assert(!await move('new','working'));
  await db.exec("update private.site_inquiries set created_at=now()-interval '25 hours'");
  let deliveries=0;
  const report=()=>digest({env:{CRM_DIGEST_ENABLED:'true',SUPABASE_SERVICE_ROLE_KEY:'fake',SUPABASE_URL:'https://db.invalid',RESEND_API_KEY:'fake',CRM_DIGEST_FROM:'from@example.org',CRM_TEST_EMAILS:'owner@example.org',CRM_DIGEST_TO:'owner@example.org'},
    http:async(url,opts)=>{
      if(url==='https://db.invalid/rest/v1/rpc/inquiry_backlog')return Response.json((await db.query('select public.inquiry_backlog() counts')).rows[0].counts);
      assert.equal(url,'https://api.resend.com/emails');
      assert(!opts.body.includes(sample.email)&&!opts.body.includes(sample.message));
      assert.match(opts.body,/Open contact messages — 1/);
      assert.match(opts.body,/Open longer than 24 hours — 1/);
      deliveries++;return Response.json({id:'simulated'});
    }});
  assert.equal(await report(),'accepted');
  assert(await move('working','closed'));assert.equal((await queue()).length,0);
  assert.equal(await report(),'empty');assert.equal(deliveries,1);
  console.log('PASS synthetic help, origin isolation, no checkout, retry, queue, single claim, mock overdue digest, closure');
}finally{server.close();await db.close();}
