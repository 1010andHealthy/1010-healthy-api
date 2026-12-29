// Run once inside the staging container. All HTTP listeners bind to loopback.
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const env=process.env;
if(env.RAILWAY_PROJECT_ID!=='f2a9e287-7f8b-4b3a-b3fe-8837469589a6' ||
 env.RAILWAY_ENVIRONMENT_ID!=='6420405b-e66e-4b3a-a6de-0ac69573e777' ||
 env.RAILWAY_SERVICE_ID!=='83bc1ade-c288-4706-9752-d6f7f1022a0f' ||
 env.RAILWAY_ENVIRONMENT_NAME!=='staging' ||
 Object.keys(env).some(k=>/^(HELP_TEST_ORIGIN|SUPABASE|STRIPE|KIT|RESEND|CRM|DATABASE_URL|PGPASSWORD|CONVERTKIT)(_|$)/i.test(k)))
 throw Error('Unexpected service context. No rehearsal started.');
for(const file of ['test-stage-lock.mjs','test-help-stage.mjs']){
 const result=spawnSync(process.execPath,[fileURLToPath(new URL(file,import.meta.url))],{
   env:{NODE_ENV:'test',TZ:'UTC',PATH:env.PATH},encoding:'utf8',timeout:45000,killSignal:'SIGKILL'});
 if(result.status!==0 || !result.stdout.includes('PASS'))throw Error('Rehearsal failed in '+file);
 console.log('PASS '+file);
}
console.log('Rehearsal complete. Synthetic data discarded.');
