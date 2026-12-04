-- CreateTable
CREATE TABLE "dashboards"."dashboard_tabs" (
    "id" UUID NOT NULL,
    "dashboard_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dashboard_tabs_pkey" PRIMARY KEY ("id")
);

-- AlterTable: added without NOT NULL, which is set once every panel has its tab (below).
ALTER TABLE "dashboards"."dashboard_panels" ADD COLUMN     "tab_id" UUID;

-- Every dashboard gets one tab, "Overview", holding all its panels.
INSERT INTO "dashboards"."dashboard_tabs" ("id", "dashboard_id", "name", "position", "updated_at")
SELECT gen_random_uuid(), d."id", 'Overview', 0, CURRENT_TIMESTAMP
FROM "dashboards"."dashboards" d
WHERE NOT EXISTS (SELECT 1 FROM "dashboards"."dashboard_tabs" t WHERE t."dashboard_id" = d."id");

UPDATE "dashboards"."dashboard_panels" p
SET "tab_id" = t."id"
FROM "dashboards"."dashboard_tabs" t
WHERE t."dashboard_id" = p."dashboard_id" AND t."position" = 0 AND p."tab_id" IS NULL;

ALTER TABLE "dashboards"."dashboard_panels" ALTER COLUMN "tab_id" SET NOT NULL;

-- CreateIndex
CREATE INDEX "dashboard_tabs_dashboard_id_position_idx" ON "dashboards"."dashboard_tabs"("dashboard_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "dashboard_tabs_id_dashboard_id_key" ON "dashboards"."dashboard_tabs"("id", "dashboard_id");

-- CreateIndex
CREATE INDEX "dashboard_panels_tab_id_idx" ON "dashboards"."dashboard_panels"("tab_id");

-- AddForeignKey
ALTER TABLE "dashboards"."dashboard_tabs" ADD CONSTRAINT "dashboard_tabs_dashboard_id_fkey" FOREIGN KEY ("dashboard_id") REFERENCES "dashboards"."dashboards"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dashboards"."dashboard_panels" ADD CONSTRAINT "dashboard_panels_tab_id_dashboard_id_fkey" FOREIGN KEY ("tab_id", "dashboard_id") REFERENCES "dashboards"."dashboard_tabs"("id", "dashboard_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A tab's name is unique on its dashboard whatever the case; positions count from 0.
CREATE UNIQUE INDEX dashboard_tabs_dashboard_name_key ON "dashboards"."dashboard_tabs" (dashboard_id, lower(name));
ALTER TABLE "dashboards"."dashboard_tabs" ADD CONSTRAINT dashboard_tabs_position_check CHECK (position >= 0);
