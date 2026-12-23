'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {TAGS,processCandidate,run,configuration}=require('../kit-enrollment');
const row={email:'confirmed@example.org',journey:'guide'};
function mock({state='active',tags=[],eligible=true,missing=false,changed=false}={}) {
  const writes=[];
  const s={id:1,email_address:row.email,state,tags:tags.map(id=>({id}))};
  let reads=0;
  return {writes,lookup:async()=>missing?null:s,current:async()=>({...s,state:changed&&++reads===2?'cancelled':state}),candidates:async()=>eligible?[row]:[],tag:async(id,tag)=>writes.push([id,tag])};
}
test('dry run never tags',async()=>{const c=mock();assert.equal(await processCandidate(row,c),'would_enroll');assert.deepEqual(c.writes,[]);});
test('active confirmed contact: consent tag precedes trigger tag',async()=>{const c=mock();assert.equal(await processCandidate(row,c,true),'trigger_tag_added');assert.deepEqual(c.writes,[[1,TAGS.consent],[1,TAGS.guide]]);});
for(const state of ['cancelled','bounced','complained','inactive'])test('blocks '+state,async()=>{const c=mock({state});assert.equal(await processCandidate(row,c,true),'not_active_or_missing');assert.deepEqual(c.writes,[]);});
test('never creates missing subscriber',async()=>{const c=mock({missing:true});assert.equal(await processCandidate(row,c,true),'not_active_or_missing');assert.deepEqual(c.writes,[]);});
test('prior trigger tag prevents replay',async()=>{const c=mock({tags:[TAGS.guide]});assert.equal(await processCandidate(row,c,true),'already_tagged');assert.deepEqual(c.writes,[]);});
test('CRM consent withdrawn between candidate scan and execution',async()=>{const c=mock({eligible:false});assert.equal(await processCandidate(row,c,true),'consent_changed');assert.deepEqual(c.writes,[]);});
test('Kit cancel between consent and trigger tag',async()=>{const c=mock({changed:true});assert.equal(await processCandidate(row,c,true),'not_active_or_missing');assert.deepEqual(c.writes,[[1,TAGS.consent]]);});
test('deduplicate repeated candidate events',async()=>{const c=mock();c.candidates=async()=>[row,row];assert.deepEqual(await run(c,false),{would_enroll:1});});
test('known audit alias and unknown journey blocked',async()=>{const c=mock();assert.equal(await processCandidate({...row,email:'1010andhealthy+audit-letter@gmail.com'},c,true),'invalid');assert.equal(await processCandidate({...row,journey:'unrelated'},c,true),'invalid');assert.deepEqual(c.writes,[]);});
test('dry run default and explicit product allowlist',()=>{const base={KIT_ENROLLMENT_SINCE:'2026-01-01T00:00:00Z',SUPABASE_URL:'https://example.org',SUPABASE_SERVICE_ROLE_KEY:'fake',KIT_API_KEY:'fake'};assert.equal(configuration(base).live,false);assert.deepEqual(configuration(base).productIds,[]);assert.throws(()=>configuration({...base,KIT_MAX2O_PRODUCT_IDS:'Max2.0'}));});
test('Max2O uses only customer-care trigger',async()=>{const c=mock();const purchase={...row,journey:'max2o'};c.candidates=async()=>[purchase];assert.equal(await processCandidate(purchase,c,true),'trigger_tag_added');assert.deepEqual(c.writes,[[1,TAGS.consent],[1,TAGS.max2o]]);});
test('existing verified-consent tag is not rewritten',async()=>{const c=mock({tags:[TAGS.consent]});assert.equal(await processCandidate(row,c,true),'trigger_tag_added');assert.deepEqual(c.writes,[[1,TAGS.guide]]);});
