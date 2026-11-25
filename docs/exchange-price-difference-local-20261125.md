# Exchange price-difference local acceptance

Date: 25 November 2026 (Asia/Kolkata). Base: `5582acf1fe49fd2a5efd756f748d6c3ccd7404a4`. Local branch: `fix/exchange-price-difference-20261116`.

The Owner's current instruction authorizes local +Rs.30 collection / -Rs.30 refund verification while real payment, refund and tax posting remain closed. This supersedes the prior local report's pending directional rule only for this synthetic implementation. No tax/journal or provider behavior is inferred.

## Implementation

Replacement customer-price differences are frozen separately from the original order: sum of selected quantity multiplied by target unit price minus saved source unit price, calculated in integer paise. Positive means collect, negative means refund. Target Vendor-base mapping must still equal the saved base; ambiguous Vendor settlement repricing remains blocked. Target ID, SKU, customer price and Vendor base are revalidated at approval/dispatch; no silent repricing.

The only new financial action is `SIMULATE_PRICE_DIFFERENCE`, Admin-only, exact amount, one pending intent, one audit event under row lock/version/idempotency controls. Positive simulation is required before pickup; negative simulation becomes available after replacement delivery and is required before Customer completion. These are local workflow timings, not authorization for real monetary posting. No payment/refund/tax provider or original settlement writer is imported or invoked.

Simulation requires development runtime, explicit `LOCAL_EXCHANGE_PRICE_DIFFERENCE=synthetic-v1`, loopback PostgreSQL, and a `difference_exchange_<digits>` database. Production runtime, missing flags, hosted/shared targets fail closed. All transitions of a synthetic price-difference record fail closed when this mode is unavailable. The UI distinguishes simulation and real execution, shows the signed quote before consent, and keeps courier charges separate.

Cancellation is deliberately bounded: ordering Customer/Admin, REQUESTED or APPROVED, before pickup booking and before any recorded courier payment. Pending difference becomes VOIDED; a simulated collection becomes SIMULATED_REVERSED. No replacement stock was reserved or dispatched, so no stock reversal is performed. After pickup booking, or where a courier receipt exists, separate courier/goods/refund review is required. No automatic post-dispatch cancellation rule is invented.

## Local verification

Environment: installed Node 24.15.0 / PostgreSQL 16.13; disposable loopback DB `127.0.0.1:55499/difference_exchange_20261116`; actual Chromium browser at `http://127.0.0.1:4202/exchanges`; normal synthetic Customer/Admin authentication. Existing same-drive dependencies, no downloads or hosted credentials. Fixture seams only: generated PostgreSQL client/loopback Prisma adapter and remote font omission. The preserved run began 16 November; browser completion and final checks resumed 25 November. Evidence timestamps are retained, not rewritten.

- Browser +30: saved M Rs.290 -> L Rs.320; separate simulated collection, approval, pickup, QC/restock M, dispatch L, tracking, delivery and Customer completion PASS.
- Browser -30: saved M Rs.290 -> L Rs.260; separate simulated refund after delivery, then Customer completion PASS.
- Browser pending +30 cancellation: VOIDED, no courier booking/payment or stock dispatch PASS.
- 25 real local API/PostgreSQL integration assertions PASS: concurrent request/collection/refund/cancellation each commits once; duplicate keys and fresh-key replay rejected; exact amount/role/ownership/stage controls; real monetary/tax actions unsupported; cancellation preserves stock; early refund and unresolved completion blocked.
- Final focused tests: 90 PASS, 0 FAIL, including original commercial/payout/workflow/variant regressions and local-mode negative cases. Full TypeScript and diff check results are in the sanitized receipt.
- Original orders/items/commercial snapshots/wallet/ledger are deep-equal and SHA-256 equal before/after. No repricing of the original sale.
- QC PASS returned source M independently; dispatched target L independently. Separate concurrent refund control used QC quarantine. See stock readback, not only browser labels.
- Cleanup: exact five captured exchanges and 37 events removed; nine unrelated synthetic source orders preserved until disposal; owned DB dropped, PG stopped, owned app stopped. Evidence remains local.

## Files and migration

`lib/exchange-workflow.ts`, `lib/exchange-variants.ts`, `lib/exchanges.ts`, new `lib/exchange-local-mode.ts`, `app/api/exchanges/route.ts`, `app/exchanges/page.tsx`, `components/exchanges/ExchangeCard.tsx`, new `tests/lib/exchange-price-difference.test.ts`, new `prisma/manual/exchange-cancellation.postgresql.sql`, and this report. Exact diff and hashes are in the task receipt.

The new additive PostgreSQL migration adds CANCELLED to the existing status CHECK only. It was applied solely to the disposable fixture. It does not modify the frozen original exchange migration or approved barcode export. A future hosted rollout needs separate target/backup/migration approval; there is no runtime DDL. Roll back app to the base candidate with admission closed; retain the additive CHECK so CANCELLED audit rows remain valid. Do not remove CANCELLED from the CHECK while such records exist or delete audit records to force rollback. No destructive DB rollback is authorized.

Approved barcode SQL export remains SHA-256 `a33d052566762811e2889a9556865a681c8b930168faf833ad7201ceafd94af6`; original exchange migration remains `b20a4feb51af6c5a28baca3da822d0038b0d485179d4410307fe4e384b8e72f8`.

## Pending

Real provider collection/refund, idempotent provider reconciliation, failures/chargebacks and authenticated callbacks; Finance tax/credit-note/journal/Vendor settlement mapping; courier/goods reconciliation for cancellation after booking or physical movement. These remain disabled or blocked. Cross-product substitution and repeat exchange of the same source order are outside this scope. Deployed acceptance PENDING; #5B HOLD. No paid resources, cloud deployments or Production access.

Evidence: sibling `work/price-difference-20261116/` contains receipt, candidate patch, source/fixture hashes, unit/integration outputs, browser DOM/screenshots, immutable before/after snapshot digests and cleanup confirmation.
