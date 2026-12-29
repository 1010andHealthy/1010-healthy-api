import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
const base={RAILWAY_PROJECT_ID:'f2a9e287-7f8b-4b3a-b3fe-8837469589a6',
 RAILWAY_ENVIRONMENT_ID:'6420405b-e66e-4b3a-a6de-0ac69573e777',RAILWAY_ENVIRONMENT_NAME:'staging',
 OPERATOR_ENABLED:'staging-only',OPERATOR_ORIGIN:'https://operator.example.org',
 OPERATOR_SUPABASE_URL:'https://ozonimlfijsloubmmpzv.supabase.co',OPERATOR_PUBLISHABLE_KEY:'sb_publishable_example',
 OPERATOR_DB_HOST:'db.ozonimlfijsloubmmpzv.supabase.co',OPERATOR_DB_USER:'operator_app',OPERATOR_DB_PASSWORD:'fake'};
for(const patch of [{OPERATOR_SUPABASE_URL:'https://other.supabase.co',OPERATOR_DB_HOST:'db.other.supabase.co'},{RAILWAY_ENVIRONMENT_NAME:'production'},{RAILWAY_PROJECT_ID:'wrong'},
 {OPERATOR_ORIGIN:'https://www.1010andhealthy.com'},{OPERATOR_ORIGIN:'https://brandon-mullen-health.sintra.site'},
 {OPERATOR_DB_HOST:'wrong.invalid'},{OPERATOR_DB_USER:'postgres'},{OPERATOR_ENABLED:'false'},
 {SUPABASE_SERVICE_ROLE_KEY:'fake'},{STRIPE_SECRET_KEY:'fake'}]){
 const result=spawnSync(process.execPath,['serve.mjs'],{env:{...base,...patch},encoding:'utf8',timeout:5000});
 assert.equal(result.status,1);assert.match(result.stderr,/Isolated operator staging configuration required/);
}
console.log('PASS ten staging startup restrictions');
