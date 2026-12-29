// Disposable synthetic-only service. Never import the production server.
import {PGlite} from '@electric-sql/pglite';
import express from 'express';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {normalize} from '../crm-intake.js';

export const sample = Object.freeze({form:'contact',first_name:'Demo',email:'help@example.org',
  topic:'product',message:'Please help me choose.',channel:'direct'});
const script = name => readFileSync(new URL(name,import.meta.url),'utf8');
export async function stage(env){
  if (env.RAILWAY_ENVIRONMENT_NAME!=='staging' ||
      env.RAILWAY_PROJECT_ID!=='f2a9e287-7f8b-4b3a-b3fe-8837469589a6' ||
      Object.keys(env).some(k=>/^(SUPABASE|STRIPE|KIT|RESEND|CRM|DATABASE_URL|PGPASSWORD|CONVERTKIT)(_|$)/i.test(k)))
    throw Error('Staging isolation required');
  const origin=env.HELP_TEST_ORIGIN;
  if(origin){
    const url=new URL(origin);
    if(url.protocol!=='https:' || url.origin!==origin || url.hostname.endsWith('.') ||
      /(^|\.)(1010andhealthy\.com|brandon-mullen-health\.sintra\.site)$/i.test(url.hostname)
      || origin.includes('*')) throw Error('Separate test site required');
  }
  const db=new PGlite();
  await db.exec('create role anon;create role authenticated;create role service_role;');
  await db.exec(script('site-inquiries.sql'));
  const app=express();
  app.disable('x-powered-by');
  app.use((req,res,next)=>{
    res.set({'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow'});
    if(req.originalUrl.includes('?'))return res.sendStatus(400);
    next();
  });
  app.get('/health',(_,res)=>res.json({mode:'synthetic-only',ready:!!origin}));
  const path='/api/site-inquiry';
  function gate(req,res,next){
    if(!origin||req.headers.origin!==origin)return res.sendStatus(403);
    res.set({'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST, OPTIONS',
      'Access-Control-Allow-Headers':'Content-Type','Vary':'Origin'});
    next();
  }
  app.options(path,gate,(_,res)=>res.sendStatus(204));
  app.post(path,gate,express.json({limit:'2kb',inflate:false}),async(req,res)=>{
    if(!req.is('application/json'))return res.sendStatus(415);
    const input=req.body;
    if(!input || Object.keys(input).length!==Object.keys(sample).length+1 ||
       !Object.entries(sample).every(([key,val])=>input[key]===val))return res.sendStatus(403);
    let body;
    try{body=normalize(input);}catch{return res.sendStatus(400);}
    try{
      const {rows}=await db.query('select public.record_site_inquiry($1,$2,$3::jsonb) result',
        [body.p_request,body.p_form,JSON.stringify(body.p_data)]);
      const status=rows[0].result;
      res.status(status==='received'?202:status==='limited'?429:409).json({status});
    }catch{res.sendStatus(503);}
  });
  app.use((err,req,res,next)=>res.sendStatus(err.status===413?413:400));
  app.use((req,res)=>res.sendStatus(404));
  return {app,db};
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const {app}=await stage(process.env);
  app.listen(Number(process.env.PORT||3000),'0.0.0.0');
}
