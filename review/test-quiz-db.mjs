// Run only in a disposable PGlite database with @electric-sql/pglite installed.
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const db=new PGlite();
await db.exec('create role anon; create role authenticated; create role service_role;');
await db.exec(readFileSync(new URL('./quiz-consent.sql',import.meta.url),'utf8'));
const call="select public.record_quiz_consent_request(' Demo@Example.org ',true,'quiz-marketing-v1')";
for(const role of ['anon','authenticated']){
 await db.exec('set role '+role);
 await assert.rejects(db.exec(call),/permission denied/);
 await assert.rejects(db.exec('select * from private.quiz_consent_requests'),/permission denied/);
 await db.exec('reset role');
}
await db.exec('set role service_role');
await db.exec(call.replace('true','false'));
await assert.rejects(db.exec(call.replace('v1','v2')),/invalid consent/);
await db.exec('reset role');
const rows=async()=> (await db.query('select email,state from private.quiz_consent_requests')).rows;
assert.equal((await rows()).length,0);
await db.exec('set role service_role;'+call+';'+call+';reset role');
assert.deepEqual(await rows(),[{email:'demo@example.org',state:'pending_review'}]);
await db.exec("update private.quiz_consent_requests set state='blocked';set role service_role;"+call+";reset role");
assert.equal((await rows())[0].state,'blocked');
await db.close();
console.log('PASS: role boundaries, unchecked, bad version, duplicates and blocked retry');
