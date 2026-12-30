export function message({kind,counts,created}){
 const {contacts,orders,overdue}=counts;
 if(!['new','daily'].includes(kind)||![contacts,orders,overdue].every(n=>Number.isSafeInteger(n)&&n>=0)||overdue>contacts+orders||!contacts&&!orders)throw Error('invalid');
 const stamp=new Date(created).toLocaleString('en-US',{timeZone:'America/Indiana/Indianapolis',timeZoneName:'short'});
 const title=kind==='new'?'New inquiry':'Daily inquiry summary';
 return {from:'10:10 and Healthy <brandon@1010andhealthy.com>',to:['1010andhealthy@gmail.com'],
 subject:'[Staging] '+title+' | 10:10 and Healthy',
 text:['Private staging inbox • Synthetic requests only',title+' as of '+stamp,'',
 'Open requests: '+(contacts+orders),'Open longer than 24 hours: '+overdue,'',
 'Review the private inbox','https://dashboard.1010andhealthy.com/','',
 'No customer reply is needed in staging.'].join('\n')};
}
export async function deliver(row,http=fetch){
 const res=await http('https://api.resend.com/emails',{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
  headers:{Authorization:'Bearer '+process.env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'operator-staging-'+row.job},body:JSON.stringify(message(row))});
 if(!res.ok||!(await res.json()).id){console.warn('provider_status',res.status);throw Error('mail')}
}
