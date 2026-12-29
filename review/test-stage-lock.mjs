// Standalone check for the unset website origin. No customer site or real service needed.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {stage,sample} from './help-stage.mjs';

const {app,db}=await stage({RAILWAY_PROJECT_ID:'f2a9e287-7f8b-4b3a-b3fe-8837469589a6',RAILWAY_ENVIRONMENT_NAME:'staging'});
const server=app.listen(0,'127.0.0.1');
await once(server,'listening');
try{
 const base='http://127.0.0.1:'+server.address().port;
 const health=await fetch(base+'/health');
 assert.deepEqual(await health.json(),{mode:'synthetic-only',ready:false});
 assert.equal(health.headers.get('cache-control'),'no-store');
 const body=JSON.stringify({...sample,request_id:randomUUID()});
 for(const Origin of [undefined,'null','https://www.1010andhealthy.com','https://1010andhealthy.com','https://brandon-mullen-health.sintra.site','https://separate.example.org']){
   for(const method of ['OPTIONS','POST']){
     const headers=Origin?{Origin}:{};
     const config=method==='POST'?{method,headers:{...headers,'Content-Type':'application/json'},body}:
      {method,headers:{...headers,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'content-type'}};
     const response=await fetch(base+'/api/site-inquiry',config);
     assert.equal(response.status,403);
     assert.equal(response.headers.get('access-control-allow-origin'),null);
   }
 }
 for(const table of ['site_inquiries','inquiry_receipts']){
   assert.equal((await db.query('select count(*)::int n from private.'+table)).rows[0].n,0);
 }
 console.log('PASS staging locked with no site configured. 12 requests refused, no data written.');
}finally{server.close();await db.close();}
