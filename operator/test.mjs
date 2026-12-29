import {fixture} from './fixture.mjs';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:http';
const server=createServer();
server.listen(0,'127.0.0.1');await once(server,'listening');
const origin='http://127.0.0.1:'+server.address().port;
const f=await fixture(origin);
server.on('request',f.app);
const login={email:'demo@example.org',password:'example-only',code:'123456'};
const queue={closed:false};
let cookie='';
async function post(route,body,status=200,from=origin){
 const r=await fetch(origin+'/operator/'+route,{method:'POST',headers:{Origin:from,Cookie:cookie,'Content-Type':'application/json','X-Operator':'1'},body:JSON.stringify(body)});
 assert.equal(r.status,status,route+' got '+r.status+' wanted '+status);
 assert.equal(r.headers.get('cache-control'),'no-store');
 assert.equal(r.headers.get('access-control-allow-origin'),null);
 if(route==='login'&&status===204){
   const set=r.headers.get('set-cookie').split(', __Host-operator=').at(-1);
   for(const v of ['Secure','SameSite=Strict','HttpOnly'])assert(set.includes(v));
   cookie='__Host-operator='+set.split(';')[0].replace('__Host-operator=','');
 }
 if(status===200)return r.json();
}
try{
 await post('queue',queue,401);
 await post('login',login,403,'https://www.1010andhealthy.com');
 await post('login',{...login,role:'admin'},400);
 assert.equal(f.calls(),0);
 await post('login',{...login,password:'wrong'},401);
 await post('login',{...login,code:'123457'},401);
 f.session.aal='aal1';await post('login',login,401);f.session.aal='aal2';
 const sid=f.session.session_id;
 f.session.session_id=f.session.sub;await post('login',login,401);f.session.session_id=sid;
 await post('login',login,204);
 const rows=await post('queue',queue);
 assert.equal(rows.length,1);assert(!JSON.stringify(rows).includes('customer@'));
 const id=rows[0].request_id;
 await post('act',{id,event:'view'},409);
 await post('act',{id,event:'claim',sub:f.session.sub},400);
 await post('act',{id,event:'claim'});
 assert.equal((await post('act',{id,event:'view'})).email,'customer@example.org');
 await post('act',{id,event:'close'});
 assert.deepEqual((await post('history',{id})).map(r=>r.action),['claim','view','close']);
 assert.equal((await post('queue',queue)).length,0);
 await post('logout',{},204);await post('queue',queue,401);
 await post('login',login,204);f.advance(601000);await post('queue',queue,401);
 await post('login',login,204);
 const admin=async sql=>f.db.exec('reset role;'+sql+';set role operator_app');
 await admin('update private.inquiry_operators set enabled=false');
 await post('history',{id},401);
 await admin('update private.inquiry_operators set enabled=true');
 await post('login',login,204);
 await admin('delete from auth.sessions');
 await post('queue',queue,401);
 await assert.rejects(f.db.query('select * from private.site_inquiries'),e=>e.code==='42501');
 console.log('PASS simulated MFA, session binding, restricted role, HTTP workflow, sign-out, idle expiry and revocation');
}finally{server.close();f.app.locals.stop();await f.db.close()}
