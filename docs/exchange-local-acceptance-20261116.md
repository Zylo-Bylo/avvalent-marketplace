# Exchange workflow — local acceptance, 16 November 2026

Base: `261309d01df5b682a019727a1badd88d9e66de69`. Branch: `fix/exchange-workflow-20261116`.

**LOCAL OPERATIONAL WORKFLOW PASS. DEPLOYED ACCEPTANCE PENDING. #5B HOLD.**

## Existing functionality and implementation

The base candidate had an authenticated saved-snapshot after-sale quote, including two courier legs and fault-based payer allocation. It did not have exchange request storage, approval, pickup, replacement dispatch/tracking or completion. Those missing operations are implemented here, using the existing commercial quote without repricing the original order.

The `/exchanges` page supports normal signed-in Customer, Admin and assigned approved Vendor sessions. Customer order detail links to it. Fresh database role/ownership checks protect every operation. Customer requests one or more units of the same saved product/variant, explicitly accepts displayed courier responsibility, and supplies a reason. Admin confirms the requested responsibility or rejects the request; there is no silent fault reclassification.

States:

```text
REQUESTED → APPROVED → PICKUP_BOOKED → PICKED_UP
→ REPLACEMENT_DISPATCHED → REPLACEMENT_DELIVERED → COMPLETED
```

Only Admin approves/rejects. Customer-choice requires an Admin-recorded verified two-leg payment receipt before pickup. Vendor-fault requires acknowledgement of Vendor courier responsibility. Assigned Vendor or Admin records carrier, separate pickup/replacement tracking and proof references. Ordering Customer confirms final receipt. Recording a receipt does not collect money; recording courier references does not invoke a courier provider.

Every successful operation appends a versioned ExchangeEvent. Row locks, version admission, unique order binding and unique event/request keys prevent duplicate/concurrent approvals and fulfillment. Replacement dispatch checks and decrements Product/Variant/Inventory atomically and creates a separate stock movement, with no link that changes original-order stock accounting. Failed dispatch rolls back all changes. Picked-up goods are recorded as quarantined and never automatically restocked.

Original order, OrderItem pricing fields, commercial snapshot, Wallet and Ledger are not written by this workflow. A saved non-secret source fingerprint is checked before transitions; unexpected original order changes stop progression. Exchange charges and receipts stay on separate exchange documents/events. Finance posting remains pending and does not re-open or reprice the original settlement.

## Actual browser acceptance

Actual in-app Chromium with DOM-driven form interactions; no API-only substitution for the main cases. Normal password login was used with synthetic Customer, Admin and assigned Vendor accounts. No synthetic-auth endpoint was introduced.

| Check | Customer-choice | Vendor-fault |
|---|---|---|
| Request, one unit from seven-unit delivered order | PASS | PASS |
| Reverse pickup + replacement delivery | ₹60 + ₹60, Customer ₹120 | ₹60 + ₹60, Vendor ₹120 |
| Original free delivery does not waive exchange charges | PASS | PASS |
| Admin approval | PASS | PASS |
| Charge prerequisite | Synthetic verified ₹120 receipt | Vendor acknowledgement |
| Pickup booking, distinct tracking, proof | PASS | PASS |
| Replacement dispatch, distinct tracking, proof | PASS | PASS |
| Customer receipt/completion | COMPLETED | COMPLETED |
| Reopen, persisted eight-event audit chain, IST timestamps | PASS | PASS |

Orders: `EX-CUSTOMER-CHOICE`, `EX-VENDOR-FAULT`.
Exchanges: `955fd27d-bc98-4254-bcde-454174883194`, `c5c6bb65-2df5-48d0-a21c-c3c09b6dd74c`.

Evidence directory: sibling `work/exchange-browser-20261116`.

- `browser-acceptance.json`, `final-readback.json`: both terminal cases, financial digests, stock and audit evidence.
- `final-browser-dom.txt`, `09-final-full-page.jpg`: final corrected browser reopen. Screenshots 01–05 preserve intermediate stages. Screenshot 06 precedes the timezone display correction; clipped captures 07/08 are not the primary evidence.
- `final-tests.json`: 84 focused tests PASS, 0 FAIL, across seven test files.
- `negative-checks.json`: 26 local live-API/PostgreSQL checks PASS. This is distinct from the browser cases.
- TypeScript: `tsc --noEmit --incremental false`, exit 0. Git diff whitespace check PASS.

