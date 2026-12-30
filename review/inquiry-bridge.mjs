// Staging rehearsal only. No production imports, credentials or listening socket.
import express from 'express';
import {normalize} from '../crm-intake.js';
const requests={
 start:'Starting Point quiz follow-up requested. Ask what help is needed. No quiz answers were shared.',
 'shop-quiz':'Shop quiz follow-up requested. Ask what help is needed. No quiz answers were shared.'
};
export const fixtures=['contact','start','shop-quiz'].map(form=>({
 form,first_name:'Demo',email:'practice@example.org',channel:'direct',
 ...(form==='contact'?{topic:'general',message:'Synthetic website contact. Close without emailing.',phone:'(202) 555-0142'}:{})
}));
export function makeBridge(record){
 const app=express(), path='/api/site-inquiry', origin='https://preview.example.org';
 app.disable('x-powered-by');
 app.use((req,res,next)=>{
  res.set({'Cache-Control':'no-store','Vary':'Origin'});
  if(req.originalUrl!==path)return res.sendStatus(404);
  if(req.headers.origin!==origin)return res.sendStatus(403);
  res.set({'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type'});
  next();
 });
 app.options(path,(req,res)=>res.sendStatus(204));
 app.post(path,express.json({limit:'4kb',inflate:false}),async(req,res)=>{
  if(!req.is('application/json'))return res.sendStatus(415);
  const sample=fixtures.find(f=>f.form===req.body?.form);
  if(!sample||Object.keys(req.body).length!==Object.keys(sample).length+1||
    !Object.entries(sample).every(([k,v])=>req.body[k]===v))return res.sendStatus(403);
  let args;
  try{args=normalize(req.body)}catch{return res.sendStatus(400)}
  // The visitor tapped Ask Brandon. The server creates a neutral work item.
  if(args.p_form!=='contact'){
   args.p_data.topic=args.p_form+'-help';
   args.p_data.message=requests[args.p_form];
   args.p_form='contact';
  }
  try{
   const status=await record(args);
   if(status==='received')return res.status(202).json({status});
   if(status==='conflict')return res.status(409).json({status});
   if(status==='limited')return res.status(429).json({status});
  }catch{}
  return res.status(503).json({status:'unavailable'});
 });
 app.use((err,req,res,next)=>res.sendStatus(err.status===413?413:400));
 return app;
}
