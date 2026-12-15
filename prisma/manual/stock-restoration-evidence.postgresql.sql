-- Additive, explicit migration. No historical sale evidence is inferred/backfilled.
BEGIN;
CREATE TABLE "StockSaleEvidence" (
  "id" TEXT PRIMARY KEY,
  "orderId" TEXT NOT NULL REFERENCES "Order"("id") ON DELETE RESTRICT,
  "productId" TEXT NOT NULL REFERENCES "Product"("id") ON DELETE RESTRICT,
  -- Historical identity, like OrderItem.variantId; a removed live variant must
  -- cause reconciliation rather than erase evidence or block catalog deletion.
  "variantId" TEXT,
  "variantKey" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL CHECK ("quantity" > 0),
  "saleMovementId" TEXT NOT NULL REFERENCES "StockMovement"("id") ON DELETE RESTRICT,
  "createdAt" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK ("variantKey" = COALESCE("variantId", '')),
  UNIQUE ("orderId", "productId", "variantKey")
);
CREATE TABLE "StockRestoreEvidence" (
  "id" TEXT PRIMARY KEY,
  "saleEvidenceId" TEXT NOT NULL REFERENCES "StockSaleEvidence"("id") ON DELETE RESTRICT,
  "restoreMovementId" TEXT NOT NULL REFERENCES "StockMovement"("id") ON DELETE RESTRICT,
  "quantity" INTEGER NOT NULL CHECK ("quantity" > 0),
  "createdAt" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("saleEvidenceId", "restoreMovementId")
);
CREATE TABLE "StockRestorationReconciliation" (
  "orderId" TEXT PRIMARY KEY REFERENCES "Order"("id") ON DELETE RESTRICT,
  "reason" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("status" = 'PENDING'),
  "createdAt" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "StockSaleEvidence_movement_idx" ON "StockSaleEvidence"("saleMovementId");
CREATE INDEX "StockRestoreEvidence_sale_idx" ON "StockRestoreEvidence"("saleEvidenceId");
REVOKE ALL ON "StockSaleEvidence", "StockRestoreEvidence", "StockRestorationReconciliation" FROM PUBLIC;
DO $$ DECLARE client_role TEXT; BEGIN
  FOR client_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated') LOOP
    EXECUTE format('REVOKE ALL ON "StockSaleEvidence", "StockRestoreEvidence", "StockRestorationReconciliation" FROM %I', client_role);
  END LOOP;
END $$;
ALTER TABLE "StockSaleEvidence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StockRestoreEvidence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StockRestorationReconciliation" ENABLE ROW LEVEL SECURITY;
COMMIT;
