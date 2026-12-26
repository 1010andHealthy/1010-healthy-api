# Consent review only

This branch is disabled by default. The following manual path applies when EMAIL_CONFIRMATION_ENABLED is off. It does not replace existing website calls until the frontend switches. Keep the Wellness Letter on its separate confirmation workflow. No scheduled job or automatic recovery.

## Staging

Use a disposable database with the persons columns in test-guard.mjs. Apply quiz-consent.sql then consent-guard.sql once. Run npm test and both review/test-*.mjs scripts with @electric-sql/pglite installed locally. Use isolated credentials. Never expose the service role or Kit V4 key to the client.

The API uses SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. QUIZ_CONSENT_ENABLED and RESOURCE_CONSENT_ENABLED must be explicitly true for their respective routes. Apply abuse controls before public exposure. Keep legacy CRM and resource delivery independent. After successful record save and explicit opt-in, send one POST to /api/quiz-consent, /api/guide-consent or /api/ebook-consent with email, marketing_consent (boolean true) and consent_version (quiz-marketing-v1, guide-marketing-v1 or ebook-marketing-v1 respectively). Bind each version to reviewed checkbox wording before use. Remove direct resource Kit calls at cutover. A 202 means received only. No fallback to a form that can reactivate. Never send quiz results or infer permission from tags.

## Private processing

Preload documented historical exclusions in private.marketing_blocks and reconcile current suppressions before enabling processing. Keep them current independently. In a trusted admin context, verify the specific request, evidence of mailbox ownership and current marketing permission. Record a private consent_reviews row with normalized email, source, exact requested_at from the queue and a non-sensitive evidence reference. Do not automate approval from a checkbox or backfill historical records. Missing CRM evidence, new addresses and inactive subscribers need independent confirmation. The manual worker does not send confirmation emails or enroll new addresses.

Only after review, run node consent-guard.js with one protected JSON object on stdin containing email and source. The worker requires CONSENT_TAGGING_ENABLED=true and KIT_V4_API_KEY in addition to Supabase settings. Use a staging Kit account with test tag IDs or mocks for tests. Never route worker output to public callers. It only adds a source tag to a currently active matching subscriber. No verified-consent tags or sequence calls.

Check Kit and CRM directly for claimed or uncertain records before any manual resolution. Do not retry blindly. A local claim serializes writes per request but cannot lock remote Kit state during a network call. Reconcile suppression changes separately. Keep inactive automations off. Roll back by disabling all three flags and stopping worker invocations. Retain consent history.

## Optional confirmation flow (staging only)

1. Apply email-confirmation.sql after the two earlier migrations. It does not import old queue entries. Run review/test-confirmation.mjs in a disposable environment. Its temporary database uses a minimal persons fixture and mocked outbound calls.
2. Before enabling any sender, verify suppression imports, reconciliation, the actual checkbox copy and the privacy policy. The guide and eBook still need their existing resource record and opt-in evidence. CRM permission alone is insufficient to authorize a campaign. Exclude pending addresses from all other marketing exports. A prior CRM denial or missing evidence on an existing profile stays on hold. Never remove a block automatically. Check the website RPCs for overwrites before launch.
3. Use a test-only Supabase project, restricted test inboxes and a separate Kit account with matching test tag IDs substituted. Set EMAIL_CONFIRMATION_ENABLED=true and CONSENT_TAGGING_ENABLED=true plus the intake flags above. Set CONFIRMATION_ORIGIN to the exact HTTPS backend origin without a trailing slash. Serve /api/confirm-email directly without redirects, tracking or request-body logging. Use a verified CONFIRMATION_FROM and server-only RESEND_API_KEY in the worker. Turn off provider click tracking for confirmation links. Verify link fragments on real devices. Use secrets management for all keys.
4. Send only explicit opt-ins using the same request contract above. Never combine the direct guide/eBook Kit calls with this flow. Show a neutral response. No request guarantees delivery. Keep the newsletter confirmation separate. A public request can't choose the destination of a link, a tag, a Kit form or a verification outcome.
5. Schedule node email-confirmation.js privately on a short interval (not configured here). Each invocation reserves up to ten new requests. Dispatch only considers requests from the last hour. A staging cap of 100 requests per hour applies globally. Add per-IP controls before public rollout. Duplicate submissions within 25 hours never refresh a sent link. A failed or uncertain send needs review. No automatic retransmission. Expired links can be replaced by a fresh request after that window.
6. A GET never consumes a link. A button POST verifies the 24-hour token, rechecks eligibility and records evidence, then attempts a single Kit write path. New confirmed quiz addresses can create a minimal CRM profile. Existing profiles are never overwritten here. Only confirmed addresses absent on both Kit checks can enter the create path. No newsletter form, welcome sequence, or verified-consent tag is applied. A 202 after confirmation requires reconciliation. Review private.consent_reviews and Kit history before retrying. The manual worker cannot create a missing Kit subscriber. Disable the flags and stop the scheduled process to roll back.

