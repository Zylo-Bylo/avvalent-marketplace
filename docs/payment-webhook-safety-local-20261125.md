# Local payment/webhook safety handoff — 25 November 2026

Base: `53953041835747472bc72e80f8c5a2ceff2433b0`. Branch: `fix/payment-webhook-safety-20261125`. Final candidate SHA, exact diff, source hashes and measured results are in `work/payment-webhook-safety-20261125/receipt.json` and `release-handoff.md` in the Codex workspace. No hosted migration, provider transaction, paid resource or deployment is included. #5B HOLD remains.

## Behavior

- Online checkout creates an immutable local attempt and per-order amount binding, then persists the returned provider order/session identity before returning checkout to the browser. Currency is explicitly INR, matching current checkout support. Stripe line items charge the server-saved order totals, including saved delivery/packaging; client prices and provider metadata never replace these totals.
- Razorpay confirmation fetches the captured payment and checks its exact payment/order IDs. Stripe confirmation retrieves the exact saved session with expanded succeeded PaymentIntent, matching received amount and currency. Both require a signed-in owner and the exact complete order group.
- Webhooks verify the raw body before processing. Stripe uses SDK signature/timestamp verification; Razorpay and its callback use timing-safe HMAC comparison. Provider event IDs and canonical non-secret fingerprints identify replays/conflicts.
- Stripe intent failure/cancellation metadata alone cannot cancel an order: the persisted Checkout session is retrieved and its actual intent ID, total and currency must match. Lookups have bounded timeouts; failures leave state unchanged for retry.
- A single database transaction owns the provider/attempt, sorted Order, reservation, Inventory and variant locks. Payment status, saved payment ID, event receipt, reservation conversion, product/variant stock and movement records commit together. A second payment ID for one attempt is reconciliation; reusing one payment ID across attempts cannot commit.
- Stock conversion requires the actual unexpired reservation and enough product/variant stock. Missing/expired reservations never fall back to decrementing the item quantity. Comparisons use the database UTC clock, consistent with Prisma's timestamp-without-timezone convention. Stock movements retain each owning order ID.
- Failed/cancelled/expired attempts release reservations once and cancel only pending orders. Signed failure/expiry events and the existing lazy reservation sweeper are supported; no new scheduler was provisioned. A failure after confirmed payment does not restore sold stock automatically.
- Late success after cancellation/expiry or inconsistent stock is durably recorded in reconciliation without fulfilling, reviving or automatically refunding the order. Unknown provider IDs are quarantined separately, with no metadata-to-order fallback. An early event prevents automatic rebinding; provider-order advisory locks serialize binding against event ingestion. No automatic create retry is performed after timeout/ambiguous creation.
- Notifications are best effort after the committed winning confirmation, not part of the financial transaction. They cannot cause a second stock conversion. Durable email delivery is not claimed.
- Obsolete unbound `/api/create-order` and `/api/verify-payment` endpoints return 410. No application callers were found; the authenticated saved-order routes remain the supported flow.
- Refund records retain existing accounting/status semantics. Admin/customer labels and Admin API evidence explicitly distinguish local entries from unverified provider transfers. No actual gateway refund API or new tax/settlement formula was added.

## Explicit PostgreSQL migration

`prisma/manual/payment-safety.postgresql.sql` creates PaymentAttempt, PaymentOrderBinding, PaymentEvent, PaymentReconciliation and PaymentUnmatchedEvent, their constraints/indexes and foreign keys. There is no request-time creation of these tables. PUBLIC access is revoked and RLS is enabled without public policies. A separately approved hosted rollout must verify that the actual server-only runtime role owns these tables or has reviewed grants/RLS access; no client/anonymous policies should be added merely to make requests pass.

This new transition requires PostgreSQL transaction/advisory/row locks. SQLite online payments are not certified and must fail closed; synthetic PostgreSQL is the verified target. Pre-existing online orders lack the new binding and require reconciliation, not inferred backfill. The existing approved barcode SQL export/hash `a33d052566762811e2889a9556865a681c8b930168faf833ad7201ceafd94af6` remains a separate release prerequisite; do not substitute a differently encoded migration file or replay SQLite history.

## Reproducing the tests

Committed harness: `tests/integration/payment-safety.postgres.test.mjs`, opt-in (not included by the default TypeScript Vitest glob). The bounded workspace runner is `work/payment-webhook-safety-20261125/run.mjs`; it invokes the committed harness through a wrapper and strips inherited provider/DB credentials. The exact fixture target is `127.0.0.1:55503/payment_safety_20261125`, a synthetic-only PostgreSQL 16 cluster. Do not point this harness at hosted/shared data: it truncates its dedicated fixture schema.

Explicit test inputs: `PAYMENT_SAFETY_LOCAL_TEST=20261125`, `PAYMENT_FIXTURE_PACKAGE` pointing to the already generated local PostgreSQL fixture-client package, and `PAYMENT_TEST_EVIDENCE` pointing to a task-owned output path. Provider keys are synthetic. Stripe SDK signature verification is real local cryptography; all provider retrievals and Razorpay HTTP calls are mocked. Unexpected non-loopback socket destinations are rejected by the harness.

Cases include signed invalid requests, saved amount/currency/group/owner mismatches, callback/webhook orderings, concurrent/replayed events, payment reuse, failure/cancellation/expiry, UTC expiry versus payment races, unbound/late-success quarantine, wrong Stripe intent metadata, provider timeouts, database statement-timeout rollback and retry after a lost response. Timeout limits are not relaxed to pass contention: transient transaction-start failures are surfaced for explicit same-event retry. Original financial snapshots/items are hashed before and after.

Focused regressions: `tests/api/order-create-route.test.ts`, `tests/lib/inventory-checkout-performance.test.ts`, `tests/lib/refund-amount-display.test.tsx`. Full TypeScript and diff checks accompany the final receipt. UI changes are text/metadata only; React skill review found no new hooks, dependencies, rendering waterfalls or interactive accessibility controls.

## Rollout and rollback (not authorized/executed)

1. Keep deployed payment routes quarantined until exact candidate, test account/mode, DB binding, protected hostnames, runtime permissions and backup/restore gates are verified.
2. Review/apply the exact new PostgreSQL migration under separate approval. Preserve the prior barcode migration/export condition independently.
3. Review provider sandbox webhook subscriptions: Stripe checkout.session.completed, checkout.session.async_payment_succeeded, checkout.session.async_payment_failed, checkout.session.expired, payment_intent.payment_failed and payment_intent.canceled; Razorpay payment.captured, order.paid and payment.failed. Real delivery, account/mode binding and provider permissions remain unverified here.
4. Execute separately approved sandbox-only tests before live admission. Actual bank refunds, provider/courier reconciliation, Finance/tax posting, courier API integration and deployed acceptance remain PENDING.
5. On an issue, close payment admission first and preserve receipts/stock/snapshots. App rollback must retain quarantine; do not expose the prior unsafe payment handlers. Do not automatically reverse stock or refund money.
6. Retain the new tables when payment records exist. Dropping them destroys replay/reconciliation evidence and is a separate reviewed data-loss decision, never an automatic down migration. Local disposable test cleanup drops only its verified database and stops its task-owned cluster.

Official event references: [Stripe](https://docs.stripe.com/api/events/types), [Razorpay](https://razorpay.com/docs/webhooks/payments/). These establish event contracts, not live integration acceptance.
