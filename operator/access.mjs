import {createRemoteJWKSet,jwtVerify} from 'jose';

export const issuer='https://flat-voice-b045.cloudflareaccess.com';
const keys=createRemoteJWKSet(new URL(issuer+'/cdn-cgi/access/certs'),{timeoutDuration:4000});
export function protect(app,audience,owner,keySet=keys){
 if(!/^[a-f0-9]{64}$/.test(audience)||!owner||!owner.includes('@'))throw Error('Access configuration required');
 return async function handle(req,res){
  res.setHeader('Cache-Control','no-store');
  try {
   const token=req.headers['cf-access-jwt-assertion'];
   if(req.headers.host!=='dashboard.1010andhealthy.com'||!token||token.length>12000)throw Error();
   const {payload}=await jwtVerify(token,keySet,{issuer,audience,algorithms:['RS256'],
     requiredClaims:['exp','iat','sub','email'],maxTokenAge:'6h',clockTolerance:5});
   if(payload.type!=='app'||!payload.sub||payload.email.toLowerCase()!==owner.toLowerCase())throw Error();
  } catch {
   res.writeHead(403);res.end();return;
  }
  app(req,res);
 };
}