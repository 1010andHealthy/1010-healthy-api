// An opt-in request is pending review only. Never grant permission from a CRM tag.
module.exports = async function quizConsent(req, res, source='quiz') {
  res.set('Cache-Control', 'no-store');
  const { QUIZ_CONSENT_ENABLED, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
  const quiz = source === 'quiz';
  if (!['quiz','guide','ebook'].includes(source) ||
      (quiz ? QUIZ_CONSENT_ENABLED : process.env.RESOURCE_CONSENT_ENABLED) !== 'true') return res.sendStatus(404);
  const { email, marketing_consent, consent_version } = req.body || {};
  if (marketing_consent === false) return res.status(200).json({status:'skipped'});
  const normalized = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (marketing_consent !== true || consent_version !== source+'-marketing-v1' ||
      normalized.length > 254 || /[<>,;:\\]|[\x00-\x1f\x7f]/.test(normalized) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    return res.status(400).json({status:'invalid'});
  }
  if (!require('./consent-recipient')(normalized,process.env)) return res.status(403).json({status:'restricted'});
  const confirm = process.env.EMAIL_CONFIRMATION_ENABLED==='true';
  const resource=confirm && !quiz;
  const lead={};
  if (resource) {
    const fields=req.body.lead;
    if (typeof fields?.first_name!=='string' || !fields.first_name.trim()) return res.status(400).json({status:'invalid'});
    for (const k of ['first_name','last_name','phone','utm_source','utm_medium','utm_campaign','utm_content','landing_page','referrer','first_visit']) {
      if (fields[k]==null) continue;
      if (k==='landing_page'||k==='referrer') {
        if (typeof fields[k]!=='string') return res.status(400).json({status:'invalid'});
        // Strip sensitive query data before length validation, including long ad URLs.
        const raw=fields[k].trim().split(/[?#]/,1)[0];
        if (!raw || raw.length>2048 || /[\\\x00-\x1f]/.test(raw)) continue;
        try {
          const relative=raw.startsWith('/') && !raw.startsWith('//');
          const url=relative?new URL(raw,'https://local.invalid'):new URL(raw);
          if (!['http:','https:'].includes(url.protocol) || url.username || url.password) continue;
          const clean=(relative?'':url.origin)+url.pathname;
          if (clean.length<=2048) lead[k]=clean;
        } catch { /* Ignore malformed optional attribution. */ }
        continue;
      }
      if (typeof fields[k]!=='string'||fields[k].length>2048) return res.status(400).json({status:'invalid'});
      lead[k]=fields[k].trim();
    }
  }
  const rpc = resource?'record_pending_resource':confirm?'queue_email_confirmation':quiz?'record_quiz_consent_request':'record_resource_request';
  try {
    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) throw new Error();
    const result = await fetch(SUPABASE_URL.replace(/\/$/, '') + '/rest/v1/rpc/'+rpc, {
      method:'POST', redirect:'error', signal:AbortSignal.timeout(5000),
      headers:{apikey:SUPABASE_SERVICE_ROLE_KEY, Authorization:'Bearer '+SUPABASE_SERVICE_ROLE_KEY, 'Content-Type':'application/json'},
      body:JSON.stringify({...(resource?{p_lead:lead}:{}),...(quiz && !confirm?{}:{p_source:source}),p_email:normalized,p_opt_in:true,p_version:consent_version})
    });
    if (!result.ok) throw new Error();
    return res.status(202).json({status:'received'});
  } catch {
    console.error('consent_request_failed');
    return res.status(503).json({status:'unavailable'});
  }
};
