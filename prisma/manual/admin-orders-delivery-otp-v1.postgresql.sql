-- v1: explicit upgrade of the legacy public.delivery_otp table.
-- Run only via an approved migration role, never from Admin Orders GET.
-- Existing otp/otpHash values are neither selected nor changed.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE public."delivery_otp"
  ADD COLUMN IF NOT EXISTS "attempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "resendAvailableAt" TIMESTAMP;
COMMIT;
