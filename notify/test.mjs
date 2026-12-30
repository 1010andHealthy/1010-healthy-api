import {message,deliver} from './mail.mjs';
import assert from 'node:assert/strict';
const sample={job:'fixture',created:'2026-12-30T15:30:00Z',counts:{contacts:1,orders:0,overdue:1,email:'private@example.org'},to:'visitor@example.org'};
for(const kind of ['new','daily']){
 const data={...sample,kind}, body=message(data);
 assert.deepEqual(body.to,['1010andhealthy@gmail.com']);
 assert(!JSON.stringify(body).includes('example.org'));
 assert(body.text.includes('https://dashboard.1010andhealthy.com/'));
 const keys=[];
 const mock=async(url,opts)=>{keys.push(opts.headers['Idempotency-Key']);return {ok:true,json:async()=>({id:'fixture'})}};
 await deliver(data,mock);await deliver(data,mock);assert.equal(keys[0],keys[1]);
 assert.throws(()=>message({...data,counts:{contacts:0,orders:0,overdue:0}}));
 assert.throws(()=>message({...data,counts:{contacts:1,orders:0,overdue:3}}));
}
console.log('notification tests passed');
