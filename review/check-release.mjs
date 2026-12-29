// Local regression suite. Run in a disposable source checkout without .env files.
import {spawnSync} from 'node:child_process';
import {existsSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const cwd=fileURLToPath(new URL('../',import.meta.url));
if(existsSync(cwd+'.env'))throw Error('Use a clean disposable checkout without .env');
const jobs=[
 ['Core unit tests',['--test',...JSON.parse(readFileSync(cwd+'package.json','utf8')).scripts.test.split(' ').slice(2)]],
 ['Staging lock',['review/test-stage-lock.mjs']],
 ['Synthetic help and follow-up',['review/test-help-stage.mjs']],
 ['Website origin restrictions',['review/test-storefront.mjs']],
 ['Inquiry queue',['review/test-inquiries.mjs']],
 ['Private operator access',['review/test-operator.mjs']],
 ['Email confirmation',['review/test-confirmation.mjs']],
 ['Marketing suppression',['review/test-guard.mjs']],
 ['Quiz consent',['review/test-quiz-db.mjs']]
];
let failures=0;
for(const [name,args] of jobs){
 const r=spawnSync(process.execPath,args,{cwd,encoding:'utf8',timeout:90000,env:{PATH:process.env.PATH,TZ:'UTC',NODE_ENV:'test'}});
 if(r.status!==0 || (args[0]==='--test' && !/pass [1-9]/.test(r.stdout))){
   failures++;console.error('FAIL',name,r.error?.message||'',r.stderr.slice(-600),r.stdout.slice(-600));
 }else console.log('PASS',name,r.stdout.match(/pass [0-9]+/)?.[0]||'');
}
console.log(jobs.length-failures+'/'+jobs.length+' local suites passed. Hosted, device and delivery checks are separate.');
process.exitCode=failures?1:0;
