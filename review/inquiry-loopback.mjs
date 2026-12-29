import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import {once} from 'node:events';
import express from 'express';
import assert from 'node:assert/strict';
const db=new PGlite();
await db.exec('create role anon;create role authenticated;create role service_role;');
await db.exec(readFileSync(new URL('site-inquiries.sql',import.meta.url),'utf8'));
Object.assign(process.env,{NODE_ENV:'test',CRM_INTAKE_ENABLED:'true',CRM_TEST_EMAILS:'demo@example.org',
 CRM_TEST_PHONES:'+13175550100',SUPABASE_URL:'https://db.invalid',
 SUPABASE_SERVICE_ROLE_KEY:'fake',STRIPE_SECRET_KEY:'fake',RESEND_API_KEY:''});
let api, lose=true;
const listen=express.application.listen;
express.application.listen=function(){return api=listen.call(this,0,'127.0.0.1')};
global.fetch=async(url,opts)=>{
 assert.equal(url,'https://db.invalid/rest/v1/rpc/record_site_inquiry');
 const {p_request,p_form,p_data}=JSON.parse(opts.body);
 const result=(await db.query('select public.record_site_inquiry($1,$2,$3::jsonb) as r',
  [p_request,p_form,JSON.stringify(p_data)])).rows[0].r;
 if(lose){lose=false;throw Error('simulate lost reply');}
 return Response.json(result);
};
await import('../server.js');
if(!api.listening)await once(api,'listening');
express.application.listen=listen;
const web=express();
web.get('/',(_,res)=>res.send('<title>Local inquiry test</title>'));
web.get('/client.mjs',(_,res)=>res.type('application/javascript').send(readFileSync(new URL('inquiry-client.mjs',import.meta.url))));
const server=web.listen(3000,'127.0.0.1');
await once(server,'listening');
console.log('READY '+api.address().port);
process.stdin.once('data',async()=>{
 const rows=(await db.query('select count(*)::int n from private.site_inquiries')).rows[0].n;
 assert.equal(rows,4);
 console.log('PASS four distinct inquiries');
 server.close();api.close();await db.close();process.exit(0);
});
