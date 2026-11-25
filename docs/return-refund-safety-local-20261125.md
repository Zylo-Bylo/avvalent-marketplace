# Return/refund safety — local closure handoff

25 November 2026, Asia/Kolkata. Base: `0166c250e29cc0d420dd426ac3f0d0c5fec405dd`. Branch: `fix/return-refund-safety-20261125`. The final candidate SHA and source hashes are recorded in the sibling task receipt.

**LOCAL PASS for all three requested fixes. Provider/Finance PENDING. Deployment PENDING. #5B HOLD.** This is scoped technical closure, not full-system/provider acceptance.

## Closure of consolidated-review blockers

| Blocker | Change | Verification |
|---|---|---|
| L1: Return GET schema DDL | Customer return GET and Admin refund GET perform reads only. Runtime ReturnRefundRequest bootstrap is replaced by a read-only compatibility check. Return POST invokes trust snapshot reads with initialization disabled. Schema prerequisites are a separate explicit PostgreSQL migration; missing schema returns 503 / RETURN_MIGRATION_REQUIRED. | Before migration, GET returned migration-required and left schema unchanged. After explicit migration, both GETs ran inside real SET TRANSACTION READ ONLY transactions. Public column/index snapshots remained identical. Admin financial responses are private/no-store. |
| L2: Customer-price fallback for missing Vendor entitlement | Shared savedVendorAmount accepts only a finite nonnegative saved payout, or a saved Vendor base if payout is absent. Missing/invalid values and empty/invalid quantities block payout/refund calculations before financial writes. Customer price is never a substitute. All three legacy payout fallback expressions are removed. | Missing, invalid, zero and payout-versus-base unit checks; missing payout before ledger/DDL writes; PostgreSQL refusal with no status/receipt/adjustment/wallet change. API returns null/MISSING/blocked and UI renders Not available. Valid zero renders Rs. 0.00 and commits a zero-amount operation once. |
| L3: Duplicate concurrent refund adjustment | Server derives the operation identity from the stored return ID. Return/order/Vendor/wallet locks serialize the transition; receipt primary/unique keys and the ledger unique index guard persistence. Status, adjustment, ledger, wallet and receipt commit in one PostgreSQL transaction. Unkeyed standalone applyRefundAdjustment is retired and fails closed. | Two concurrent requests produced one commit and one replay, one adjustment, one ledger debit and one receipt. Replays do not update wallet again. A conflicting reference is rejected. Real SQL timeout after partial writes rolled everything back. Retry after rollback committed once; discarded successful response followed by retry returned the existing receipt. |

## Exact behavior and boundaries

The current legacy whole-return amount formula is retained: sum saved payout/base multiplied by saved quantity. No new fee, commission deduction, delivery allocation, packaging rule or tax calculation is introduced. Explicit payout zero takes precedence over a nonzero base/customer price. Invalid existing saved values do not silently fall through to another field.

Commercial-policy orders still refuse REFUND_PENDING/REFUNDED posting pending reviewed Finance mapping. Existing commercial payout/snapshot consistency checks remain in force. Customer sale amount, order-item prices/quantities, commercial snapshots and catalog stock are preserved. Legacy lifecycle status/statusNote and the approved refund bookkeeping rows change as intended.

A committed receipt is immutable and bound to return/order/Vendor/amount/reference. Same return + same reference replays the result. Changed reference/terminal transition requires reconciliation. A historical REFUNDED row or old adjustment/REFUND_DEBIT without the corresponding operation receipt does not get backfilled or reposted; execution stops for reconciliation. Rejected records cannot silently reopen. No automatic retries are performed.

The transaction is bounded (maximum wait 5 seconds, execution 10 seconds). Unknown transaction/transport outcome returns a sanitized 503 directing the caller to reload/retry the same return and reference. The tests injected PostgreSQL statement timeout at wallet update, then separately simulated a lost post-commit response by discarding it. They do not claim a real provider/bank refund or physical network-failure experiment.

Wallet rebuilding can use the same transaction client and does no runtime schema initialization on the atomic refund path. The existing aggregate/ledger formulas, including their existing balance handling, are reused. Other unrelated legacy trust/payout schema initialization paths are outside this change; there is no global read-only or financial kill-switch claim.

## Targeted evidence

