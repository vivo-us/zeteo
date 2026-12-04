-- Who last changed each mutable resource (standard 5.6), and runs.query_runs
-- range-partitioned by month (standard 5.16).
--
-- The required actor columns are added nullable, backfilled, then made NOT
-- NULL, so the migration runs on tables that already have rows. Each backfill
-- only fills what is still null, so running it twice changes nothing. Rows
-- written before this migration get the best actor known: the creator for
-- updated_by, and the current owner for the created_by of a saved query,
-- dashboard or saved panel (one transferred since keeps its new owner, as the
-- original creator was not recorded). archived_by stays null on sources
-- archived before it.

-- AlterTable
ALTER TABLE "dashboards"."dashboards" ADD COLUMN     "created_by" UUID,
ADD COLUMN     "updated_by" UUID;

-- AlterTable
ALTER TABLE "dashboards"."saved_panels" ADD COLUMN     "created_by" UUID,
ADD COLUMN     "updated_by" UUID;

-- AlterTable
ALTER TABLE "grants"."grants" ADD COLUMN     "updated_by" UUID;

-- AlterTable
ALTER TABLE "grants"."identity_keys" ADD COLUMN     "updated_by" UUID;

-- AlterTable
ALTER TABLE "principal_limits"."principal_limits" ADD COLUMN     "updated_by" UUID;

-- AlterTable
ALTER TABLE "saved_queries"."saved_queries" ADD COLUMN     "created_by" UUID,
ADD COLUMN     "updated_by" UUID;

-- AlterTable
ALTER TABLE "sources"."relations" ADD COLUMN     "updated_by" UUID;

-- AlterTable
ALTER TABLE "sources"."source_columns" ADD COLUMN     "updated_by" UUID;

-- AlterTable
ALTER TABLE "sources"."source_tables" ADD COLUMN     "updated_by" UUID;

-- AlterTable
ALTER TABLE "sources"."sources" ADD COLUMN     "archived_by" UUID,
ADD COLUMN     "updated_by" UUID;

-- Backfill (data migration, safe to run twice: only null actors are filled).
UPDATE "dashboards"."dashboards" SET "created_by" = "owner_id" WHERE "created_by" IS NULL;
UPDATE "dashboards"."dashboards" SET "updated_by" = "created_by" WHERE "updated_by" IS NULL;
UPDATE "dashboards"."saved_panels" SET "created_by" = "owner_id" WHERE "created_by" IS NULL;
UPDATE "dashboards"."saved_panels" SET "updated_by" = "created_by" WHERE "updated_by" IS NULL;
UPDATE "saved_queries"."saved_queries" SET "created_by" = "owner_id" WHERE "created_by" IS NULL;
UPDATE "saved_queries"."saved_queries" SET "updated_by" = "created_by" WHERE "updated_by" IS NULL;
UPDATE "grants"."grants" SET "updated_by" = "created_by" WHERE "updated_by" IS NULL;
UPDATE "grants"."identity_keys" SET "updated_by" = "created_by" WHERE "updated_by" IS NULL;
UPDATE "principal_limits"."principal_limits" SET "updated_by" = "created_by" WHERE "updated_by" IS NULL;
UPDATE "sources"."sources" SET "updated_by" = "created_by" WHERE "updated_by" IS NULL;
-- A declared relation's creator is its last editor known; a discovered one
-- keeps null until someone renames it.
UPDATE "sources"."relations" SET "updated_by" = "created_by" WHERE "updated_by" IS NULL AND "created_by" IS NOT NULL;

ALTER TABLE "dashboards"."dashboards" ALTER COLUMN "created_by" SET NOT NULL,
ALTER COLUMN "updated_by" SET NOT NULL;
ALTER TABLE "dashboards"."saved_panels" ALTER COLUMN "created_by" SET NOT NULL,
ALTER COLUMN "updated_by" SET NOT NULL;
ALTER TABLE "saved_queries"."saved_queries" ALTER COLUMN "created_by" SET NOT NULL,
ALTER COLUMN "updated_by" SET NOT NULL;
ALTER TABLE "grants"."grants" ALTER COLUMN "updated_by" SET NOT NULL;
ALTER TABLE "grants"."identity_keys" ALTER COLUMN "updated_by" SET NOT NULL;
ALTER TABLE "principal_limits"."principal_limits" ALTER COLUMN "updated_by" SET NOT NULL;
ALTER TABLE "sources"."sources" ALTER COLUMN "updated_by" SET NOT NULL;

