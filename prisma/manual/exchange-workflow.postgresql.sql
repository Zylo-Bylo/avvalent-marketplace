-- Explicit PostgreSQL migration. No runtime DDL; apply only after target approval.
CREATE TABLE "ExchangeRequest" (
  "id" TEXT PRIMARY KEY,
  "orderId" TEXT NOT NULL UNIQUE REFERENCES "Order"("id") ON DELETE RESTRICT,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT,
  "vendorId" TEXT NOT NULL REFERENCES "Vendor"("id") ON DELETE RESTRICT,
  "status" TEXT NOT NULL CHECK ("status" IN ('REQUESTED','APPROVED','PICKUP_BOOKED','PICKED_UP','REPLACEMENT_DISPATCHED','REPLACEMENT_DELIVERED','COMPLETED','REJECTED')),
  "version" INTEGER NOT NULL DEFAULT 1 CHECK ("version" > 0),
  "document" JSONB NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "ExchangeEvent" (
  "id" TEXT PRIMARY KEY,
  "exchangeId" TEXT NOT NULL REFERENCES "ExchangeRequest"("id") ON DELETE RESTRICT,
  "version" INTEGER NOT NULL,
  "requestKey" TEXT NOT NULL,
  "actorId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT,
  "action" TEXT NOT NULL,
  "evidence" JSONB NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("exchangeId", "version"),
  UNIQUE ("exchangeId", "requestKey")
);
CREATE INDEX "ExchangeRequest_vendor_status_idx" ON "ExchangeRequest"("vendorId", "status");
CREATE INDEX "ExchangeRequest_customer_idx" ON "ExchangeRequest"("userId");

-- Exchange table access boundary: server-side authenticated workflow only.
-- Do not expose embedded financial snapshots through Supabase's Data API.
REVOKE ALL ON "ExchangeRequest", "ExchangeEvent" FROM PUBLIC;
ALTER TABLE "ExchangeRequest" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ExchangeEvent" ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN
    REVOKE ALL ON "ExchangeRequest", "ExchangeEvent" FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    REVOKE ALL ON "ExchangeRequest", "ExchangeEvent" FROM authenticated;
  END IF;
END $$;
-- A non-owner server role needs a separately reviewed least-privilege grant.
-- There are intentionally no anonymous/authenticated direct-client policies.
