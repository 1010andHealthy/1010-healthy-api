# Consent-aware Kit enrollment (staged rollout)
 
This is a **disabled-by-default one-shot Railway job**, independent of checkout and website forms. It must not be put on a production schedule before review. No changes to checkout, payment fulfillment, existing newsletter form, or guide delivery.

## Prerequisites and rollout
1. Review SQL function migration in `migrations/kit_enrollment_candidates.sql`. Run in a nonproduction Supabase environment first; confirm only service_role has execute access and candidate results match expected fixtures. Apply to production only after approval.
2. Configure the existing server-side Supabase URL and service-role secret and `KIT_API_KEY` (Kit V4 API key, **not** the ChatGPT connector OAuth token). Store in Railway secrets, never frontend or source control.
3. Set `KIT_ENROLLMENT_SINCE` to the explicitly approved go-live timestamp (ISO UTC). Do not use a historical date without separate approval. Set `KIT_MAX2O_PRODUCT_IDS` to verified exact Stripe product IDs, comma separated; an empty list disables purchase eligibility. Do not guess from product display names.
4. Run `node --test test/kit-enrollment.test.js`. With `KIT_ENROLLMENT_ENABLED` absent or false, run `node kit-enrollment.js`. Dry run performs read-only checks and prints aggregate counts (no email addresses).
5. Review the independently created Kit drafts: Electrolyte guide automation 2508157 and Max2O customer care automation 2508159. Confirm existing legacy Rules do not also consume these source tags. Publish only after the migration, credentials, dry run, and a controlled owner test are verified. Confirm both automations have the expected consent condition; leave legacy and newsletter rules unchanged. Do not manually add source tags or verified-consent tag outside the vetted integration.
6. After approval, schedule the one-shot job separately on Railway, initially once daily, and explicitly set `KIT_ENROLLMENT_ENABLED=true`. Review aggregate results and failure logs; disable immediately if unexpected behavior. Existing source tags are never removed/reapplied; a prior tag is treated as already handled (manual review if added before publication). Kit tagging is not an acknowledgement of delivery.
 
## Policy
- Source evidence for the education journey: recorded electrolyte guide download after the configured start, explicit electrolyte-form consent timestamp no later than download, no contradictory CRM flag. Historical backfill is not enabled by default.
- Verified customer care requires a recorded paid checkout with a line item carrying a verified Stripe Max2O product ID, and explicit direct consent recorded before purchase. Checkout alone never qualifies. An ambiguous purchase or missing line item does not qualify.
- An explicit positive record is required. Conflicting or missing consent, legacy vendor source, and audit records fail closed. Conflicts require human reconciliation.
- Kit exact-email lookup across all states; check direct subscriber status before writes. If missing, inactive, cancelled, bounced, or complained, **do not create or reactivate**. New guide leads that do not yet exist as active Kit subscribers need a dedicated confirmed opt-in form added to the existing Sintra flow. Preserve the guide URL and existing CRM submission; independently test confirmation before enabling. Do not reuse unrelated event/newsletter forms.
- Apply verified consent tag first, then journey trigger tag. The Kit automation additionally checks that consent tag. The worker rechecks CRM candidate eligibility and Kit state before triggering. Source tag presence and in-run dedupe guard repeat sends. One-shot job stops on errors and can retry safely; avoid concurrent jobs.
- This initial bridge does not implement full bidirectional unsubscribe synchronization. Kit cancellation blocks enrollment even if CRM flags are stale; no manual source tag updates should be made. Ongoing unsubscribe webhooks and consent revocation sync remain follow-up work.
- No live sends or live Kit API tests have occurred from this branch. The SQL query was exercised read-only against the current CRM and correctly returned two genuine historical guide candidates using a historical test cutoff; no production migration has been applied.

## References
- https://developers.kit.com/api-reference/subscribers/list-subscribers
- https://developers.kit.com/api-reference/subscribers/get-a-subscriber
- https://developers.kit.com/api-reference/tags/tag-a-subscriber
- https://developers.kit.com/api-reference/eventual-consistency