## Staging restrictions and revised resource contract

All three intake routes, the sender and the private tagging worker now require CONSENT_TEST_INBOXES containing exact comma-separated test addresses. Empty configuration denies everyone. This branch cannot be used for general enrollment. Do not point the public preview at this service or use production provider credentials. The callback POST requires JSON and an Origin exactly equal to CONFIRMATION_ORIGIN. Serve the page and API on the same HTTPS host.

With EMAIL_CONFIRMATION_ENABLED=true, checked resource requests replace BOTH the original browser-side resource RPC and the Kit call with a single backend request. For example, POST /api/guide-consent with this JSON (replace guide with ebook in both the route and version for that funnel).

    {"email":"test@example.org","marketing_consent":true,"consent_version":"guide-marketing-v1","lead":{"first_name":"Test","utm_campaign":"stage-check"}}

The lead object requires first_name. Optional string fields are last_name, phone, utm_source, utm_medium, utm_campaign, utm_content, landing_page, referrer and first_visit. Use the existing corresponding resource parameters without the p_ prefix. Do not include quiz answers. Keep the resource available on failures. For unchecked downloads keep the original resource RPC with p_email_consent=false, never call Kit or the opt-in route. Preserve the quiz contract and separate newsletter.

The checked wrapper calls the original resource RPC once with marketing permission false. A new person's ID is associated with its pending request inside the transaction. Permission can become true only on verified mailbox confirmation for that profile. Prior false profiles are held for independent review, including previously unchecked downloads. Reconcile any withdrawal through marketing_blocks before sending. Legacy clients that still call the old RPCs with true bypass the new flow. Restrict these old entry points at cutover after inventorying other callers. Do not enable general enrollment until then.

For a loopback test set CONSENT_FIXTURE_SQL to a trusted schema-only file with the public persons and ebook_downloads tables and the two resource RPCs. Run node review/test-confirmation.mjs with backend dependencies and PGlite installed. The test starts Express on loopback, uses a disposable database and intercepts outbound provider calls. Do not include subscriber data, secret settings or deployed database URLs. Without the variable the lightweight fixture runs instead.

## Versioned consent copy from the December 26 preview

All three optional, initially unchecked boxes use the following main line.

> Yes, I'd like to receive follow-up resources, wellness tips, and occasional product recommendations from 10:10 and Healthy by email.

| Version | Page | Sub-line |
| --- | --- | --- |
| quiz-marketing-v1 | /start | Not required to get your recommendation. You can unsubscribe at any time. |
| guide-marketing-v1 | /electrolytes | Not required to get the guide. You can unsubscribe at any time. |
| ebook-marketing-v1 | /ebook | Not required to get the e-book. You can unsubscribe at any time. |

Keep the monthly Wellness Letter separate. Version future material wording changes. A 202 acknowledges receipt only. Preserve individual UTM fields while removing query strings and fragments from landing_page and referrer. Ensure the backup CRM has no independent path to marketing consent. If enabling the feature without a valid approved base URL, fail the build before publishing. Keep the default flag off until cutover.
