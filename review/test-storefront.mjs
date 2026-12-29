// Exercise the actual server locally with every outbound write intercepted.
import express from 'express';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
Object.assign(process.env,{NODE_ENV:'production',STRIPE_SECRET_KEY:'fake',
 CRM_INTAKE_ENABLED:'true',CRM_TEST_EMAILS:'demo@example.org',
 SUPABASE_URL:'https://db.invalid',SUPABASE_SERVICE_ROLE_KEY:'fake',
 QUIZ_CONSENT_ENABLED:'true',RESOURCE_CONSENT_ENABLED:'true',
 EMAIL_CONFIRMATION_ENABLED:'false',CONSENT_TEST_INBOXES:'demo@example.org'});
const real=global.fetch, listen=express.application.listen;
const routes=[];
global.fetch=async (url,options)=>{
  assert.equal(new URL(url).origin,'https://db.invalid');
  routes.push(new URL(url).pathname.split('/').pop());
  return Response.json('received');
};
let server;
express.application.listen=function(){return server=listen.call(this,0,'127.0.0.1')};
try{
  await import('../server.js');
  if(!server.listening)await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port+'/api/';
  const shop='https://www.1010andhealthy.com';
  const denied=['https://1010andhealthy.com','https://brandon-mullen-health.sintra.site',
    'http://localhost:3000','https://stage.invalid',null];
  let checks=0;
  for(const source of ['quiz','guide','ebook','site']){
    const endpoint=base+(source==='site'?'site-inquiry':source+'-consent');
    const email='demo@example.org';
    const payload=source==='site'?{email,form:'contact',first_name:'Demo',topic:'product',message:'Help please',request_id:randomUUID()}:
      {email,marketing_consent:true,consent_version:source+'-marketing-v1'};
    for(const Origin of [...denied,shop]){
      const headers=Origin?{Origin}:{};
      const before=routes.length;
      const pre=await real(endpoint,{method:'OPTIONS',headers:{...headers,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'content-type'}});
      assert.equal(pre.status,Origin===shop?204:403);
      assert.equal(pre.headers.get('access-control-allow-origin'),Origin===shop?shop:null);
      const result=await real(endpoint,{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(payload)});
      assert.equal(result.status,Origin===shop?202:403,source+' '+Origin);
      assert.equal(result.headers.get('access-control-allow-origin'),Origin===shop?shop:null);
      assert.equal(routes.length-before,Origin===shop?1:0);
      checks+=2;
    }
  }
  assert.deepEqual(routes,['record_quiz_consent_request','record_resource_request','record_resource_request','record_site_inquiry']);
  console.log('PASS',checks,'preflight and POST cases, independent consent, no blocked writes');
}finally{global.fetch=real;express.application.listen=listen;server?.close();}
