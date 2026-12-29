'use strict';
const el=id=>document.getElementById(id);
let closed=false,busy=false,idle,version=0;
function wipe(){
 version++;clearTimeout(idle);el('login').reset();el('login').hidden=false;el('desk').hidden=true;
 el('list').replaceChildren();el('detail').replaceChildren();el('detail').hidden=true;
}
function lock(){
 wipe();el('notice').textContent='Signed out on this screen. Sign in again to continue.';
}
async function api(op,body){
 const v=version;
 const r=await fetch('/operator/'+op,{method:'POST',credentials:'same-origin',cache:'no-store',
  redirect:'error',headers:{'Content-Type':'application/json','X-Operator':'1'},body:JSON.stringify(body),
  signal:AbortSignal.timeout(25000)});
 const result=r.ok&&r.status!==204?await r.json():null;
 if(v!==version)throw Error('expired');
 if(r.status===401){lock();throw Error('denied')}
 if(r.status===409)throw Error('changed');
 if(r.status===429)throw Error('limited');
 if(!r.ok)throw Error('unavailable');
 clearTimeout(idle);idle=setTimeout(lock,590000);
 return result;
}
function add(parent,tag,content){
 const n=document.createElement(tag);n.textContent=content;parent.append(n);return n;
}
function date(t){return new Date(t).toLocaleString('en-US',{timeZone:'America/Indiana/Indianapolis',timeZoneName:'short'})}
async function perform(fn){
 if(busy)return;
 busy=true;el('notice').textContent='';el('detail').replaceChildren();el('detail').hidden=true;
 document.querySelectorAll('button').forEach(b=>b.disabled=true);
 try{await fn()}catch(e){
  el('notice').textContent=({denied:'Sign-in or access could not be verified.',changed:'This request changed. Refresh the queue before acting.',
    limited:'Too many attempts. Try again later.',expired:'Sign in again.'})[e.message]||'Could not confirm the result. Check the queue before retrying.';
 }finally{busy=false;document.querySelectorAll('button').forEach(b=>b.disabled=false)}
}
async function load(showClosed){
 closed=showClosed;
 el('list').replaceChildren();
 const rows=await api('queue',{closed});
 el('desk').hidden=false;el('login').hidden=true;
 el('notice').textContent=(closed?'Closed':'Open')+' requests · '+rows.length;
 for(const row of rows){
   const card=add(el('list'),'article','');
   add(card,'h2',row.topic+' · '+(row.mine?'Assigned to you':row.status));
   add(card,'time',date(row.received));
   const id=row.request_id;
   function button(name,fn){add(card,'button',name).onclick=()=>perform(fn)}
   const actions=closed?['reopen']:row.mine?['view','release','close']:row.status==='new'?['claim']:['recover'];
   for(const event of actions)button(event==='recover'?'Recover disabled assignment':event[0].toUpperCase()+event.slice(1),async()=>{
     const result=await api('act',{id,event});
     if(event!=='view'){await load(event==='reopen'?false:closed);return}
     const detail=el('detail');detail.hidden=false;
     add(detail,'h2','Customer message');
     for(const key of ['first_name','email','phone','message'])if(result[key])add(detail,'p',result[key]);
     add(detail,'button','Hide details').onclick=()=>{detail.replaceChildren();detail.hidden=true};
     detail.focus();
   });
   button('History',async()=>{
     const history=await api('history',{id});
     const detail=el('detail');detail.hidden=false;add(detail,'h2','Activity');
     if(!history.length)add(detail,'p','No activity yet.');
     for(const item of history)add(detail,'p',date(item.at_time)+' · '+item.action+' · '+(item.by_me?'You':'Other operator'));
     detail.focus();
   });
 }
}
el('login').onsubmit=e=>{
 e.preventDefault();perform(async()=>{
   const p=api('login',{email:el('email').value,password:el('password').value,code:el('code').value});
   el('password').value='';el('code').value='';
   await p;el('login').reset();await load(false);
 });
};
el('open').onclick=()=>perform(()=>load(false));
el('closed').onclick=()=>perform(()=>load(true));
el('logout').onclick=()=>perform(async()=>{
 wipe();
 try{await api('logout',{});lock()}catch{el('notice').textContent='Server sign-out unconfirmed. Close this private browser session.'}
});
window.addEventListener('pagehide',wipe);
