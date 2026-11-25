-- Explicit PostgreSQL migration. Never executed by a request handler.
BEGIN;
CREATE TABLE "PaymentAttempt" (
  "id" TEXT PRIMARY KEY,
  "provider" TEXT NOT NULL CHECK ("provider" IN ('STRIPE','RAZORPAY')),
  "providerOrderId" TEXT,
  "paymentId" TEXT,
  "amount" BIGINT NOT NULL CHECK ("amount" > 0),
  "currency" TEXT NOT NULL CHECK ("currency" = 'INR'),
  "status" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("status" IN ('PENDING','PAID','FAILED','CANCELLED','EXPIRED','RECONCILIATION')),
  "createdAt" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("provider", "providerOrderId"),
  UNIQUE ("provider", "paymentId")
);
CREATE TABLE "PaymentOrderBinding" (
  "orderId" TEXT PRIMARY KEY REFERENCES "Order"("id") ON DELETE RESTRICT,
  "attemptId" TEXT NOT NULL REFERENCES "PaymentAttempt"("id") ON DELETE RESTRICT,
  "amount" BIGINT NOT NULL CHECK ("amount" >= 0)
);
CREATE INDEX "PaymentOrderBinding_attempt_idx" ON "PaymentOrderBinding"("attemptId");
CREATE TABLE "PaymentEvent" (
  "provider" TEXT NOT NULL,
  "eventId" TEXT NOT NULL,
  "attemptId" TEXT NOT NULL REFERENCES "PaymentAttempt"("id") ON DELETE RESTRICT,
  "fingerprint" TEXT NOT NULL,
  "outcome" TEXT NOT NULL,
  "createdAt" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("provider", "eventId")
);
CREATE TABLE "PaymentReconciliation" (
  "provider" TEXT NOT NULL,
  "eventId" TEXT NOT NULL,
  "attemptId" TEXT NOT NULL REFERENCES "PaymentAttempt"("id") ON DELETE RESTRICT,
  "reason" TEXT NOT NULL,
  "createdAt" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("provider", "eventId")
);
CREATE TABLE "PaymentUnmatchedEvent" (
  "provider" TEXT NOT NULL,
  "eventId" TEXT NOT NULL,
  "providerOrderId" TEXT NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "reason" TEXT NOT NULL DEFAULT 'PROVIDER_BINDING_UNAVAILABLE',
  "createdAt" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("provider", "eventId")
);
REVOKE ALL ON "PaymentAttempt", "PaymentOrderBinding", "PaymentEvent", "PaymentReconciliation", "PaymentUnmatchedEvent" FROM PUBLIC;
ALTER TABLE "PaymentAttempt" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PaymentOrderBinding" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PaymentEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PaymentReconciliation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PaymentUnmatchedEvent" ENABLE ROW LEVEL SECURITY;
COMMIT;
