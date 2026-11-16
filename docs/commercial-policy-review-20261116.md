# Toothpaste commercial policy — local review, 16 November 2026

Base candidate: `34fb4d22b1f3cdf47ffe54acc14f19e0f5ebe25e`.
Scope: local implementation and synthetic verification only. No deployed acceptance claim.

## Existing implementation versus this change

The existing marketplace calculator added commission, packaging and shipping to vendor base to form a floor customer price. Its payout was vendor base, without a second commission deduction, but without packaging. It did not represent the owner's fixed customer price/residual allocation, vendor-base free-delivery threshold or two-leg exchange charge. Checkout summed item prices; the payout executor used saved payout with truthy fallback (which lost explicit zero). Return refund posting supported full-order debit only; no exchange calculation existed.

This change adds an **explicit per-product, versioned policy**, admitted from server-side `Vendor.metadata.commercialPolicies[exactProductId]`. Policy includes exact vendor/product IDs and an effective timestamp with timezone. No policy is selected by name, barcode, SKU similarity or a global default. Unknown/missing fields, future/missing effective dates and mismatched binding fail closed. Missing policy retains existing legacy behavior. A vendor cart containing both policy-bound and unclassified products is blocked pending eligibility review; thresholds from different vendors are never combined.

## Owner-confirmed calculations

| Component | Per unit |
|---|---:|
| Customer product price, packing included | ₹370 |
| Vendor base, GST included as supplied | ₹160 |
| Vendor packaging | ₹8 |
| Vendor product + packaging amount | ₹168 |
| Remaining allocation | ₹202 |
| Commission contained in remaining allocation | ₹16 |

₹168 + ₹202 = ₹370. Commission is **not deducted again from ₹160 or ₹168**. ₹202 includes commission, its applicable GST and other expenses; it is not characterized as profit. `commissionGstPercent: null` produces an unknown GST amount and unknown residual expense split, not zero GST. An explicitly supplied 18% rate appears only in a synthetic illustrative test (₹2.88); it is not an approved tax rate/default.

The ₹1,000 delivery threshold uses same-vendor eligible **vendor base**, before any coupons and excluding packaging/customer markup: six units ₹960, seven units ₹1,120. No minimum quantity rule is added. Actual below-threshold delivery price remains unspecified; missing price blocks such checkout. ₹60 in tests is a synthetic example, not a new commercial approval. Threshold/met amount and collected delivery are saved on the order. Collected delivery is credited separately from goods entitlement in settlement; actual courier invoice is not guessed or netted here.

Customer-choice exchange charges both reverse and replacement delivery to Customer; a ₹60 + ₹60 example produces ₹120 even when original delivery was free. Vendor-fault exchange assigns both applicable legs to Vendor. Shipment charges are charged once per leg for a single-vendor shipment, not multiplied by bottle count. Conflicting configured shipment rates fail closed.

## Integration and preservation

- Optional policy-aware calculator returns customer 370/base 160/packing 8/payout 168. Bound Vendor edits consume server policy, not client-supplied policy values. Admin's independent saved-amount corrections remain unchanged; a saved customer/variant price mismatch blocks checkout rather than silently overriding a listing.
- Authenticated `POST /api/orders/quote` and order creation share the same policy admission/calculator. Only customer-facing summary is returned. The server does not trust the cart's submitted price. Checkout displays authoritative subtotal/delivery/total; a stale submitted quote is rejected before order writes. Stripe delivery lines and Razorpay/UPI/COD server totals include the same collected delivery.
- `Order.commercialSnapshot` saves a deep-copied version, effective terms, line quantities and totals at creation. New terms never reprice historical orders. Legacy NULL snapshots retain saved behavior. Payout uses saved item entitlement and preserves explicit zero. Snapshot/entitlement mismatch blocks posting.
- Authenticated `POST /api/orders/[id]/after-sale-quote` reads only the saved snapshot. Customer can read only their own order; Admin can review. It is a **scenario quote, not approval or execution**. Full/partial return fee reversal uses only returned units (₹16 each); exchange does not invent a fee reversal. Customer-choice retains original paid delivery, full vendor-fault return refunds it. Partial fault-return delivery allocation stays NULL/PENDING because no allocation method is confirmed. Packaging loss remains visible as Vendor responsibility.
- Legacy Admin refund execution returns 409 for commercial-policy orders before changing refund status/order/ledger, because partial-unit/courier/GST-credit-note posting is not represented in that executor. No guessed net debit is posted.

## Local schema and future release boundary

New explicit PostgreSQL SQL (not executed on Staging):

```sql
ALTER TABLE "Order" ADD COLUMN "commercialSnapshot" JSONB;
```

File: `prisma/manual/commercial-order-snapshot.postgresql.sql`. No runtime CREATE/ALTER was added. Reviewed migration is additive and nullable. A future deployment requires separately approved backup/restore evidence and target/schema verification before running it. Old application rollback should retain the column and snapshots; dropping it destroys pricing-policy evidence and requires a separate decision. Do not replay the repository's SQLite migration history on PostgreSQL.

The previously approved barcode export remains required, byte-for-byte SHA-256 `a33d052566762811e2889a9556865a681c8b930168faf833ad7201ceafd94af6`; this change does not alter that migration or its approval boundary.

## Pending, without inferred values

1. Exact Toothpaste Product ID/SKU, Vendor ID and variant applicability; do not bind to the old shampoo pilot or infer identity from its barcode. No catalog price/base/packaging value was changed during this task.
2. Actual effective timestamp and approved activation of a server-side policy. Existing #6N Vendor acknowledgement/Finance gates are not bypassed.
3. Applicable commission GST rate, customer invoice tax allocation, fee-reversal GST credit note and final return/settlement journal mapping. ₹202 expense split remains unallocated.
4. Actual below-threshold forward charge and actual reverse/replacement tariff (₹60/side is illustrative), courier invoices/variance and partial fault-return delivery allocation method.
5. Full return/exchange booking and refund/courier execution remain blocked pending those mappings. This task completes calculation/quote plumbing, not a new operational exchange workflow.
6. Deployed migration/build/binding/protection/browser acceptance remain pending. No paid resource, live deployment, hosted mutation or #5B HOLD removal is included.

## Verification boundary

Evidence is in sibling `work/commercial-policy-20261116`: focused mocked route/payout tests, pure calculation tests, PostgreSQL 16.13 synthetic migration/save/reopen tests and cleanup receipt. The PostgreSQL test uses a minimal synthetic Order table; it proves the additive column and JSONB snapshot round-trip, not the whole application on a deployed database. No real browser click-through or live payment/refund was performed in this task.
