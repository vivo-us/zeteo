-- One Postgres schema per data area (standards 5.4). Moves every table and
-- enum type out of "zeteo" into the schema of the routes/v1 area that owns it;
-- nothing is dropped or copied, so rows, indexes, constraints and foreign keys
-- are untouched. Prisma would have dropped and recreated the tables, so this
-- is written by hand.

CREATE SCHEMA IF NOT EXISTS "sources";

CREATE SCHEMA IF NOT EXISTS "grants";

CREATE SCHEMA IF NOT EXISTS "runs";

CREATE SCHEMA IF NOT EXISTS "uploads";

CREATE SCHEMA IF NOT EXISTS "principal_limits";

CREATE SCHEMA IF NOT EXISTS "saved_queries";

CREATE SCHEMA IF NOT EXISTS "dashboards";

CREATE SCHEMA IF NOT EXISTS "connections";

CREATE SCHEMA IF NOT EXISTS "calendar";

ALTER TYPE "zeteo"."source_type" SET SCHEMA "sources";
ALTER TYPE "zeteo"."source_status" SET SCHEMA "sources";
ALTER TYPE "zeteo"."table_kind" SET SCHEMA "sources";
ALTER TYPE "zeteo"."column_type" SET SCHEMA "sources";
ALTER TYPE "zeteo"."relation_origin" SET SCHEMA "sources";
ALTER TYPE "zeteo"."principal_type" SET SCHEMA "grants";
ALTER TYPE "zeteo"."entry_point" SET SCHEMA "runs";
ALTER TYPE "zeteo"."run_outcome" SET SCHEMA "runs";
ALTER TYPE "zeteo"."row_access" SET SCHEMA "grants";
ALTER TYPE "zeteo"."dashboard_theme" SET SCHEMA "dashboards";
ALTER TYPE "zeteo"."panel_kind" SET SCHEMA "dashboards";
ALTER TABLE "zeteo"."sources" SET SCHEMA "sources";
ALTER TABLE "zeteo"."source_tables" SET SCHEMA "sources";
ALTER TABLE "zeteo"."source_columns" SET SCHEMA "sources";
ALTER TABLE "zeteo"."relations" SET SCHEMA "sources";
ALTER TABLE "zeteo"."grants" SET SCHEMA "grants";
ALTER TABLE "zeteo"."identity_keys" SET SCHEMA "grants";
ALTER TABLE "zeteo"."identity_values" SET SCHEMA "grants";
ALTER TABLE "zeteo"."upload_stagings" SET SCHEMA "uploads";
ALTER TABLE "zeteo"."upload_claims" SET SCHEMA "uploads";
ALTER TABLE "zeteo"."grant_columns" SET SCHEMA "grants";
ALTER TABLE "zeteo"."principal_limits" SET SCHEMA "principal_limits";
ALTER TABLE "zeteo"."query_runs" SET SCHEMA "runs";
ALTER TABLE "zeteo"."saved_queries" SET SCHEMA "saved_queries";
ALTER TABLE "zeteo"."saved_query_shares" SET SCHEMA "saved_queries";
ALTER TABLE "zeteo"."saved_query_user_runs" SET SCHEMA "saved_queries";
ALTER TABLE "zeteo"."dashboards" SET SCHEMA "dashboards";
ALTER TABLE "zeteo"."dashboard_panels" SET SCHEMA "dashboards";
ALTER TABLE "zeteo"."dashboard_shares" SET SCHEMA "dashboards";
ALTER TABLE "zeteo"."saved_panels" SET SCHEMA "dashboards";
ALTER TABLE "zeteo"."saved_panel_shares" SET SCHEMA "dashboards";
ALTER TABLE "zeteo"."connections" SET SCHEMA "connections";
ALTER TABLE "zeteo"."calendar" SET SCHEMA "calendar";
ALTER TABLE "zeteo"."calendar_holidays" SET SCHEMA "calendar";
ALTER TABLE "zeteo"."measures" SET SCHEMA "sources";
ALTER TABLE "zeteo"."metrics" SET SCHEMA "sources";
ALTER TABLE "zeteo"."measure_editors" SET SCHEMA "sources";

-- Fails, and so rolls this migration back, if anything is left in "zeteo".
DROP SCHEMA "zeteo";
