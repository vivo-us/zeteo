import type { Source } from "../../../prisma/generated/client/index.js";
import { prisma, type Prisma } from "./prisma.js";
import type { ListWindow } from "../cursor.js";
import env from "../../env.js";

export const findById = (
  id: string,
  tx?: Prisma.TransactionClient
): Promise<Source | null> =>
  (tx ?? prisma).source.findUnique({ where: { id } });

export const findByIdOrThrow = (
  id: string,
  tx: Prisma.TransactionClient
): Promise<Source> => tx.source.findUniqueOrThrow({ where: { id } });

export const create = (
  data: Prisma.SourceUncheckedCreateInput,
  tx: Prisma.TransactionClient
): Promise<Source> => tx.source.create({ data });

/** Changes an unarchived source; resolves how many rows changed (0 when it was archived meanwhile). */
export const updateActive = async (
  id: string,
  data: Prisma.SourceUncheckedUpdateManyInput & { updatedBy: string },
  tx: Prisma.TransactionClient
): Promise<number> => {
  const { count } = await tx.source.updateMany({
    where: { id, archivedAt: null },
    data,
  });
  return count;
};

/** Archives an unarchived source; resolves how many rows changed (0 when it was archived already). */
export const archive = (
  id: string,
  at: Date,
  actorId: string,
  tx: Prisma.TransactionClient
): Promise<number> =>
  updateActive(
    id,
    { archivedAt: at, archivedBy: actorId, updatedBy: actorId },
    tx
  );

export const findBySlug = (slug: string): Promise<Source | null> =>
  prisma.source.findUnique({ where: { slug } });

/** The sources a list window reads (one past the page), and the count of those the filters match. */
export const listPage = async (
  window: ListWindow,
  count = false
): Promise<{ rows: Source[]; total?: number }> => {
  const [rows, total] = await Promise.all([
    prisma.source.findMany({
      where: window.where,
      orderBy: window.orderBy,
      take: window.take,
    }),
    count ? prisma.source.count({ where: window.countWhere }) : undefined,
  ]);
  return { rows, total };
};

/**
 * Whether an upload source has Google Sheets tables (live or missing, not
 * removed by their owner): only such a source syncs. One whose tables are all
 * missing keeps syncing, so a restored tab brings its table back.
 */
export const hasSheetsTables = async (sourceId: string): Promise<boolean> => {
  const found = await prisma.$queryRaw<unknown[]>`
    SELECT 1 FROM "sources"."source_tables"
    WHERE "source_id" = ${sourceId}::uuid
      AND "origin"->>'kind' = 'google-sheets'
      AND ("origin"->>'removed') IS DISTINCT FROM 'true'
    LIMIT 1`;
  return found.length > 0;
};

/**
 * Whether an upload source with Google Sheets tables is due a sync at `now`: it has an interval,
 * and no attempt (good or failed) within it. A failing source is so retried
 * once per interval.
 */
export const syncIsDue = (
  row: Pick<Source, "syncIntervalMinutes" | "lastSyncAttemptAt">,
  now: Date
): boolean =>
  row.syncIntervalMinutes !== null &&
  (row.lastSyncAttemptAt === null ||
    row.lastSyncAttemptAt.getTime() <
      now.getTime() - row.syncIntervalMinutes * 60_000);

/**
 * The unarchived sources due for the scheduled check, the longest-waiting
 * first: database sources never refreshed or last refreshed before
 * `olderThan`, then upload sources with Google Sheets tables whose sync interval has passed at
 * `now` (`syncIsDue`) and that have Sheets tables (`hasSheetsTables`),
 * while uploads are on (`UPLOADS_READER_URL`). A source of files only never
 * is: its uploads keep it.
 */
