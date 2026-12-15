# Payment review fixes — local verification, 26 November 2026

Base candidate: `0517daba7036a84e8df12155123c58a7bf9407cc`.

## Five findings addressed

1. SQLite checkout expiry no longer executes PostgreSQL `AT TIME ZONE` or `FOR UPDATE`. SQLite takes a writer lock before reading order/stock, and expiry handles ISO-text and millisecond dates. SQLite COD and stock restoration were exercised against an actual disposable SQLite database. This does not certify SQLite online gateway acceptance.
2. COD sales, cancellation/return stock restoration, manual inventory adjustment and inventory settings serialize on the same inventory rows used by payment acceptance. Product, inventory, variant and movement writes are transactional. Order locks plus saved movement evidence make COD sale/restoration retries no-ops. Variant failure rolls back prior inventory/product/movement changes. Missing/mismatched variants fail rather than silently partially applying stock.
3. The explicit, not-yet-hosted payment migration revokes all table privileges from PUBLIC and existing `anon`/`authenticated` roles. A disposable PostgreSQL test installs permissive default grants before applying the migration and checks all seven table privileges on all five tables for both roles. This does not prove hosted inherited-role boundaries or live runtime grants.
4. Late-success reconciliation stores observed payment ID, state, amount in minor units and currency along with provider/event/attempt/reason. A cancelled-then-paid test verifies these fields and no fulfilment.
5. Payment stock conversion checks `clock_timestamp()` after acquiring inventory and variant locks. A real PostgreSQL test blocks on a variant lock until after expiry and verifies reconciliation without sale.

## Verification

- Focused regressions + real SQLite fixtures: 17/17 PASS in four files.
- Real disposable PostgreSQL: 29/29 PASS, including 153 recorded checks plus Vitest expectations for the new receipt/grants/rollback cases.
- Full TypeScript: PASS. `git diff --check`: PASS.
- Original saved financial/order-item snapshots have identical before/after SHA-256 in the receipt.
- Actual provider requests: 0. Retrievals mocked, signature cryptography local.
- PostgreSQL runtime available here was embedded 19.0 beta package (server reports 19.0), not the hosted 17.6 or earlier 16.13. Stable-version and hosted acceptance remain pending. No new dependency was added to package.json or its lockfile.
- Disposable PostgreSQL test database dropped and task server stopped. SQLite fixture directory removed by test cleanup. Generated fixture client and node_modules excluded from the commit/delivery.

## Release boundaries

No provider transaction/refund, shared database access, hosted migration, remote push, deployment, or paid resource was performed. #5B HOLD remains. Provider/Finance, actual refund/courier APIs and deployed acceptance remain pending.

The changed `prisma/manual/payment-safety.postgresql.sql` is the explicit initial payment migration. Do not replay it against an existing installation. Existing payment tables would require a separately reviewed additive migration for the new evidence columns and grants. Do not replace the separately approved barcode migration/hash.

## Reproduce

Run the focused Vitest files `tests/api/order-create-route.test.ts`, `tests/lib/inventory-checkout-performance.test.ts`, `tests/lib/refund-amount-display.test.tsx`, and `tests/lib/payment-stock-sqlite.test.ts`; the SQLite test creates and removes its own synthetic database.

The PostgreSQL harness remains opt-in `.mjs`. Generate a PostgreSQL fixture client from the project schema with client output `../../fixture-client`, provision only `127.0.0.1:55503/payment_safety_20261125` with the fixture schema and explicit payment migration, and enable `PAYMENT_SAFETY_LOCAL_TEST=20261125`, `PAYMENT_FIXTURE_PACKAGE=<repo>/package.json`, `PAYMENT_TEST_EVIDENCE=<owned receipt path>`. Include the `.mjs` test explicitly in an isolated Vitest config. The harness truncates its dedicated synthetic schema. Never target shared/live data.
