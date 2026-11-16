-- Preserve existing data: refuse to reassign an unidentified observation.
-- Resolve any reported orphan asset IDs before deploying this migration.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM market.asset_fundamentals f LEFT JOIN market.assets a ON a.id=f.asset_id WHERE a.id IS NULL) THEN
    RAISE EXCEPTION 'Fundamentals contain IDs absent from market.assets. Audit and resolve asset identities before migrating; no observations were deleted.';
  END IF;
END $$;

-- DropForeignKey
ALTER TABLE "market"."asset_fundamentals" DROP CONSTRAINT "fk_asset_fundamentals_asset_id";

-- AlterTable
ALTER TABLE "market"."asset_fundamentals" ADD COLUMN     "field_metadata" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "last_refresh_at" TIMESTAMP(6),
ADD COLUMN     "last_refresh_error" TEXT;

-- AddForeignKey
ALTER TABLE "market"."asset_fundamentals" ADD CONSTRAINT "fk_asset_fundamentals_asset_id" FOREIGN KEY ("asset_id") REFERENCES "market"."assets"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

