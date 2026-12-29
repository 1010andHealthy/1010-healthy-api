import {pair} from './enroll.mjs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
for(const mode of ['ok','identity','unconfirmed','existing','invalid','failed','issuer','aal','missing','logout']){
 const id=randomUUID();
 let enrolled=0,exited=0,done=false;
 const factor={id:'test',status:'verified',factor_type:'totp'};
 const user={id:mode==='identity'?randomUUID():id,email_confirmed_at:mode!=='unconfirmed'};
 const auth={
 signInWithPassword:async()=>({data:{user}}),
 getUser:async()=>({data:{user:{...user,factors:(mode==='existing'||done&&mode!=='missing')?[factor]:[]}}}),
 mfa:{enroll:async()=>{enrolled++;return {data:{id:'test',totp:{secret:'A'.repeat(32)}}}},
 challengeAndVerify:async()=>{done=true;return mode==='failed'?{error:true}:{data:{access_token:'fake'}}}},
 getClaims:async()=>({data:{claims:{iss:mode==='issuer'?'other':'https://ozonimlfijsloubmmpzv.supabase.co/auth/v1',sub:id,aal:mode==='aal'?'aal1':'aal2',role:'authenticated',aud:'authenticated'}}}),
 signOut:async()=>{exited++;return {error:mode==='logout'}}};
 const result=pair(auth,id,'test@example.org','test',async()=>mode==='invalid'?'x':'123456');
 if(mode==='ok')await result;else await assert.rejects(result);
 assert.equal(exited,1);assert.equal(enrolled,['identity','unconfirmed','existing'].includes(mode)?0:1);
}
console.log('PASS 10 isolated pairing checks');
