import {test} from 'node:test';
import assert from 'node:assert/strict';
import {SignJWT,generateKeyPair} from 'jose';
import {protect,issuer} from './access.mjs';
const {publicKey,privateKey}=await generateKeyPair('RS256');
const now=Math.floor(Date.now()/1000);
const host='dashboard.1010andhealthy.com',aud='a'.repeat(64),email='demo@example.org';
const sign=(override={},key=privateKey)=>new SignJWT({iss:issuer,aud:[aud],sub:'demo',type:'app',email,iat:now,exp:now+300,...override}).setProtectedHeader({alg:'RS256'}).sign(key);
const good=await sign();
async function run(token,hostname=host,key=publicKey){
 let status;
 await protect(()=>{status=200},aud,email,key)({headers:{host:hostname,'cf-access-jwt-assertion':token}},
 {setHeader(k,v){assert.equal(v,'no-store')},writeHead(s){status=s},end(){}});
 return status;
}
test('owner passes',async()=>assert.equal(await run(good),200));
test('wrong host',async()=>assert.equal(await run(good,'www.1010andhealthy.com'),403));
test('missing assertion',async()=>assert.equal(await run(),403));
test('untrusted signer',async()=>assert.equal(await run(good,host,(await generateKeyPair('RS256')).publicKey),403));
test('key lookup unavailable',async()=>assert.equal(await run(good,host,async()=>{throw Error()}),403));
for(const change of [{aud:'other'},{iss:'other'},{exp:now-60},{iat:now-22000},{email:'other@example.org'},{type:'org'},{nbf:now+60},{sub:''}])
 test('reject '+Object.keys(change)[0],async()=>assert.equal(await run(await sign(change)),403));