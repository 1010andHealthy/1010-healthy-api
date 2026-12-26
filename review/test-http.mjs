// Disposable test only. Requires installed backend dependencies. No external HTTP.
import express from 'express';
import assert from 'node:assert/strict';
import {once} from 'node:events';
export async function start(apiFetch){
  process.env.STRIPE_SECRET_KEY='test-only';
  const original=express.application.listen;
  let server;
  express.application.listen=function(){return server=original.call(this,0,'127.0.0.1')};
  try {await import('../server.js');} finally {express.application.listen=original}
  if(!server.listening) await once(server,'listening');
  const origin=process.env.CONFIRMATION_ORIGIN;
  const base='http://127.0.0.1:'+server.address().port+'/api/';
  const post=async(path,body,from=origin)=>apiFetch(base+path,{
    method:'POST',redirect:'error',headers:{Origin:from,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const preview='https://brandon-mullen-health.sintra.site';
  for(const from of [preview,'https://www.1010andhealthy.com']){
    for(const source of ['quiz','guide','ebook']){
      const preflight=await apiFetch(base+source+'-consent',{method:'OPTIONS',headers:{
        Origin:from,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'content-type'}});
      assert.equal(preflight.status,204);
      assert.equal(preflight.headers.get('access-control-allow-origin'),from);
      assert.match(preflight.headers.get('access-control-allow-methods'),/\bPOST\b/);
      assert.match(preflight.headers.get('access-control-allow-headers'),/\bcontent-type\b/i);
    }
  }
  assert.equal((await post('quiz-consent',{email:'outside@example.org',marketing_consent:true,consent_version:'quiz-marketing-v1'},preview)).status,403);
  const page=await apiFetch(base+'confirm-email');
  assert.equal(page.status,200);
  assert.match(await page.text(),/Confirm your email/);
  assert.equal((await post('confirm-email',{},preview)).status,403);
  assert.equal((await post('confirm-email',{})).status,410);
  assert.equal((await post('guide-consent',{email:'a@example.org',marketing_consent:true,consent_version:'guide-marketing-v1'},preview)).status,400);
  return {
    queue:async(source,body)=>(await post(source+'-consent',body,preview)).status,
    click:async token=>(await post('confirm-email',{token})).status,
    close:()=>server.close()
  };
}
