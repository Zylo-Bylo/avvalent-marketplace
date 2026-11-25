# Post-booking exchange cancellation — local mock verification

Date: 25 November 2026, Asia/Kolkata. Base candidate: `d42e856da21f4e81ebb8c9058efda22913709f5a`. Branch: `fix/booked-cancellation-20261125`.

## Existing behavior and local change

The base candidate allowed cancellation only at REQUESTED/APPROVED, before pickup booking and before a recorded courier payment. It had no courier-response or payment-observation reconciliation path. Its generic post-booking error was a deliberate stop, not evidence that a provider cancellation had occurred.

The new path is **local mock only**. `REQUEST_BOOKED_CANCELLATION` is available to the ordering Customer/Admin at PICKUP_BOOKED, before physical pickup. It freezes the saved booking reference and one attempt ID (the existing request key). A second attempt is rejected, including after rejection; no provider retry is inferred. No real provider adapter or public webhook endpoint was added.

`MOCK_COURIER_CANCELLATION_RESULT` and `MOCK_CANCELLATION_PAYMENT_OBSERVATION` are Admin-only local actions. The existing source guard requires development runtime, explicit synthetic switch, loopback PostgreSQL and a disposable `difference_exchange_<digits>` database. Missing/hosted/Production mode remains rejected. The generic existing HTTP controller still authenticates the session and resolves the actor from the database; the integration run calls its underlying service directly, with only the Prisma target replaced by the owned PostgreSQL fixture.

Pending or timed-out cancellation pauses pickup/QC/dispatch/completion. A definitive rejection allows the original exchange to resume. A success for a still-uncollected booked pickup makes the physical exchange CANCELLED. A late timeout cannot undo a definitive response. Conflicting definitive responses, or a success arriving after physical progress, leave the existing physical status intact and mark RECONCILIATION_REQUIRED. They do not undo stock movements, reopen completed orders or trigger a refund.

The existing row lock, version check and request-key uniqueness apply to every event. Attempt and booking must match exactly. Repeated event IDs (including a changed payload under the same ID) are rejected. A repeated definitive result under a new ID can be retained as evidence but cannot repeat a stock or monetary effect. Evidence is bounded to 32 response/observation events per attempt; exhaustion requires review.

## Monetary reconciliation, without commercial assumptions

Recorded courier payment and simulated difference collection/refund remain immutable. Courier and difference streams are shown separately; neither is netted against the other. Mock successful responses contain nonnegative whole-paise **cumulative** collected/refunded totals. Totals are not summed across callbacks, cannot regress, and duplicate IDs cannot post twice.

Payment rejection/timeout contains no settled amounts. Last known successful totals remain visible with the latest response status. A later success supplies observed totals only. No payment provider, bank refund, wallet/ledger posting, commission reversal or tax/credit-note writer is called.

The display distinguishes MATCH_RECORDED, MISMATCH_RECORDED, UNKNOWN_EXPECTATION and UNOBSERVED. A recorded refund of zero means no refund entry in this workflow; it is not a decision that the customer is ineligible. A Vendor charge acknowledgement or a quoted courier charge is not proof of money collected. Even an exact numeric match remains **PENDING_PROVIDER_FINANCE**: cancellation fees, refund eligibility, charge allocation and tax treatment are unresolved.

## Verification

- Final focused suite: **128 PASS, 0 FAIL**, including 38 new cancellation cases and the existing 90 exchange/commercial/payout/variant checks.
- Real disposable PostgreSQL: **3 scenarios PASS, 33 assertions PASS**, with unchanged application transaction limits. Connections were warmed with read-only SELECT 1 before starting the final run. No network/provider request was made by the mock flow.
- Full TypeScript (`tsc --noEmit --incremental false`) PASS. `git diff --check` PASS.

