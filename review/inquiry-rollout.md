# 10:10 and Healthy inquiry inbox

This is a disabled review build. It does not migrate customer history. Never attach unverified names or phone numbers to existing customer profiles based on a matching email. A service request is separate from a subscription, SMS marketing, or a paid order. Both quizzes only record a lead. They do not generate any automatic outbound contact. Never use the inbox as a marketing export.

## Preview integration

Keep the default build off. Intercept all requests with synthetic data. POST JSON to /api/site-inquiry on the approved API origin. Use a fresh crypto.randomUUID() for a new submission. Keep the same UUID and body in memory across retries. A changed submission needs a new UUID. Do not persist a form body in localStorage or include it in analytics or logs.

All forms require request_id (UUID v4), form and first_name (1–80 characters). Optional channel is one of social, search, qr_code, email_newsletter, direct or other. Supply only a mapped channel. Do not send campaign text, raw URLs, tags, consent fields, notes or additional fields. Preserve separate first-party checkout attribution.

| Page | form | Other fields |
| --- | --- | --- |
| /start | start | email |
| /shop/quiz | shop-quiz | email |
| /contact | contact | email, optional US phone, topic (general, product, order, partnership, other), message (1–2000 characters) |
| Existing text-order inquiry only | order-text | US phone, optional email, fulfillment (shipping or local_delivery), items (1–99 objects with priceId and integer quantity 1–99) |

Do not add a new email gate to either quiz. Keep answers and recommendations in memory only. If the caller did not provide the required fields, skip lead capture and still show the recommendation. Keep the existing separate quiz consent request after a successful start submission and an explicit opt-in. Never infer consent. Keep marketing status separate in the UI. Never convert an inquiry into a payment, reservation, shipment or subscription. Preserve card checkout, and verify how the existing text order button hands off to the phone before changing it. Ask visitors to omit medical details and payment credentials from free text. The message field is private but does not automatically redact its contents.

Only HTTP 202 with status received acknowledges storage. A repeat gets the same response. Identical normalized payloads with new IDs within ten minutes share one row. Same ID with changed data returns 409. Disabled returns 404, unauthorized origin or test recipient 403, invalid body 400, excessive size 413, wrong content type 415, rate limits 429 and unavailable or ambiguous outcome 503. Keep failures visible and allow deliberate retry. Do not replay old browser queues, dual-write to the old CRM, or silently change submission paths on failure.

## Rehearsal and operations

Use a disposable database. Apply review/site-inquiries.sql once with an administrator. Enable CRM_INTAKE_ENABLED=true only in isolation. Configure exact CRM_TEST_EMAILS and CRM_TEST_PHONES as comma-separated entries, phones in +1 format, with server-only SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. Every submitted address and phone must match. No wildcard. No production cutover is possible without a separately reviewed public access policy. The database limits ten distinct submissions per form and email (phone if email absent) per rolling hour. Add upstream abuse protection before enabling public submissions.

Only authorized operators should read review/inquiry-queue.sql in a restricted database console. Use the returned id to inspect one request with a bound UUID. Handle data as untrusted plain text. Claim it with select private.move_inquiry($1,'new','working') and act only if true. Reply through the requested channel for the inquiry only. Verify identity before discussing existing orders. Use working to closed after resolution, working to new to release or closed to working to reopen. No customer notifications are sent by this code.

Optional separate private command node inquiry-digest.js checks aggregate counts only. It requires CRM_DIGEST_ENABLED=true, CRM_DIGEST_FROM, CRM_DIGEST_TO, CRM_TEST_EMAILS containing the single operator recipient, RESEND_API_KEY and database settings. Use a verified sender. Choose one scheduled run per Indiana morning after confirming the recipient. An empty queue sends nothing. A nonempty queue reports open counts, including those older than 24 hours. There is a date-based provider idempotency key. Review failures before retrying. No schedule is installed. Never share a public inbox URL or use this report for real-time order fulfillment.

For local validation install project dependencies and @electric-sql/pglite@0.6.4 in a disposable copy. Run npm test and node review/test-inquiries.mjs. The test binds loopback only, replaces remote writes with local PostgreSQL calls and uses synthetic records.

Before launch, approve access and retention for messages, order items and receipts. Verify operator access, alerts, opt-out handling, browser queue quarantine and mobile delivery. Reconcile both customer stores separately using reviewed identity evidence. Preserve historical data. Do not redirect the remaining download backups or retire the legacy CRM without checking their replacements. If paused, stop the digest and intake flags, keep a monitored alternate contact method visible and retain the private queue for follow-up.