-- Raw SQL Prisma cannot express: runs.query_runs range-partitioned by month on
-- created_at (UTC months, partitions named query_runs_YYYY_MM). Postgres cannot
-- partition a table in place, so the table is renamed, a partitioned one is
-- created in its place with the same columns, indexes and foreign keys and a
-- primary key of (id, created_at), its rows are moved into monthly partitions
-- from the month of the oldest run through three months ahead, and the old
-- table is dropped. Prisma's primary-key reset of query_runs is left out: the
-- new table is created with the new key. Safe to run twice: skipped when
-- query_runs is partitioned already. There is no default partition: the
-- housekeeping job (jobs/runsHousekeeping.ts) keeps creating the coming
-- months' partitions and drops expired ones.
DO $$
DECLARE
  this_month timestamp := date_trunc('month', now() AT TIME ZONE 'UTC');
  month timestamp;
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_partitioned_table p
    JOIN pg_class c ON c.oid = p.partrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'runs' AND c.relname = 'query_runs'
  ) THEN
    RETURN;
  END IF;

  ALTER TABLE "runs"."query_runs" RENAME TO "query_runs_unpartitioned";
  ALTER INDEX "runs"."query_runs_pkey" RENAME TO "query_runs_unpartitioned_pkey";
  ALTER INDEX "runs"."query_runs_user_id_id_idx" RENAME TO "query_runs_unpartitioned_user_id_id_idx";
  ALTER INDEX "runs"."query_runs_source_id_id_idx" RENAME TO "query_runs_unpartitioned_source_id_id_idx";
  ALTER INDEX "runs"."query_runs_saved_query_id_idx" RENAME TO "query_runs_unpartitioned_saved_query_id_idx";
  ALTER INDEX "runs"."query_runs_dashboard_id_idx" RENAME TO "query_runs_unpartitioned_dashboard_id_idx";

  CREATE TABLE "runs"."query_runs" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "source_id" UUID,
    "entry_point" "runs"."entry_point" NOT NULL,
    "query" JSONB NOT NULL,
    "duration_ms" INTEGER NOT NULL,
    "row_count" INTEGER,
    "outcome" "runs"."run_outcome" NOT NULL,
    "error_code" TEXT,
    "truncated" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "saved_query_id" UUID,
    "dashboard_id" UUID,

    CONSTRAINT "query_runs_pkey" PRIMARY KEY ("id", "created_at")
  ) PARTITION BY RANGE ("created_at");

  CREATE INDEX "query_runs_user_id_id_idx" ON "runs"."query_runs"("user_id", "id");
  CREATE INDEX "query_runs_source_id_id_idx" ON "runs"."query_runs"("source_id", "id");
  CREATE INDEX "query_runs_saved_query_id_idx" ON "runs"."query_runs"("saved_query_id");
  CREATE INDEX "query_runs_dashboard_id_idx" ON "runs"."query_runs"("dashboard_id");
  ALTER TABLE "runs"."query_runs" ADD CONSTRAINT "query_runs_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "sources"."sources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  ALTER TABLE "runs"."query_runs" ADD CONSTRAINT "query_runs_saved_query_id_fkey" FOREIGN KEY ("saved_query_id") REFERENCES "saved_queries"."saved_queries"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  ALTER TABLE "runs"."query_runs" ADD CONSTRAINT "query_runs_dashboard_id_fkey" FOREIGN KEY ("dashboard_id") REFERENCES "dashboards"."dashboards"("id") ON DELETE SET NULL ON UPDATE CASCADE;

  SELECT least(coalesce(date_trunc('month', min("created_at")), this_month), this_month)
    INTO month FROM "runs"."query_runs_unpartitioned";
  WHILE month <= this_month + interval '3 months' LOOP
    EXECUTE format(
      'CREATE TABLE "runs".%I PARTITION OF "runs"."query_runs" FOR VALUES FROM (%L) TO (%L)',
      'query_runs_' || to_char(month, 'YYYY_MM'),
      month,
      month + interval '1 month'
    );
    month := month + interval '1 month';
  END LOOP;

  INSERT INTO "runs"."query_runs" (
    "id", "user_id", "source_id", "entry_point", "query", "duration_ms", "row_count",
    "outcome", "error_code", "truncated", "created_at", "saved_query_id", "dashboard_id"
  )
  SELECT
    "id", "user_id", "source_id", "entry_point", "query", "duration_ms", "row_count",
    "outcome", "error_code", "truncated", "created_at", "saved_query_id", "dashboard_id"
  FROM "runs"."query_runs_unpartitioned";

  DROP TABLE "runs"."query_runs_unpartitioned";
END $$;