Negative checks cover unauthenticated access, wrong Customer/Vendor, foreign Origin, missing consent, excess quantity, self-approval, dispatch before pickup, missing charge prerequisite, duplicate request, stale/concurrent approval, insufficient stock, concurrent/duplicate dispatch and non-Customer/repeated completion. Exactly one concurrent dispatch commits and decrements stock.

The two browser dispatches moved stock 20 → 18. A separate third order, `EX-NEGATIVE-CONTROL`, was used for concurrency/stock failure tests; one legitimate control dispatch moved 18 → 17. It was intentionally not a third completed browser acceptance case. Original order/financial digests remained equal throughout all three test cases.

## Issues found and corrected during verification

1. Next dev normalizes request.url to localhost but retains browser Host 127.0.0.1. The first request was blocked before any write. Same-origin validation now compares exact Origin protocol and HTTP authority, rejects foreign/missing origins and does not trust forwarded aliases. Negative tests retain CSRF rejection.
2. Cross-generated-client nested SQL fragment binding caused an empty displayed history despite persisted events. Scalar-bound authorized subquery now returns the actual audit chain; history was reopened without replaying actions.
3. Raw timestamptz conversion displayed an offset inconsistent with completion. Audit timestamps now serialize explicit UTC ISO strings and the UI renders both event/completion times in Asia/Kolkata.
4. Existing immutable dev-chunk headers served stale code on reload. Development now omits that static cache override; reviewed Production cache headers are unchanged. Final read-only reopen used a fresh loopback origin to avoid already-cached old chunks.
5. Windows cross-drive dependency resolution initially failed. Existing same-drive dependencies were reused; no package was installed/downloaded. Failed logs/cache remain preserved.

## Execution boundary and cleanup

Node 24.15.0; Next.js 16.2.4; disposable PostgreSQL 16.13, exact target `127.0.0.1:55497/exchange_accept_20261116`. Main browser actions ran on 127.0.0.1:4196; final corrected read-only reopen ran on 4197 against the same saved data. Fresh environment contained only synthetic local DB/JWT values and required OS variables; no provider credentials. Remote font download was removed in the fixture only. Source provenance identifies these limited test seams. Exchange/API/UI source was reused from the candidate.

RLS is enabled on new exchange tables, PUBLIC access revoked, and anon/authenticated direct-client privileges revoked when those roles exist. `access-evidence.json` proves an untrusted non-login local role could not read them; that role was removed. No direct-client RLS policy was added. Server-role access requires separate future review.

`cleanup-evidence.json`: captured three exchange IDs and 22 events removed; fresh reads found zero exchange rows and retained all three original synthetic orders until disposable DB disposal. Database absence and owned PostgreSQL stop verified. `app-cleanup.json` verifies the owned Next listener stopped. No paid resources, hosted calls, Staging/Production mutation or deployment occurred.

## Future release boundary

Exact new migration: `prisma/manual/exchange-workflow.postgresql.sql`; SHA-256 in the evidence receipt. It creates only the two exchange tables, constraints/indexes and their access controls. No runtime DDL was introduced. Prisma schema models preserve table visibility for future schema review. Do not run SQLite history/db-push against hosted PostgreSQL. Existing Order snapshot and approved barcode migration requirements remain in force.

For app rollback, close exchange write admission and return to the prior compatible app while retaining exchange documents/events, original snapshots and separate stock movements. Do not drop tables or delete audit history as an automatic rollback. Any committed stock compensation must use captured exchange/movement IDs and a separately reviewed adjustment; do not restore the original order as if the sale were cancelled.

This first workflow deliberately allows one exchange per original order, same-product/variant replacement only, manual receipt/carrier/proof recording, and quarantined returns. Additional exchanges, cancellations, product substitutions, external courier/payment APIs, automatic restocking, refunds and Finance/GST journal posting are not implemented or claimed verified. Current real product identity, effective policy activation, tariffs, Finance approvals and deployed migration/binding/browser acceptance remain separate pending gates.
