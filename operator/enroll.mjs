// Run locally in a trusted, unrecorded terminal. Excluded from the service image.
import {createClient} from '@supabase/supabase-js';
import {pathToFileURL} from 'node:url';
import {emitKeypressEvents} from 'node:readline';
const base='https://ozonimlfijsloubmmpzv.supabase.co';
const requireOk=value=>{if(!value)throw Error('Setup check failed')};
export async function pair(auth,expected,email,password,promptCode){
 requireOk(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(expected));
 try{
  const login=await auth.signInWithPassword({email,password});
  const user=login.data?.user;
  requireOk(!login.error&&user?.id===expected&&user.email_confirmed_at&&!user.is_anonymous);
  const before=await auth.getUser();
  requireOk(!before.error&&before.data.user.id===expected&&!(before.data.user.factors??[]).length);
  const factor=await auth.mfa.enroll({factorType:'totp',issuer:'1010 Healthy Staging',friendlyName:'Private inbox'});
  const secret=factor.data?.totp?.secret;
  requireOk(!factor.error&&factor.data?.id&&typeof secret==='string'&&/^[A-Z2-7]{16,128}={0,6}$/.test(secret));
  const code=await promptCode(secret);
  requireOk(/^\d{6}$/.test(code));
  const proof=await auth.mfa.challengeAndVerify({factorId:factor.data.id,code});
  requireOk(!proof.error&&proof.data?.access_token);
  const verified=await auth.getClaims(proof.data.access_token);
  const c=verified.data?.claims;
  requireOk(!verified.error&&c?.iss===base+'/auth/v1'&&c.sub===expected&&c.aal==='aal2'&&c.role==='authenticated'&&c.aud==='authenticated');
  const after=await auth.getUser();
  const list=after.data?.user?.factors;
  requireOk(!after.error&&after.data.user.id===expected&&list?.length===1&&list[0].id===factor.data.id&&list[0].factor_type==='totp'&&list[0].status==='verified');
 }finally{
  const logout=await auth.signOut({scope:'local'});
  requireOk(!logout.error);
 }
}
const input=process.stdin,out=process.stdout;
function read(label){
 out.write(label);
 return new Promise((resolve,reject)=>{
  let value='';
  const end=()=>{input.off('keypress',key);input.pause();input.setRawMode(false);out.write('\n')};
  const key=(s,k)=>{
   if(k.ctrl||k.name==='escape'){end();reject(Error('Cancelled'));return}
   if(k.name==='return'||k.name==='enter'){end();resolve(value);return}
   if(k.name==='backspace')value=value.slice(0,-1);
   else if(s&&s.length===1&&s>=' '&&value.length<1024)value+=s;
  };
  input.setRawMode(true);input.on('keypress',key);input.resume();
 });
}
async function main(){
 const key=process.env.OPERATOR_PUBLISHABLE_KEY;
 requireOk(input.isTTY&&out.isTTY&&out.columns>=80&&key?.startsWith('sb_publishable_'));
 const auth=createClient(base,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
 global:{fetch:(url,options)=>fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(15000)})}}).auth;
 emitKeypressEvents(input);
 out.write('Staging only. Hidden input. Use a private terminal with recording disabled.\n');
 const id=await read('Verified staging user UUID > ');
 const email=await read('Staging email > ');
 const password=await read('Staging password > ');
 await pair(auth,id,email,password,async secret=>{
  out.write('\x1b[?1049h\x1b[2J\x1b[HEnter this time-based setup key in your authenticator app. Never share it.\n'+secret+'\n');
  try{return await read('Six-digit code > ')}
  finally{out.write('\x1b[2J\x1b[H\x1b[?1049l')}
 });
 out.write('Factor verified. Signed out. Operator access still requires separate approval.\n');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 main().catch(()=>{console.error('Setup incomplete. Check the staging account and factor status before retrying.');process.exitCode=1});
}