- **28 focused tests PASS, 0 FAIL**: saved Vendor amount, zero/missing display, commercial payout and policy refund guards. UI checks are static rendering assertions, not a new browser acceptance run.
- **5 disposable PostgreSQL scenarios / 43 assertions PASS**: migration-required/read-only GET and unchanged schema; concurrency/replay/reference conflict; SQL timeout rollback and lost-response retry; zero/policy/historical-record boundaries; missing amount/Admin authorization. No previously passing unrelated catalog/exchange suites were repeated.
- Full TypeScript: `tsc --noEmit --incremental false`, exit 0. `git diff --check`, exit 0.
- Saved Order financial fields/commercial snapshots/OrderItems have equal before/after digests. Catalog Product/Variant/Inventory/StockMovement rows remain unchanged. Wallet/ledger changes are the intended scoped financial bookkeeping, not described as unchanged.
- Existing Node 24.15.0/PostgreSQL 16.13; final target `127.0.0.1:55502/refund_safety_2026112502`. Synthetic users/orders only. A minimal allowlisted runner and fixed local Prisma client replace the real application datasource; no credential/cache retrieval or hosted access occurs.
- First failed integration output is preserved: Prisma adapter nested schema-error metadata required the existing robust missing-schema classifier. Corrected final v2 evidence is authoritative. Both disposable databases were cleaned and dropped; exact captured operation/adjustment/ledger IDs were used, stock/saved amounts checked, and the owned PG instance stopped.
- Evidence directory: sibling `work/return-refund-safety-20261125/`. Authoritative files: `final-focused-tests.json`, `integration-tests-v2.json`, `integration-evidence-v2.json`, `schema-evidence-v2.json`, TypeScript/diff result JSON and `cleanup-evidence.json`. Runner/tests are retained for reproduction.

## Separate migration — review before any hosted execution

New file: `prisma/manual/return-refund-safety.postgresql.sql`.

SHA-256: `58bfad43496696650fa9f443d1a396418b7a478098c8228858788d0ba63e1eaf`.

It is an explicit transactional PostgreSQL prerequisite, not called by application requests. It contains the existing ReturnRefundRequest definition and the seven trust definitions required by the return path: order_verification, dispatch_images, delivery_otp, open_box_verification, return_requests, return_evidence, risk_assessment. It creates the existing VendorLedger order/type unique index if absent and adds ReturnRefundOperation with return/order uniqueness, links to the adjustment/ledger and saved amount/reference. The new receipt table has RLS enabled and PUBLIC/anon/authenticated access revoked; a non-owner server role needs separately reviewed grants.

Existing base Order/Vendor/OrderItem/Wallet/Ledger/RefundAdjustment/Payout schema is a prerequisite. Incompatible existing tables or duplicate ledger data require review; there is no silent data repair or historic receipt backfill. Current hosted schema, role/grants and old refund data were not inspected. Do not replay SQLite migration history or execute this file on Staging/Production without target-specific approval, backup/restore and schema/constraint checks. The exact-byte export is included in the task package.

Approved barcode export remains unchanged at SHA-256 `a33d052566762811e2889a9556865a681c8b930168faf833ad7201ceafd94af6`. Prior commercial snapshot, exchange and cancellation migrations are unchanged.

## Updated release gates and rollback

The three local blockers from `work/consolidated-review-0166c25-20261125/release-handoff.md` are closed for this candidate within the evidence above. Previously verified catalog/pricing/exchange source is preserved except the explicitly affected payout/return files; selective new regressions bridge those changes. Formal provider/Finance acceptance is not inferred from local bookkeeping success.

Remaining: real payment/courier/provider reconciliation; applicable GST, credit-note/invoice/journal mapping and policy activation; actual hosted migration/role proof; fresh credential-free artifact and candidate -> digest -> immutable protected deployment identity; effective runtime DB/Storage binding, Production exclusion and separately approved deployed tests. Real provider cancellation/refund/tax posting was not run or newly authorized. No paid resource, remote push, deployment, Staging/Production migration or catalog write occurred.

For rollback, close **all return/refund route admission** first: the older base has the three known unsafe paths. Retain migration data/operation receipts and compatible constraints; do not drop receipts/columns or run the old unkeyed writer to compensate. A failed transaction requires no manual data cleanup. A committed operation is reconciled by its receipt. Any destructive database rollback, financial compensation or historical backfill is a separate reviewed decision.
