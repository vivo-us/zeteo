-- AlterTable
ALTER TABLE "grants"."grants" ADD COLUMN     "can_write" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "sources"."relations" ADD COLUMN     "enforced" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "sources"."source_columns" ADD COLUMN     "managed" JSONB;

-- AlterTable
ALTER TABLE "sources"."sources" ADD COLUMN     "writes_blocked_at" TIMESTAMP(3);

-- A writing grant covers every column.
ALTER TABLE "grants"."grants" ADD CONSTRAINT "grants_can_write_all_columns" CHECK (NOT can_write OR all_columns);
