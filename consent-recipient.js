// Staging only. No domain patterns or implicit production override.
module.exports=function permitted(email,env){
  const allowed=(env.CONSENT_TEST_INBOXES||'').split(',').map(s=>s.trim().toLowerCase());
  return typeof email==='string' && /^[^\s@,;<>*]+@[^\s@,;<>*]+\.[^\s@,;<>*]+$/.test(email)
    && allowed.includes(email.toLowerCase());
};
