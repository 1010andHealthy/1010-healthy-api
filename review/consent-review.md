# Consent review only

This branch is disabled by default. It does not replace existing website calls until the frontend switches. Keep the Wellness Letter on its separate confirmation workflow. No scheduled job or automatic recovery.

## Staging

Use a disposable database with the persons columns in test-guard.mjs. Apply quiz-consent.sql then consent-guard.sql once. Run npm test and both review/test-*.mjs scripts with @electric-sql/pglite installed locally. Use isolated credentials. Never expose the service role or Kit V4 key to the client.

The API uses SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. QUIZ_CONSENT_ENABLED and RESOURCE_CONSENT_ENABLED must be explicitly true for their respective routes. Apply abuse controls before public exposure. Keep legacy CRM and resource delivery independent. After successful record save and explicit opt-in, send one POST to /api/quiz-consent, /api/guide-consent or /api/ebook-consent with email, marketing_consent (boolean true) and consent_version (quiz-marketing-v1, guide-marketing-v1 or ebook-marketing-v1 respectively). Bind each version to reviewed checkbox wording before use. Remove direct resource Kit calls at cutover. A 202 means received only. No fallback to a form that can reactivate. Never send quiz results or infer permission from tags.

## Private processing

Preload documented historical exclusions in private.marketing_blocks and reconcile current suppressions before enabling processing. Keep them current independently. In a trusted admin context, verify the specific request, evidence of mailbox ownership and current marketing permission. Record a private consent_reviews row with normalized email, source, exact requested_at from the queue and a non-sensitive evidence reference. Do not automate approval from a checkbox or backfill historical records. Missing CRM evidence, new addresses and inactive subscribers need independent confirmation. This branch does not send confirmation emails or enroll new addresses.

Only after review, run node consent-guard.js with one protected JSON object on stdin containing email and source. The worker requires CONSENT_TAGGING_ENABLED=true and KIT_V4_API_KEY in addition to Supabase settings. Use a staging Kit account with test tag IDs or mocks for tests. Never route worker output to public callers. It only adds a source tag to a currently active matching subscriber. No verified-consent tags or sequence calls.

Check Kit and CRM directly for claimed or uncertain records before any manual resolution. Do not retry blindly. A local claim serializes writes per request but cannot lock remote Kit state during a network call. Reconcile suppression changes separately. Keep inactive automations off. Roll back by disabling all three flags and stopping worker invocations. Retain consent history.
