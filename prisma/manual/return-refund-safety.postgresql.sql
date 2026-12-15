-- Explicit PostgreSQL schema prerequisite; never run by a request handler.
-- Fail on incompatible existing schema/duplicate ledger data; do not backfill receipts.
BEGIN;
CREATE TABLE IF NOT EXISTS "ReturnRefundRequest" (
      "id" TEXT PRIMARY KEY,
      "orderId" TEXT NOT NULL UNIQUE,
      "userId" TEXT NOT NULL,
      "reason" TEXT NOT NULL,
      "status" TEXT NOT NULL DEFAULT 'PENDING',
      "adminNote" TEXT,
      "refundReference" TEXT,
      "createdAt" TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
CREATE TABLE IF NOT EXISTS "order_verification" (
      "id" TEXT PRIMARY KEY,
      "orderId" TEXT NOT NULL UNIQUE,
      "verificationId" TEXT NOT NULL UNIQUE,
      "openBoxEligible" BOOLEAN NOT NULL DEFAULT false,
      "customerProductConfirmed" BOOLEAN NOT NULL DEFAULT false,
      "correctProduct" BOOLEAN NOT NULL DEFAULT false,
      "correctBrand" BOOLEAN NOT NULL DEFAULT false,
      "correctSize" BOOLEAN NOT NULL DEFAULT false,
      "correctColor" BOOLEAN NOT NULL DEFAULT false,
      "correctQuantity" BOOLEAN NOT NULL DEFAULT false,
      "verifiedDelivered" BOOLEAN NOT NULL DEFAULT false,
      "verifiedAt" TIMESTAMP,
      "createdAt" TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
CREATE TABLE IF NOT EXISTS "dispatch_images" (
      "id" TEXT PRIMARY KEY,
      "orderId" TEXT NOT NULL,
      "vendorId" TEXT,
      "imageType" TEXT NOT NULL,
      "url" TEXT NOT NULL,
      "createdAt" TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
CREATE TABLE IF NOT EXISTS "delivery_otp" (
      "id" TEXT PRIMARY KEY,
      "orderId" TEXT NOT NULL UNIQUE,
      "otpHash" TEXT,
      "verified" BOOLEAN NOT NULL DEFAULT false,
      "attempts" INTEGER NOT NULL DEFAULT 0,
      "verifiedAt" TIMESTAMP,
      "createdAt" TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      "expiresAt" TIMESTAMP,
      "resendAvailableAt" TIMESTAMP
    );
CREATE TABLE IF NOT EXISTS "open_box_verification" (
      "id" TEXT PRIMARY KEY,
      "orderId" TEXT NOT NULL UNIQUE,
      "verified" BOOLEAN NOT NULL DEFAULT false,
      "productName" TEXT,
      "brand" TEXT,
      "size" TEXT,
      "color" TEXT,
      "quantity" TEXT,
      "gpsLocation" TEXT,
      "verifiedAt" TIMESTAMP,
      "createdAt" TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
CREATE TABLE IF NOT EXISTS "return_requests" (
      "id" TEXT PRIMARY KEY,
      "orderId" TEXT NOT NULL UNIQUE,
      "userId" TEXT NOT NULL,
      "reason" TEXT NOT NULL,
      "details" TEXT NOT NULL,
      "status" TEXT NOT NULL DEFAULT 'PENDING',
      "riskLevel" TEXT NOT NULL DEFAULT 'MEDIUM',
      "riskScore" INTEGER NOT NULL DEFAULT 50,
      "createdAt" TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
CREATE TABLE IF NOT EXISTS "return_evidence" (
      "id" TEXT PRIMARY KEY,
      "returnRequestId" TEXT NOT NULL,
      "orderId" TEXT NOT NULL,
      "evidenceType" TEXT NOT NULL,
      "url" TEXT NOT NULL,
      "createdAt" TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
CREATE TABLE IF NOT EXISTS "risk_assessment" (
      "id" TEXT PRIMARY KEY,
      "returnRequestId" TEXT NOT NULL UNIQUE,
      "orderId" TEXT NOT NULL,
      "riskScore" INTEGER NOT NULL,
      "riskLevel" TEXT NOT NULL,
      "signals" TEXT NOT NULL,
      "createdAt" TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
CREATE UNIQUE INDEX IF NOT EXISTS "VendorLedger_order_type_unique" ON "VendorLedger" ("orderId","type") WHERE "orderId" IS NOT NULL;
CREATE TABLE "ReturnRefundOperation" (
 "returnId" TEXT PRIMARY KEY REFERENCES "ReturnRefundRequest"("id") ON DELETE RESTRICT,
 "orderId" TEXT NOT NULL UNIQUE REFERENCES "Order"("id") ON DELETE RESTRICT,
 "vendorId" TEXT NOT NULL REFERENCES "Vendor"("id") ON DELETE RESTRICT,
 "amount" DOUBLE PRECISION NOT NULL CHECK ("amount">=0 AND "amount"<'Infinity'::double precision),
 "adjustmentId" TEXT NOT NULL UNIQUE REFERENCES "RefundAdjustment"("id") ON DELETE RESTRICT,
 "ledgerId" TEXT NOT NULL UNIQUE REFERENCES "VendorLedger"("id") ON DELETE RESTRICT,
 "refundReference" TEXT NOT NULL,
 "committedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
REVOKE ALL ON "ReturnRefundOperation" FROM PUBLIC;
ALTER TABLE "ReturnRefundOperation" ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON "ReturnRefundOperation" FROM anon; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON "ReturnRefundOperation" FROM authenticated; END IF;
END $$;
COMMIT;
