-- Existing portfolio preferences remain unknown rather than inferred.
ALTER TABLE "portfolio"."portfolios" ADD COLUMN "base_currency" VARCHAR(3), ADD COLUMN "portfolio_type" VARCHAR(20);
ALTER TABLE "portfolio"."portfolios" ADD CONSTRAINT "portfolio_currency_valid" CHECK ("base_currency" IS NULL OR "base_currency" IN ('INR','USD','EUR','GBP','AED','JPY'));
ALTER TABLE "portfolio"."portfolios" ADD CONSTRAINT "portfolio_type_valid" CHECK ("portfolio_type" IS NULL OR "portfolio_type" IN ('investment','retirement','trading'));
