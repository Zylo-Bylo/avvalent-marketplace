-- Additive migration; original exchange migration remains unchanged. Approved target only.
BEGIN;
ALTER TABLE "ExchangeRequest" DROP CONSTRAINT "ExchangeRequest_status_check";
ALTER TABLE "ExchangeRequest" ADD CONSTRAINT "ExchangeRequest_status_check"
CHECK ("status" IN ('REQUESTED','APPROVED','PICKUP_BOOKED','PICKED_UP','REPLACEMENT_DISPATCHED','REPLACEMENT_DELIVERED','COMPLETED','REJECTED','CANCELLED'));
COMMIT;