export const listDue = async (
  olderThan: Date,
  now: Date
): Promise<Source[]> => {
  const databases = await prisma.source.findMany({
    where: {
      archivedAt: null,
      type: { not: "upload" },
      OR: [{ lastRefreshedAt: null }, { lastRefreshedAt: { lt: olderThan } }],
    },
    orderBy: [
      { lastRefreshedAt: { sort: "asc", nulls: "first" } },
      { id: "asc" },
    ],
  });
  // Sheets tables are synced only while uploads are on.
  if (!env.UPLOADS_READER_URL) return databases;
  // The interval is per source, which Prisma's filters cannot compare with.
  // Timestamps are stored as UTC without a zone.
  const due = await prisma.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "sources"."sources" s
    WHERE "type" = 'upload' AND "archived_at" IS NULL
      AND "sync_interval_minutes" IS NOT NULL
      AND EXISTS (SELECT 1 FROM "sources"."source_tables" t
        WHERE t."source_id" = s."id"
          AND t."origin"->>'kind' = 'google-sheets'
          AND (t."origin"->>'removed') IS DISTINCT FROM 'true')
      AND ("last_sync_attempt_at" IS NULL
        OR "last_sync_attempt_at" < (${now.toISOString()}::timestamptz AT TIME ZONE 'UTC') - make_interval(mins => "sync_interval_minutes"))`;
  const sheets = await prisma.source.findMany({
    where: { id: { in: due.map((d) => d.id) } },
    orderBy: [
      { lastSyncAttemptAt: { sort: "asc", nulls: "first" } },
      { id: "asc" },
    ],
  });
  return [...databases, ...sheets];
};

/** The slugs of the unarchived sources among `ids`. */
export const listSlugs = async (ids: Iterable<string>): Promise<string[]> =>
  (
    await prisma.source.findMany({
      where: { id: { in: [...ids] }, archivedAt: null },
      select: { slug: true },
    })
  ).map((s) => s.slug);

/**
 * Per source among `ids`, the distinct principals its tables are granted to
 * (`"user:<id>"`, `"group:<id>"`), an upload source's owner grants left out.
 */
export const grantedPrincipals = async (
  ids: string[]
): Promise<Map<string, Set<string>>> => {
  const grants = await prisma.grant.findMany({
    where: { table: { sourceId: { in: ids } }, ownerGrant: false },
    select: {
      principalType: true,
      principalId: true,
      table: { select: { sourceId: true } },
    },
  });
  const principals = new Map<string, Set<string>>();
  for (const g of grants) {
    const set = principals.get(g.table.sourceId) ?? new Set<string>();
    set.add(`${g.principalType}:${g.principalId}`);
    principals.set(g.table.sourceId, set);
  }
  return principals;
};

/** Per source among `ids`, when a live table of it was last synced or loaded. */
export const lastLoads = async (ids: string[]): Promise<Map<string, Date>> => {
  const loads = await prisma.sourceTable.groupBy({
    by: ["sourceId"],
    where: {
      sourceId: { in: ids },
      missingSince: null,
      lastSyncedAt: { not: null },
    },
    _max: { lastSyncedAt: true },
  });
  return new Map(
    loads
      .filter((l) => l._max.lastSyncedAt !== null)
      .map((l) => [l.sourceId, l._max.lastSyncedAt!])
  );
};

/** The Google Sheets tables of the sources among `ids`, by name, with what their sync state is read from. */
export const sheetsTables = (ids: string[]) =>
  prisma.sourceTable.findMany({
    where: {
      sourceId: { in: ids },
      origin: { path: ["kind"], equals: "google-sheets" },
    },
    select: {
      id: true,
      sourceId: true,
      name: true,
      origin: true,
      missingSince: true,
      lastSyncedAt: true,
      lastSyncError: true,
    },
    orderBy: { name: "asc" },
  });

/** What a refresh records on the source: active, the time and, when measured, the size of its schemas. */
export const markRefreshed = async (
  id: string,
  at: Date,
  size: { bytes: number; measuredAt: Date } | null | undefined,
  tx: Prisma.TransactionClient
): Promise<void> => {
  await tx.source.update({
    where: { id },
    data: {
      status: "active",
      lastRefreshedAt: at,
      // Kept as it was when the source would not tell: the last
      // measurement stands, dated by when it was taken.
      ...(size && {
        sizeBytes: BigInt(size.bytes),
        sizeMeasuredAt: size.measuredAt,
      }),
    },
  });
};

/** Marks the source unreachable, only while no refresh has landed and its settings have not changed since `row` was read. */
export const markUnreachable = async (
  row: Pick<Source, "id" | "lastRefreshedAt" | "updatedAt">
): Promise<void> => {
  await prisma.source.updateMany({
    where: {
      id: row.id,
      lastRefreshedAt: row.lastRefreshedAt,
      updatedAt: row.updatedAt,
    },
    data: { status: "unreachable" },
  });
};

/** The unarchived upload sources among `ids`, with their owners. */
export const listUploadOwners = (
  ids: string[]
): Promise<{ id: string; ownerId: string | null }[]> =>
  prisma.source.findMany({
    where: { id: { in: ids }, type: "upload", archivedAt: null },
    select: { id: true, ownerId: true },
  });

/**
 * Blocks (keeping the time of an earlier block) or unblocks writes on every
 * unarchived upload source of the owner.
 */
export const setOwnerWritesBlocked = async (
  ownerId: string,
  blocked: boolean,
  now: Date
): Promise<void> => {
  const where = { ownerId, type: "upload" as const, archivedAt: null };
  if (blocked) {
    await prisma.source.updateMany({
      where: { ...where, writesBlockedAt: null },
      data: { writesBlockedAt: now },
    });
  } else {
    await prisma.source.updateMany({
      where: { ...where, writesBlockedAt: { not: null } },
      data: { writesBlockedAt: null },
    });
  }
};

/** Records the measured size of an upload source. */
export const setMeasuredSize = async (
  id: string,
  bytes: number,
  now: Date
): Promise<void> => {
  await prisma.source.updateMany({
    where: { id, archivedAt: null },
    data: { sizeBytes: BigInt(bytes), sizeMeasuredAt: now },
  });
};

/** The owners with an unarchived upload source whose writes are blocked. */
export const listBlockedOwners = async (): Promise<string[]> =>
  (
    await prisma.source.findMany({
      where: {
        type: "upload",
        archivedAt: null,
        writesBlockedAt: { not: null },
        ownerId: { not: null },
      },
      select: { ownerId: true },
      distinct: ["ownerId"],
    })
  ).map((s) => s.ownerId!);
