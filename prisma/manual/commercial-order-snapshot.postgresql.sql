-- Explicit local/review migration. Never replay SQLite migration history.
-- Nullable: historical orders retain their original saved amounts and behavior.
ALTER TABLE "Order" ADD COLUMN "commercialSnapshot" JSONB;
