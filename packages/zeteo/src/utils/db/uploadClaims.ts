import { prisma, type Prisma } from "./prisma.js";

/**
 * Inserts the claim of a file for the source unless the file is claimed
 * already; true when it was inserted. A concurrent claim of the same file
 * waits on the first to commit.
 */
export const claim = async (
  vendor: string,
  fileId: string,
  sourceId: string,
  tx?: Prisma.TransactionClient
): Promise<boolean> => {
  const c: Prisma.TransactionClient = tx ?? prisma;
  const inserted = await c.$queryRaw<{ source_id: string }[]>`
    INSERT INTO "uploads"."upload_claims" ("vendor", "file_id", "source_id")
    VALUES (${vendor}, ${fileId}, ${sourceId}::uuid)
    ON CONFLICT ("vendor", "file_id") DO NOTHING
    RETURNING "source_id"::text AS "source_id"`;
  return inserted.length > 0;
};

/** The source holding the claim of a file, or null. */
export const findHolder = async (
  vendor: string,
  fileId: string,
  tx?: Prisma.TransactionClient
): Promise<string | null> => {
  const c: Prisma.TransactionClient = tx ?? prisma;
  const held = await c.uploadClaim.findUnique({
    where: { vendor_fileId: { vendor, fileId } },
    select: { sourceId: true },
  });
  return held?.sourceId ?? null;
};

/** Deletes the source's claims of spreadsheets none of its tables reads from any more (a table its owner removed does not count). */
export const releaseUnusedSheets = async (
  vendor: string,
  sourceId: string,
  tx?: Prisma.TransactionClient
): Promise<void> => {
  const c: Prisma.TransactionClient = tx ?? prisma;
  await c.$executeRaw`
    DELETE FROM "uploads"."upload_claims" c
    WHERE c."source_id" = ${sourceId}::uuid
      AND c."vendor" = ${vendor}
      AND NOT EXISTS (
        SELECT 1 FROM "sources"."source_tables" t
        WHERE t."source_id" = c."source_id"
          AND t."origin"->>'kind' = 'google-sheets'
          AND t."origin"->>'spreadsheetId' = c."file_id"
          AND (t."origin"->>'removed') IS DISTINCT FROM 'true')`;
};

/** Deletes every claim of the source. */
export const releaseAll = async (
  sourceId: string,
  tx?: Prisma.TransactionClient
): Promise<void> => {
  const c: Prisma.TransactionClient = tx ?? prisma;
  await c.uploadClaim.deleteMany({ where: { sourceId } });
};
