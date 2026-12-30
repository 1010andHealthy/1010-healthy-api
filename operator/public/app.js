'use strict';
const el=id=>document.getElementById(id);
let closed=false,busy=false,idle,version=0;
let overdueOnly=false;
function resetFollow(){
 el('follow').hidden=true;
 el('overdue').textContent='Overdue';
 el('overdue').setAttribute('aria-pressed','false');
}
function hidePanel(){
 const panel=el('detail');
 panel.hidden=true;
 panel.replaceChildren();
 el('desk').append(panel);
}
function wipe(){
 resetFollow();version++;clearTimeout(idle);el('login').reset();el('login').hidden=false;el('desk').hidden=true;
 hidePanel();el('list').replaceChildren();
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
 busy=true;hidePanel();
 document.querySelectorAll('button').forEach(b=>b.disabled=true);
 try{await fn()}catch(e){
  el('notice').textContent=({denied:'Sign-in or access could not be verified.',changed:'This request changed. Refresh the queue before acting.',
    limited:'Too many attempts. Try again later.',expired:'Sign in again.'})[e.message]||'Could not confirm the result. Check the queue before retrying.';
 }finally{busy=false;document.querySelectorAll('button').forEach(b=>b.disabled=false)}
}
async function load(showClosed,filter=false){
 resetFollow();overdueOnly=!showClosed&&filter;
 hidePanel();closed=showClosed;
 el('list').replaceChildren();
 const rows=await api('queue',{closed});
 el('desk').hidden=false;el('login').hidden=true;
 el('open').setAttribute('aria-pressed',String(!closed&&!overdueOnly));
 el('closed').setAttribute('aria-pressed',String(closed));
 const late=rows.filter(r=>r.overdue===true);
 if(!closed){
   el('follow').hidden=false;
   el('overdue').textContent='Overdue · '+late.length;
   el('overdue').setAttribute('aria-pressed',String(overdueOnly));
 }
 const visible=overdueOnly?late:rows;
 el('notice').textContent=(closed?'Closed':overdueOnly?'Overdue':'Open')+' requests · '+visible.length;
 if(!visible.length)add(el('list'),'p',closed?'No closed requests.':overdueOnly?'No overdue requests.':'No open requests.');
 for(const row of visible){
   const card=add(el('list'),'article','');
   add(card,'h2',row.topic+' · '+(row.mine?'Assigned to you':row.status));
   add(card,'time',date(row.received));
   if(!closed&&Number.isInteger(row.hours_open)){
     const h=row.hours_open;
     if(row.overdue)card.classList.add('late');
     add(card,'span',(row.overdue?'Overdue · ':'')+'Open for '+(h===0?'less than an hour':h===1?'1 hour':h+' hours')).className='age';
   }
   const id=row.request_id;
   function button(name,fn){
     const trigger=add(card,'button',name);
     trigger.onclick=()=>perform(()=>fn(trigger));
   }
   function showPanel(trigger,title,render){
     const panel=el('detail');
     card.append(panel);
     add(panel,'h3',title);
     render(panel);
     add(panel,'button',title==='Activity'?'Hide history':'Hide details').onclick=()=>{
       hidePanel();trigger.focus();
     };
     panel.hidden=false;
     panel.focus();
   }
   const actions=closed?['reopen']:row.mine?['view','release','close']:row.status==='new'?['claim']:['recover'];
   for(const event of actions)button(event==='recover'?'Recover disabled assignment':event[0].toUpperCase()+event.slice(1),async trigger=>{
     const result=await api('act',{id,event});
     if(event!=='view'){await load(false,overdueOnly);return}
     showPanel(trigger,['start-help','shop-quiz-help'].includes(result.topic)?'Follow-up request':'Customer message',detail=>{
       for(const key of ['first_name','email','phone','message'])if(result[key])add(detail,'p',result[key]);
     });
   });
   button('History',async trigger=>{
     const history=await api('history',{id});
     showPanel(trigger,'Activity',detail=>{
     if(!history.length)add(detail,'p','No activity yet.');
     for(const item of history)add(detail,'p',date(item.at_time)+' · '+item.action+' · '+(item.by_me?'You':'Other operator'));
     });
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
el('overdue').onclick=()=>perform(()=>load(false,!overdueOnly));
el('closed').onclick=()=>perform(()=>load(true));
el('logout').onclick=()=>perform(async()=>{
 wipe();
 try{await api('logout',{});lock()}catch{el('notice').textContent='Server sign-out unconfirmed. Close this private browser session.'}
});
window.addEventListener('pagehide',wipe);
