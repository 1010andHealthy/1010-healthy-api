# Private help request rehearsal

This is a temporary contract test. It never uses production data. It cannot deliver messages, collect leads, or process payments. The database is in memory and disappears on restart. The operator exercise runs locally in a test process. No remote read or update route exists. Do not point the customer website at it.

## Deployment after approval only

Use the existing consent-check-20261224 staging project and staging environment. Create a separate service with the repository root as build context and explicitly select review/help-stage.Dockerfile. Do not use the normal server, start command, build pipeline, shared variables, mounted storage or production database. Confirm the budget and time limit before deploying and stop the service after testing. Use one instance. No keys required. The build needs only Express and PGlite. Check GET /health for synthetic-only. With HELP_TEST_ORIGIN absent, ready must be false and all inquiry posts blocked.

Use a newly verified, separate HTTPS test site only. Set HELP_TEST_ORIGIN to its exact origin without trailing slash. Never use the published Sintra alias, the root domain, or www. The origin check is a browser restriction, not authentication. Use only synthetic input. Do not enable the consent flag. No production credentials or external services are needed.

POST /api/site-inquiry accepts a fresh UUID v4 request_id plus exactly these fields

    {"form":"contact","first_name":"Demo","email":"help@example.org","topic":"product","message":"Please help me choose.","channel":"direct"}

Omit phone. Only HTTP 202 with status received indicates a simulated receipt. Never show customers a success screen on this host. Reuse the same ID when retrying. Confirm the two live hosts and apex cannot submit. Verify no requests to analytics, production, Kit, Stripe, email or legacy CRM. Provision no public operator dashboard.

## Local rehearsal

In a disposable checkout install project dependencies plus @electric-sql/pglite@0.6.4. Run node review/test-help-stage.mjs. This exercises the browser helper, local HTTP server, private PostgreSQL queue and mock summary. Run node review/test-inquiries.mjs for the real Express intake with mock remote persistence, then npm test. No real notification is delivered. Live operator access, alert delivery, retention, hosted CORS and the actual Sintra form require separate verification.
