-- AlterEnum
ALTER TYPE "dashboards"."panel_kind" ADD VALUE 'section';

-- AlterTable
ALTER TABLE "dashboards"."dashboard_panels" ADD COLUMN     "subtitle" TEXT;

-- A section header has a title, an optional subtitle and nothing to run,
-- spans the whole grid and is at most 3 rows tall; no other panel has a
-- subtitle. The kind is compared as text: the new enum value cannot be used
-- in the transaction that adds it.
ALTER TABLE "dashboards"."dashboard_panels" DROP CONSTRAINT dashboard_panels_kind_check;
ALTER TABLE "dashboards"."dashboard_panels" ADD CONSTRAINT dashboard_panels_kind_check CHECK (
  (kind::text = 'own' AND saved_panel_id IS NULL AND subtitle IS NULL)
  OR (kind::text = 'linked' AND saved_query_id IS NULL AND chart IS NULL AND time_column IS NULL AND subtitle IS NULL)
  OR (kind::text = 'section' AND saved_query_id IS NULL AND saved_panel_id IS NULL AND chart IS NULL
      AND time_column IS NULL AND title IS NOT NULL AND x = 0 AND w = 12 AND h <= 3)
);
