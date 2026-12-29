// Disposable Postgres only. Auth claims are simulated here, never supplied by a client in deployment.
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const db=new PGlite();
const sql=name=>readFileSync(new URL(name+'.sql',import.meta.url),'utf8');
const rows=async(q,...params)=>(await db.query(q,params)).rows;
const [a,b,c]=[randomUUID(),randomUUID(),randomUUID()];
const queue=async(closed=false)=>rows('select * from inquiry_ops.queue($1)',closed);
const history=id=>rows('select * from inquiry_ops.history($1)',id);
const act=async(id,event)=>(await rows('select inquiry_ops.act($1,$2) as result',id,event))[0].result;
async function as(uid,aal='aal2',role='authenticated'){
 await db.exec('reset role');
 await rows("select set_config('request.jwt.claims',$1,false)",JSON.stringify({sub:uid,role,aal}));
 await db.exec('set role '+role);
}
try{
 await db.exec(`create role anon; create role authenticated; create role service_role;
 create schema auth; create table auth.users(id uuid primary key);
 create function auth.jwt() returns jsonb language sql stable as $$ select current_setting('request.jwt.claims',true)::jsonb $$;
 create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;`);
 await db.exec(sql('site-inquiries'));
 await db.exec(sql('operator-access'));
 for(const uid of [a,b,c])await rows('insert into auth.users values ($1)',uid);
 for(const uid of [a,b])await rows('insert into private.inquiry_operators values ($1,true)',uid);
 const data={first_name:'Sample',email:'help@example.org',channel:'direct'};
 const contact={...data,topic:'product',message:'Please help me choose.'};
 for(const [form,body] of [['contact',contact],['start',data],['shop-quiz',data],['contact',contact]]){
   await rows('select public.record_site_inquiry($1,$2,$3)',randomUUID(),form,JSON.stringify(body));
 }
 const [{id:quiz}]=await rows("select id from private.site_inquiries where form='start'");
 for(const args of [[a,'aal1'],[c],[null],[a,'aal2','anon'],[a,'aal2','service_role']]){
   await as(...args);
   for(const run of [()=>queue(),()=>history(quiz),()=>act(quiz,'claim')])await assert.rejects(run(),e=>e.code==='42501');
 }
 await as(a);
 for(const table of ['site_inquiries','inquiry_history','inquiry_operators'])
   await assert.rejects(rows('select * from private.'+table),e=>e.code==='42501');
 const list=await queue();
 assert.equal(list.length,1);
 assert.deepEqual(Object.keys(list[0]),['request_id','topic','status','received','mine']);
 const id=list[0].request_id;
 assert.equal(await act(quiz,'claim'),null);
 assert.equal(await act(id,'view'),null);
 assert.equal((await act(id,'claim')).state,'working');
 assert.equal((await queue())[0].mine,true);
 await as(b);
 for(const event of ['view','claim','release','close','recover'])assert.equal(await act(id,event),null);
 await as(a);
 assert.deepEqual(await act(id,'view'),{first_name:data.first_name,email:data.email,topic:'product',message:contact.message});
 assert.equal((await act(id,'release')).state,'new');
 await as(b);
 assert.equal((await act(id,'claim')).state,'working');
 await db.exec('reset role');await rows('update private.inquiry_operators set enabled=false where uid=$1',b);
 await as(b);await assert.rejects(act(id,'view'),e=>e.code==='42501');
 await as(a);
 assert.equal((await act(id,'recover')).state,'working');
 assert.equal((await act(id,'close')).state,'closed');
 assert.equal(await act(id,'view'),null);
 assert.equal((await queue()).length,0);assert.equal((await queue(true)).length,1);
 assert.equal((await act(id,'reopen')).state,'working');
 assert.equal((await act(id,'close')).state,'closed');
 const audit=await history(id);
 assert.deepEqual(audit.map(x=>x.action),['claim','view','release','claim','recover','close','reopen','close']);
 assert.equal(audit[3].by_me,false);
 assert.deepEqual(Object.keys(audit[0]),['action','at_time','by_me']);
 await db.exec('reset role');
 assert.equal((await rows('select public.inquiry_backlog() as counts'))[0].counts.contacts,0);
 console.log('PASS: restricted operator access, private queue, two operators, revocation, recovery, audit and digest');
}finally{await db.close();}
