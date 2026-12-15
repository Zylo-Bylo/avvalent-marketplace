# M → L exchange — local implementation and acceptance

16 November 2026, Asia/Kolkata. Base `dfe397a113109c8a2af363e104ba5debddbc8b83`. Branch `fix/variant-exchange-20261116`.

**Same-price M → L local browser acceptance PASS. Price-difference financial rule PENDING; differences are explicitly blocked. DEPLOYED PENDING. #5B HOLD.**

## Previous evidence and missing behavior

The preserved `work/exchange-browser-20261116/receipt.json` and `report.md` explicitly covered same-product/same-variant replacement only. They did not prove M → L or QC-based restocking. This increment adds those missing capabilities; old evidence is preserved and is not relabelled as variant-exchange acceptance.

## Changes

- Customer selects a concrete replacement variant of the same product/vendor. The server freezes source M ID/label and replacement L ID/SKU/label, quantity and effective customer price separately from the original order snapshot.
- Missing, foreign-product/vendor, unavailable or over-quantity targets fail admission. Current stock and effective price are checked on request, approval and dispatch. A product-level quantity cannot substitute for unavailable L stock. Target SKU changes stop dispatch; action payloads cannot substitute a different variant after request.
- A missing variant price inherits the existing product price; zero remains zero. Customer-facing price is compared against the saved commercial snapshot, not a newly calculated original price. Different customer price or Vendor-base mapping is blocked for review. No collection, refund, fee adjustment or original-order repricing is inferred.
- New requests require explicit return QC after pickup and before replacement dispatch. QC PASS/RESTOCK increments only the returned source variant and its Product/Inventory totals. QC FAIL/QUARANTINE records disposition without adding saleable stock.
- QC decision, stock movement, exchange document and audit event commit atomically. Duplicate/concurrent QC cannot restock twice. Dispatch atomically decrements the frozen replacement variant and aggregate stock. Duplicate/concurrent dispatch cannot decrement twice. Original sale/settlement records are not used as compensating stock entries.
- Existing completed documents remain readable without backfill. Legacy documents without the new QC requirement retain their prior quarantine behavior. New same-variant requests also require QC; prior full-flow tests were updated for that stronger gate.

No schema migration is added: versioned optional fields fit the existing ExchangeRequest JSONB document. The reviewed exchange migration/access controls remain byte-identical. No runtime DDL, host setting, real catalog master or deployed configuration was changed.

## Actual browser cases

Actual in-app Chromium at `http://127.0.0.1:4200/exchanges`; normal synthetic Customer/Admin/assigned Vendor password sessions. Main cases used browser forms/buttons for request, approval, courier prerequisite, pickup, QC, L dispatch, tracking, replacement delivery and Customer completion.

| Case | Result |
|---|---|
| Same-price M → L, returned M QC PASS | COMPLETED; M 5 → 6, then L 5 → 4; aggregate 10 → 11 → 10 |
| M → L, returned M QC FAIL | COMPLETED; M remains 6, L 4 → 3; aggregate 10 → 9; returned unit quarantined |
| L unavailable | UI shows available 0 and disables Submit; direct API also rejects with no exchange writes |
| L ₹320 versus saved M ₹290 | +₹30 review message; browser/API blocked, no collection/repricing |
| L ₹260 versus saved M ₹290 | −₹30 review message; browser/API blocked, no refund/repricing |
| Duplicate browser request | Two tabs held the same eligible form; first created one record, stale second request was explicitly rejected |
| L price/stock changes after request | Approval/dispatch reject current mismatch; no fallback to M and no shipment movement |
| Concurrent QC / concurrent dispatch | Exactly one commit; source restock and replacement decrement each happen once |

Successful cases have nine audit events each, including RECORD_RETURN_QC. Source M and replacement L use different IDs/SKUs. L's stored price is NULL in the successful fixture and correctly inherits ₹290. ₹60 reverse + ₹60 replacement courier values are synthetic test inputs, not newly activated real tariffs. Customer-choice paid courier responsibility and Vendor-fault Vendor responsibility remain as previously implemented.

## Data integrity and tests

All six original Order rows (including commercial snapshots), OrderItems, VendorWallet and VendorLedger matched the before snapshot at every checkpoint. Before/after SHA-256:

`5202e4859373d448187ce2c4f2377d9638abd5e870e4ba1007618c57f83b074d`

The two browser cases ended at M=6/L=3 with three stock movements: one QC restock, two L dispatches. A separate `ML-NEGATIVE` concurrency control added one M once and dispatched one L once; final M=7/L=2, aggregate 9 and five movements. This control is not a third completed browser case. Sold-out and price-difference products remained unchanged and have no exchange rows.

- 71 focused tests PASS (16 variant-admission, 16 workflow/QC, 35 commercial-policy and 4 payout regression checks).
- 31 local live-API/PostgreSQL integration checks PASS, including forged target changes, wrong source ownership, duplicate requests/QC/dispatch, unauthorized or premature QC, price/stock drift, concurrent actions and no post-completion restock.
- TypeScript `tsc --noEmit --incremental false`: PASS. Git whitespace checks PASS.
- Prior unrelated catalog/upload/Admin/SKU acceptance and unchanged authentication/courier foundations were reused, not rerun as new claims.

Evidence lives in sibling `work/variant-exchange-20261116`: `acceptance.json`, per-phase PostgreSQL readbacks, `integration-checks.json`, `unit-tests.json`, `browser-completed-dom.txt`, and screenshots 01–08. Screenshot 04b is the settled duplicate error; 04 was captured while its request was still pending. Primary completed browser screenshot: `08-both-m-to-l-completed.jpg`.

## Environment, boundaries and cleanup

Existing Node 24.15.0, Next.js 16.2.4, PostgreSQL 16.13 and installed dependencies. Exact disposable DB: `127.0.0.1:55498/variant_exchange_20261116`. Existing same-drive dependencies were reused; no installation/download. Fixture seams: PostgreSQL-generated client/exact loopback adapter and removal of remote font loading. No synthetic-auth endpoint or exchange logic substitution was used. Runtime source hashes are compared against the final candidate in the evidence receipt.

Existing encrypted backups, earlier reports, frozen bundles, Staging and Production were untouched. New test data and account credentials were synthetic only. No real payment/courier provider was invoked.

Cleanup removed only captured three exchange IDs and 25 events, verified no exchange rows remained and retained all six original synthetic orders until disposable database disposal. Database absence, stopped owned PostgreSQL/Next services and no listeners are verified in the cleanup evidence. RLS remained enabled and PUBLIC table privileges absent.

## Remaining decisions and release conditions

**Price-difference rule is not approved:** who pays/absorbs a positive difference, whether/how a negative difference is refunded, the taxable amounts/credit-note treatment and corresponding separate exchange journals require Owner/Finance decisions. The implemented result is a tested safe stop, not a completed financial-difference workflow. Original snapshot protection is not waived for any later decision.

Real product/vendor identity, effective commercial policy/tariffs, manual payment-proof assurance, hosted migration/binding/protection and deployed acceptance remain separate pending gates. There is one exchange per original order and no cross-product substitution or actual payment/courier integration. No automatic QC reversal or post-completion restock is permitted.

Future rollback should close new exchange write admission and retain documents/events/snapshots. Existing QC additions and L removals require captured-ID stock reconciliation; never restore/cancel the original sale as an automatic compensation. No new SQL is required by this increment; exchange migration `b20a4feb51af6c5a28baca3da822d0038b0d485179d4410307fe4e384b8e72f8`, prior Order snapshot requirements and the approved `a33d…af6` barcode export remain unchanged. Do not replay SQLite history against PostgreSQL.