| Case | Result |
|---|---|
| Concurrent cancellation requests and concurrent success responses | One commit; competing stale versions rejected |
| Success after Rs.120 courier receipt and Rs.30 simulated collection | Physical cancellation succeeds; existing receipts remain unchanged; financial reconciliation pending |
| Duplicate/changed event replay | Rejected without new response, stock movement or money effect |
| Courier timeout then late success | UNKNOWN pauses progress; late success cancels a still-booked pickup |
| Timeout then late rejection | Existing exchange can continue; no automatic second cancellation attempt |
| Rejection, pickup, QC/restock M, dispatch L, delivery and prior Rs.30 refund | Normal exchange completes; subsequent contradictory cancellation is a reconciliation dispute |
| Late/duplicate payment totals for a previously refunded Rs.30 | Observed refund remains Rs.30, never Rs.60 by summing callbacks; original refund entry unchanged |
| Mock payment rejection/timeout | No inferred collection/refund; latest outcome shown separately |
| Observed courier partial refund / difference refund variance | MISMATCH_RECORDED, pending; no inferred extra fee or automatic adjustment |
| Unknown courier collection under Vendor acknowledgement | UNKNOWN_EXPECTATION, not a fabricated zero or quoted charge |
| Late cancellation after completed exchange | Completed physical status retained; stock unchanged; dispute blocks further advancement |

Only the legitimate resumed exchange performed stock changes: one QC restock of M and one dispatch of L (M 5 -> 6; L 5 -> 4). All cancellation/late/duplicate callback checks compared complete Product, Variant, Inventory and StockMovement rows before/after; no second change occurred. Original Order, OrderItem, saved commercial snapshots, VendorWallet and VendorLedger are deep-equal and SHA-256 equal:

`8ffd0c49c3997843afa7b1154e1a65e8b1f68bc2d04aae16728cc8032dd26f03`

### Environment and preserved attempts

Installed Node 24.15.0 and PostgreSQL 16.13; loopback-only port 55500; only synthetic Vendor/customer/order fixtures. Existing generated PostgreSQL client/dependencies were reused without downloads. Application service source is tested directly; real Prisma module is replaced solely with an explicit local PostgreSQL client to prevent dotenv/hosted credential loading. The runner passes an allowlisted environment and forbids provider fetch calls. This is not a new browser or deployed acceptance claim.

Initial evidence is retained: a stale helper reference caused the first failed run and was fixed; the next database run had transaction-start timeouts while TypeScript ran. The final fresh database `difference_exchange_2026112503` ran alone after TypeScript completed and passed with the original transaction bounds. `integration-tests-v3.json` and `integration-evidence-v3.json` are authoritative. Earlier files remain evidence of failed attempts, not PASS receipts.

All three owned disposable databases are included in cleanup verification. Exact captured IDs come from each run's preserved evidence, rather than assuming failed runs created the same number of records. Original synthetic source data and stock are verified unchanged by deletion before database disposal. See the final cleanup receipt for absence and owned PostgreSQL stop confirmation.

## Exact source scope and release boundary

Changed: `lib/exchange-workflow.ts`, `lib/exchanges.ts`, `components/exchanges/ExchangeCard.tsx`; new `lib/exchange-cancellation.ts`, `tests/lib/exchange-booked-cancellation.test.ts`, and this document. Receipt contains full candidate SHA, patch and per-file hashes.

No new schema migration: cancellation state/events fit the existing JSON document and existing CANCELLED status. Original exchange migration SHA-256 remains `b20a4feb51af6c5a28baca3da822d0038b0d485179d4410307fe4e384b8e72f8`; cancellation CHECK migration remains `c839dfc21b383aeebb452d64f8d3dfa0f5eb70454ff392eb0c3ade11f7a08b0b`; approved barcode export remains `a33d052566762811e2889a9556865a681c8b930168faf833ad7201ceafd94af6`.

Existing pricing, order creation, original commercial snapshot and payout code remain unchanged. Mock cancellation is absent from release admission unless the explicit local guard succeeds. No cloud resource, deployment, hosted database, Production credential or paid subscription was used. #5B HOLD; deployed acceptance PENDING.

## Pending provider/Finance reconciliation

1. Authoritative courier cancellation semantics, finality, fees and their allocation/refund eligibility.
2. Authenticated provider webhook signing, account/transaction correlation, delivery ordering and reconciliation of real provider failures/timeouts.
3. Actual collection/refund reconciliation and ledger allocation; Finance tax, credit-note and journal treatment. Numeric mock matches do not close these items.
4. A newly initiated cancellation after physical pickup/dispatch, a second attempt after rejection, and manual dispute resolution remain blocked pending reviewed goods/courier rules. Existing late responses are retained safely, not used to invent a reversal.

Rollback is application-first to the base candidate with admission closed. Keep audit JSON and existing additive status constraint; do not drop data or rerun a payment/refund to compensate. No deployed rollback or monetary action is authorized here.
