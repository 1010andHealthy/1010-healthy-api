'use strict';
const {validateItems}=require('./checkout-policy');
const forms=new Set(['start','shop-quiz','contact','order-text']);
const channels=new Set(['social','search','qr_code','email_newsletter','direct','other']);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function check(ok){if(!ok)throw Error('invalid');}
function exact(obj,keys){
 check(obj && typeof obj==='object' && !Array.isArray(obj));
 check(Object.keys(obj).every(k=>keys.includes(k)));
}
function clean(value,max){
 check(typeof value==='string' && !!value.trim() && value.length<=max && !/[\x00-\x1f\x7f]/.test(value));
 return value.trim();
}
function normalize(data){
 const form=data?.form;
 check(forms.has(form) && typeof data.request_id==='string' && uuid.test(data.request_id));
 const extra=form==='contact'?['topic','message','phone']:form==='order-text'?['items','phone','fulfillment']:[];
 exact(data,['form','request_id','email','first_name','channel',...extra]);
 const payload={first_name:clean(data.first_name,80),channel:data.channel??'other'};
 check(channels.has(payload.channel));
 if(data.email!==undefined){
   payload.email=clean(data.email,254).toLowerCase();
   check(/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(payload.email));
 }
 if(data.phone!==undefined){
   const phone=clean(data.phone,30);
   check(/^\+?[\d ().-]+$/.test(phone));
   const digits=phone.replace(/\D/g,'');
   check(/^1?\d{10}$/.test(digits));
   payload.phone='+1'+digits.slice(-10);
 }
 if(form==='order-text'){
   check(payload.phone && ['shipping','local_delivery'].includes(data.fulfillment));
   validateItems(data.items);
   payload.fulfillment=data.fulfillment;
   payload.items=data.items.map(item=>{
     exact(item,['priceId','quantity']);
     return {priceId:item.priceId,quantity:item.quantity};
   });
 }else check(payload.email);
 if(form==='contact'){
   check(['general','product','order','partnership','other'].includes(data.topic));
   check(typeof data.message==='string' && data.message.trim() && data.message.length<=2000 &&
     !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(data.message));
   payload.topic=data.topic;
   payload.message=data.message.trim();
 }
 return {p_request:data.request_id.toLowerCase(),p_form:form,p_data:payload};
}
function allowed(value,list){
 return !value || (list||'').split(',').map(s=>s.trim().toLowerCase()).includes(value);
}
async function intake(req,res,{env=process.env,http=fetch}={}){
 res.set('Cache-Control','no-store');
 const reply=(code,status)=>res.status(code).json({status});
 if(env.CRM_INTAKE_ENABLED!=='true')return reply(404,'disabled');
 let body;
 try{body=normalize(req.body);}catch{return reply(400,'invalid');}
 if(!allowed(body.p_data.email,env.CRM_TEST_EMAILS)||!allowed(body.p_data.phone,env.CRM_TEST_PHONES))
   return reply(403,'restricted');
 const role=env.SUPABASE_SERVICE_ROLE_KEY,base=env.SUPABASE_URL;
 try{
   if(!role||!base?.startsWith('https://')||new URL(base).origin!==base)throw Error();
   const response=await http(base+'/rest/v1/rpc/record_site_inquiry',{
     method:'POST',headers:{apikey:role,Authorization:'Bearer '+role,'Content-Type':'application/json'},
     body:JSON.stringify(body),signal:AbortSignal.timeout(5000),redirect:'error'
   });
   if(!response.ok)throw Error();
   const status=await response.json();
   if(status==='conflict')return reply(409,'conflict');
   if(status==='limited')return reply(429,'limited');
   if(status!=='received')throw Error();
   return reply(202,'received');
 }catch{return reply(503,'unavailable');}
}
module.exports={normalize,intake};
