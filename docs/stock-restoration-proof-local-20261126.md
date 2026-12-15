# Stock restoration proof — local handoff, 26 November 2026

Base: `2039710f44ff1bac6e5e351e034155a9e875ee40`. Branch: `fix/stock-restoration-proof-20261126`. Candidate SHA, exact diff, source hashes and final run results are in the separate Codex workspace `work/stock-restoration-safety-20261126/receipt.json` and `release-handoff.md`.

## Behavior and proof boundary

- Every new COD or verified gateway stock sale inserts order/product/variant-specific `StockSaleEvidence` in the same transaction as inventory, variant and ORDER_PLACED movement writes. Failed sales roll back the evidence too. No legacy movement automatically mints proof on retry.
- Receipts aggregate identical order/product/variant units, including an explicit no-variant identity for single packs. Their quantities must match the saved order units and the linked movement's actual decrement. Physical stock shortage cannot create a misleading clamped sale movement; it fails the stock transaction. This does not introduce a new backorder fulfilment policy.
- Restoration locks the Order, verifies the complete sale and restoration journals, then locks Inventory and ProductVariant rows in deterministic order before any quantity write. It restores only committed sale quantity minus the sum of already journaled restorations. Movement, inventory, variant and restoration evidence commit together. Duplicate/concurrent calls observe the existing receipt and cannot add the quantity twice.
- Partial/missing/mismatched sale proof, foreign order/product/variant movements, unjournaled old restoration, excessive restoration history and inconsistent current stock go to `StockRestorationReconciliation` with zero restored quantity. There is no inferred backfill or automatic repair of old data. Pending reconciliation remains fail-closed until a separately reviewed resolution exists.
- A valid already-partially-restored journal admits only the remaining proven units. This does not add a customer-facing partial-return or financial settlement policy.
- A removed live variant retains its historical receipt identity; automatic restoration is blocked for review. The snapshot variant ID intentionally has no live-variant FK, matching the existing OrderItem identity model and avoiding an unrelated catalog-deletion restriction.
- Exchange stock has a separate lifecycle. Any original order with an ExchangeRequest is held for reconciliation rather than counting original-sale proof as permission to restock a variant already handled by exchange.
- A clean cancelled, unsold order may release a verified checkout reservation without increasing physical stock or inventing sale/restore movements. Its lack of committed sale proof is still recorded for reconciliation.
- Admin/Vendor status APIs return `stockRestoration` including outcome, zero/actual restored quantity and the reconciliation reason. No provider refund, fee/tax posting, order-item price, MRP, payout or saved commercial snapshot calculation was changed.

## Additive migrations — not hosted

Explicit files:

- `prisma/manual/stock-restoration-evidence.postgresql.sql`
- `prisma/manual/stock-restoration-evidence.sqlite.sql`

They create StockSaleEvidence, StockRestoreEvidence and StockRestorationReconciliation. Existing Order/Product/Inventory/ProductVariant/StockMovement and ExchangeRequest schema are prerequisites. PostgreSQL revokes PUBLIC and existing anon/authenticated table privileges and enables RLS; the real server role ownership/grants/RLS contract remains a hosted prerequisite. SQLite fixtures apply the separate explicit SQLite SQL.

There is no request-time creation or automatic migration/backfill of these tables. Apply the reviewed additive migration under separate approval before admitting the new stock-writing code. Do not replay the parent initial payment migration against existing tables. Preserve the separate approved barcode SQL export/hash condition.

## Verification

On disposable PostgreSQL 16.13: 29 inherited payment scenarios and 15 restoration scenarios pass, covering rollback at inventory 10 / variant 0 / sale movements 0; full and prior partial restoration; concurrent duplicates; missing/partial/foreign proof; removed variants; ambiguous/excess old restoration; timeout rollback and retry; single packs; grouped/multiple-product units; unsold reservation release; exchange ambiguity; and direct-client privilege denial. Original saved financial/item snapshots match before/after.

Focused API/SQLite regressions: 24 pass. Full TypeScript and diff checks pass. Final candidate-bound runs and checksums are recorded separately; local tooling uses existing cached dependencies, fresh exact-schema client artifacts from the previous review and the documented external Windows Prisma launcher/datasource adapter. No shared generated client is overwritten or paid installation performed.

## Rollout/rollback limits

Local P1 closure does not mean deployed acceptance. No Staging/Production operation, provider request, real refund, paid resource or deployment was performed. #5B HOLD remains.

For a later rollout, verify target identity, backup/restore, exact migration bytes and server role grants before admission. Keep historic ambiguous records pending. App rollback must first close stock writes and retain all new receipts; do not expose the previous unsafe restoration handler or drop proof tables once records exist. Resolution tooling, hosted role/inherited-access evidence and real provider/Finance/deployed acceptance remain separately gated.
