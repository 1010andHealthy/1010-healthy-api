import {createServer} from 'node:http';
import {createHash,randomBytes} from 'node:crypto';
const e=process.env,base='https://ozonimlfijsloubmmpzv.supabase.co';
if(e.RAILWAY_PROJECT_ID!=='f2a9e287-7f8b-4b3a-b3fe-8837469589a6'||e.RAILWAY_ENVIRONMENT_ID!=='6420405b-e66e-4b3a-a6de-0ac69573e777'||!/^sb_publishable_[a-zA-Z0-9_-]+$/.test(e.PAIR_KEY)||!(/^[a-f0-9-]{36}$/).test(e.PAIR_UID))throw Error('Staging configuration required');
const digest=createHash('sha256').update(e.PAIR_UID).digest('hex');
function pair(base,key,digest){
 const $=id=>document.getElementById(id);
 let token='',factor='',timer,attempts=0;
 const say=text=>$('status').textContent=text;
 async function api(path,data,method='POST'){
  const headers={apikey:key,'Content-Type':'application/json'};
  if(token)headers.Authorization='Bearer '+token;
  const r=await fetch(base+'/auth/v1/'+path,{headers,method,body:data?JSON.stringify(data):undefined,credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw Error('Request failed');
  return r.status===204?{}:r.json();
 }
 async function finish(message){
  clearTimeout(timer);$('setup').hidden=true;$('login').hidden=true;
  $('secret').textContent='';$('password').value=$('email').value=$('code').value='';
  say(message);
  if(token){const done=api('logout?scope=local');token='';await done.catch(()=>{});}
 }
 $('start').onclick=async()=>{
  if($('start').disabled||!$('email').reportValidity()||!$('password').reportValidity())return;
  $('start').disabled=true;say('Checking your staging account…');
  try{
   const pending=api('token?grant_type=password',{email:$('email').value.trim(),password:$('password').value});
   $('password').value='';
   const login=await pending;
   token=login.access_token;
   if(!token)throw Error();
   const u=await api('user',null,'GET');
   const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(u.id))),x=>x.toString(16).padStart(2,'0')).join('');
   if(hash!==digest||!u.email_confirmed_at||u.is_anonymous)return finish('This account is not eligible. Close this tab.');
   if(u.factors?.length)return finish('An authenticator setup already exists. Close this tab and ask for a status check.');
   const f=await api('factors',{factor_type:'totp',issuer:'1010 Healthy Staging',friendly_name:'Private inbox'});
   if(!f.id||!/^[A-Z2-7]{16,128}={0,6}$/.test(f.totp?.secret))throw Error();
   factor=f.id;
   $('login').hidden=true;$('setup').hidden=false;$('secret').textContent=f.totp.secret;
   say('Keep this tab open while switching apps.');
   timer=setTimeout(()=>finish('Setup timed out. Ask for a status check before trying again.'),600000);
  }catch{finish('Could not start pairing. Check your staging login and ask for a status check before retrying.')}
 };
 $('verify').onclick=async()=>{
  if(!token||!factor||$('verify').disabled||!$('code').reportValidity())return;
  $('verify').disabled=true;
  const code=$('code').value;$('code').value='';say('Verifying…');
  try{
   const c=await api('factors/'+encodeURIComponent(factor)+'/challenge',{});
   if(!c.id||!token)throw Error();
   const v=await api('factors/'+encodeURIComponent(factor)+'/verify',{challenge_id:c.id,code});
   if(!v.access_token)throw Error();
   token=v.access_token;
   const u=await api('user',null,'GET');
   if(u.factors?.length!==1||!u.factors.some(f=>f.id===factor&&f.factor_type==='totp'&&f.status==='verified'))return finish('Ask for a status check before continuing.');
   await finish('Authenticator paired. Close this tab and return to chat. Never share your code.');
  }catch{
   if(++attempts>=3||!token)return finish('Verification stopped. Ask for a status check.');
   say('Could not verify. Wait for a fresh code and try again.');$('verify').disabled=false;
  }
 };
 window.addEventListener('pagehide',()=>finish('Session ended.'));
}
createServer((req,res)=>{
 const nonce=randomBytes(18).toString('base64');
 res.setHeader('Cache-Control','no-store');
 res.setHeader('Referrer-Policy','no-referrer');
 res.setHeader('X-Robots-Tag','noindex, nofollow');
 res.setHeader('X-Content-Type-Options','nosniff');
 res.setHeader('Content-Security-Policy',`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src ${base}; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`);
 if(req.method!=='GET'||req.url!=='/'){res.writeHead(404);return res.end()}
 res.setHeader('Content-Type','text/html; charset=utf-8');
 res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Pair your authenticator | 10:10 and Healthy</title>
 <style nonce="${nonce}">body{margin:0;background:#f5f7f2;color:#173e30;font:17px/1.5 system-ui}main{margin:4vh auto;max-width:25em;padding:22px}h1{font-size:30px;line-height:1.15}input,button,code{display:block;width:100%;box-sizing:border-box;padding:14px;margin:6px 0 18px;font-size:17px;border:1px solid #78948a;border-radius:10px;background:white}button{background:#174a35;color:white;font-weight:650}button:disabled{opacity:.65}code{overflow-wrap:anywhere;user-select:all}small{font-weight:700;letter-spacing:1px}#status{font-weight:600}</style>
 <main><small>10:10 AND HEALTHY · STAGING</small><h1>Pair your authenticator</h1>
 <section id="login"><p>Use your private inbox password. Keep your Supabase administrator password separate.</p>
 <label>Email<input id="email" type="email" autocomplete="username" required></label><label>Staging password<input id="password" type="password" autocomplete="off" required></label><button id="start">Start pairing</button></section>
 <section id="setup" hidden>In your authenticator app, add a new account using a setup key. Choose time-based and name it 10:10 Staging. Keep the key private.
 <code id="secret"></code><label>Return here and enter the new six-digit code<input id="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required autocomplete="off"></label><button id="verify">Verify code</button></section>
 <p id="status" role="status">No dashboard access is granted during setup.</p></main>
 <script nonce="${nonce}">(${pair})('${base}','${e.PAIR_KEY}','${digest}')</script></html>`);
}).listen(Number(e.PORT||3000),'0.0.0.0');
