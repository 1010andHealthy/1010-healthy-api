# Private inquiry operations • review only

This is the database layer for a future operator dashboard. No public API, operator account, real message, login or scheduled delivery is created. Apply only in a disposable database after site-inquiries.sql. Do not run the mock auth setup in a hosted project. Use the original trusted database owner for installation. Keep private and inquiry_ops outside exposed schemas. Confirm schema ownership and grants on staging before a cutover.

## Access

The operator register starts empty. A trusted administrator must verify a specific account, require MFA and explicitly enable its immutable Auth user ID. Use a verified session with the authenticated role and aal2. No email matching, marketing tags, purchase history or user-editable profile fields grant access. A future gateway must verify sessions and propagate trusted claims with the authenticated database role. Never accept claims from request bodies or put a service key in a browser. No public route is approved here.

## Workflow

- queue(false) lists open contact IDs, topic, state, time and whether the caller owns each item. The request_id in this view is the internal inquiry ID, distinct from the browser retry UUID. queue(true) lists closed items. Ordinary quiz and retired order-text records are excluded.
- act(id,'claim') takes a new item. Only its owner can use view to read the message and contact fields. Display all returned text as untrusted plain text. Viewing records an access event.
- release returns an item to new. close removes it from the open list. reopen takes a closed item back into working. recover transfers a working item only if its owner is disabled or removed. Use explicit administrator revocation for offboarding and terminate the old session.
- A null result means the operation was unavailable. Refresh the list and do not infer success. An authorization error requires valid access. Never contact someone on the strength of a stale list.
- history(id) returns event, time and whether the caller performed it. The private audit table retains the operator UUID, with no copy of the customer message. It records workflow changes and views, not proof of a reply. A response to a question gives no marketing permission.

## Installation and testing

The migration replaces the earlier private.move_inquiry helper. Before installation, inspect the count of working requests. Existing unassigned working items cause a transactional failure. Resolve ownership deliberately before retrying. After installation follow this guide instead of the earlier manual move instructions. The audit foreign key intentionally restricts deletion. Define retention and an authorized erasure procedure before accepting real data.

Run node review/test-operator.mjs in a disposable checkout with PGlite 0.6.4. It uses fake Auth functions and synthetic identities only. Run node review/check-release.mjs for the wider local suite. Live acceptance still requires a separate staging gateway, MFA login, rejected non-operators, simultaneous claims, logout, revocation, device testing and verified alert delivery. Do not grant access, enable notifications or migrate production data through this review.
