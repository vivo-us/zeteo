import { diffPrincipals } from "../../sharing/principals.js";
import { prisma, type Prisma } from "./prisma.js";
import type { ListWindow } from "../cursor.js";
import type { Principal } from "./grants.js";
import type {
  SavedQuery,
  SavedQueryShare,
} from "../../../prisma/generated/client/index.js";

/** The client or the open transaction a repository function runs on. */
type Db = Prisma.TransactionClient | typeof prisma;

/** A saved query with the two things that depend on who is asking: when they last ran it, and when it was shared with them. */
export type SavedQueryRow = SavedQuery & {
  userLastRunAt: Date | null;
  sharedAt: Date | null;
};

export interface SavedQueryInput {
  ownerId: string;
  createdBy: string;
  updatedBy: string;
  sourceId: string;
  name: string;
  description: string;
  query: Prisma.InputJsonValue;
  availableForDashboards?: boolean;
  availableOrganizationId?: string | null;
}

export type SavedQueryChanges = Partial<
  Pick<
    SavedQueryInput,
    | "name"
    | "description"
    | "query"
    | "sourceId"
    | "availableForDashboards"
    | "availableOrganizationId"
  >
> & { updatedBy: string };

export const findById = (
  id: string,
  tx: Db = prisma
): Promise<SavedQuery | null> => tx.savedQuery.findUnique({ where: { id } });

/**
 * The saved queries a list window reads (one past the page), and the count of
 * those the filters match. `"mine"` is what `userId` owns; `"shared"` is what is
 * shared with the user or with any of their groups, never what they own.
 * `userLastRunAt` is the user's own last run; `sharedAt` the earliest share
 * that reaches them.
 */
export const listVisibleTo = async (
  options: {
    userId: string;
    groupIds: string[];
    scope: "mine" | "shared";
  },
  window: ListWindow,
  count = false,
  tx: Db = prisma
): Promise<{ rows: SavedQueryRow[]; total?: number }> => {
  const { userId, groupIds, scope } = options;
  const reaching: Prisma.SavedQueryShareWhereInput = {
    OR: [
      { principalType: "user", principalId: userId },
      ...(groupIds.length > 0
        ? [{ principalType: "group" as const, principalId: { in: groupIds } }]
        : []),
    ],
  };
  const scoped: Prisma.SavedQueryWhereInput =
    scope === "mine"
      ? { ownerId: userId }
      : { ownerId: { not: userId }, shares: { some: reaching } };
  const [found, total] = await Promise.all([
    tx.savedQuery.findMany({
      where: { AND: [scoped, window.where] },
      include: {
        userRuns: { where: { userId }, select: { lastRunAt: true } },
        shares: {
          where: reaching,
          select: { createdAt: true },
          orderBy: { createdAt: "asc" },
          take: 1,
        },
      },
      orderBy: window.orderBy as Prisma.SavedQueryOrderByWithRelationInput[],
      take: window.take,
    }),
    count
      ? tx.savedQuery.count({ where: { AND: [scoped, window.countWhere] } })
      : undefined,
  ]);
  const rows = found.map(({ userRuns, shares, ...row }) => ({
    ...row,
    userLastRunAt: userRuns[0]?.lastRunAt ?? null,
    sharedAt: shares[0]?.createdAt ?? null,
  }));
  return { rows, total };
};

/** Every saved query the list window reads (one past the page), and the count of those the filters match. */
export const listAll = async (
  window: ListWindow,
  count = false,
  tx: Db = prisma
): Promise<{ rows: SavedQuery[]; total?: number }> => {
  const [rows, total] = await Promise.all([
    tx.savedQuery.findMany({
      where: window.where,
      orderBy: window.orderBy as Prisma.SavedQueryOrderByWithRelationInput[],
      take: window.take,
    }),
    count ? tx.savedQuery.count({ where: window.countWhere }) : undefined,
  ]);
  return { rows, total };
};

export const create = (
  data: SavedQueryInput,
  tx: Db = prisma
): Promise<SavedQuery> => tx.savedQuery.create({ data });

export const update = (
  id: string,
  data: SavedQueryChanges,
  tx: Db = prisma
): Promise<SavedQuery> => tx.savedQuery.update({ where: { id }, data });

/** Deletes the saved query; its shares and user runs go with it, and the runs that came from it keep their record with no link. */
export const remove = (id: string, tx: Db = prisma): Promise<SavedQuery> =>
  tx.savedQuery.delete({ where: { id } });

export const listShares = (
  id: string,
  tx: Db = prisma
): Promise<SavedQueryShare[]> =>
  tx.savedQueryShare.findMany({
    where: { savedQueryId: id },
    orderBy: [{ createdAt: "asc" }, { principalId: "asc" }],
  });

/** How many shares each saved query has, by id; one with none is 0. */
export const countShares = async (
  ids: readonly string[],
  tx: Db = prisma
): Promise<Map<string, number>> => {
  const counts = new Map(ids.map((id) => [id, 0]));
  if (ids.length === 0) return counts;
  const grouped = await tx.savedQueryShare.groupBy({
    by: ["savedQueryId"],
    where: { savedQueryId: { in: [...ids] } },
    _count: { _all: true },
  });
  for (const g of grouped) counts.set(g.savedQueryId, g._count._all);
  return counts;
};

/** Makes the shares exactly `principals`; resolves who was added and who removed. Shares already there keep their `createdBy` and `createdAt`. */
export const replaceShares = async (
  tx: Db,
  savedQueryId: string,
  principals: Principal[],
  createdBy: string
): Promise<{ added: Principal[]; removed: Principal[] }> => {
  const existing = await tx.savedQueryShare.findMany({
    where: { savedQueryId },
  });
  const { added, removed } = diffPrincipals(
    existing.map((s) => ({ type: s.principalType, id: s.principalId })),
    principals
  );
  if (removed.length > 0) {
    await tx.savedQueryShare.deleteMany({
      where: {
        savedQueryId,
        OR: removed.map((p) => ({
          principalType: p.type,
          principalId: p.id,
        })),
      },
    });
  }
  if (added.length > 0) {
    await tx.savedQueryShare.createMany({
      data: added.map((p) => ({
        savedQueryId,
        principalType: p.type,
        principalId: p.id,
        createdBy,
      })),
    });
  }
  return { added, removed };
};

/**
 * Hands the saved query to `newOwnerId`. `keepAccessFor` (the previous owner)
 * gets a user share so they keep reading it, or null for none. A share the new
 * owner held is dropped, as an owner needs none.
 */
export const transfer = async (
  tx: Db,
  id: string,
  newOwnerId: string,
  keepAccessFor: string | null,
  actorId: string
): Promise<SavedQuery> => {
  const updated = await tx.savedQuery.update({
    where: { id },
    data: { ownerId: newOwnerId, updatedBy: actorId },
  });
  await tx.savedQueryShare.deleteMany({
    where: {
      savedQueryId: id,
      principalType: "user",
      principalId: newOwnerId,
    },
  });
  if (keepAccessFor !== null && keepAccessFor !== newOwnerId) {
    await tx.savedQueryShare.upsert({
      where: {
        savedQueryId_principalType_principalId: {
          savedQueryId: id,
          principalType: "user",
          principalId: keepAccessFor,
        },
      },
      create: {
        savedQueryId: id,
        principalType: "user",
        principalId: keepAccessFor,
        createdBy: newOwnerId,
      },
      update: {},
    });
  }
  return updated;
};

/** Records a run: the saved query's own last run and the user's. */
export const stampRun = async (
  savedQueryId: string,
  userId: string,
  at: Date,
  tx?: Prisma.TransactionClient
): Promise<void> => {
  const c = tx ?? prisma;
  // Raw, so `updatedAt` (when it was last edited) stays as it is, and a
  // saved query deleted meanwhile is skipped, not an error.
  await c.$executeRaw`UPDATE "saved_queries"."saved_queries" SET last_run_at = ${at} WHERE id = ${savedQueryId}::uuid`;
  await c.$executeRaw`INSERT INTO "saved_queries"."saved_query_user_runs" (saved_query_id, user_id, last_run_at)
    SELECT id, ${userId}::uuid, ${at} FROM "saved_queries"."saved_queries" WHERE id = ${savedQueryId}::uuid
    ON CONFLICT (saved_query_id, user_id) DO UPDATE SET last_run_at = EXCLUDED.last_run_at`;
};

/** Locks the saved query's row until the transaction ends. */
export const lockRow = async (
  tx: Prisma.TransactionClient,
  id: string
): Promise<void> => {
  await tx.$queryRaw`SELECT "id" FROM "saved_queries"."saved_queries" WHERE "id" = ${id}::uuid FOR UPDATE`;
};

/** The slugs of the sources `ids` name, by id. */
export const sourceSlugs = async (
  ids: readonly string[]
): Promise<Map<string, string>> =>
  new Map(
    (
      await prisma.source.findMany({
        where: { id: { in: [...ids] } },
        select: { id: true, slug: true },
      })
    ).map((s) => [s.id, s.slug])
  );

const reaching = (
  userId: string,
  groupIds: readonly string[]
): Prisma.SavedQueryShareWhereInput => ({
  OR: [
    { principalType: "user", principalId: userId },
    ...(groupIds.length > 0
      ? [
          {
            principalType: "group" as const,
            principalId: { in: [...groupIds] },
          },
        ]
      : []),
  ],
});

/** `rows` with what depends on `userId`: their own last run, and the earliest share that reaches them (null for none). */
export const withViewer = async (
  rows: SavedQuery[],
  userId: string,
  groupIds: readonly string[],
  tx: Db = prisma
): Promise<SavedQueryRow[]> => {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const [runs, shares] = await Promise.all([
    tx.savedQueryUserRun.findMany({
      where: { userId, savedQueryId: { in: ids } },
      select: { savedQueryId: true, lastRunAt: true },
    }),
    tx.savedQueryShare.findMany({
      where: { savedQueryId: { in: ids }, ...reaching(userId, groupIds) },
      select: { savedQueryId: true, createdAt: true },
      orderBy: { createdAt: "asc" },
    }),
  ]);
  const ran = new Map(runs.map((r) => [r.savedQueryId, r.lastRunAt]));
  const shared = new Map<string, Date>();
  for (const s of shares) {
    if (!shared.has(s.savedQueryId)) shared.set(s.savedQueryId, s.createdAt);
  }
  return rows.map((row) => ({
    ...row,
    userLastRunAt: ran.get(row.id) ?? null,
    sharedAt: shared.get(row.id) ?? null,
  }));
};

/** Whether the saved query is shared with the user, or with one of `groupIds`. */
export const isSharedWith = async (
  id: string,
  userId: string,
  groupIds: readonly string[],
  tx: Db = prisma
): Promise<boolean> =>
  (await tx.savedQueryShare.count({
    where: { savedQueryId: id, ...reaching(userId, groupIds) },
  })) > 0;

/** The names of those of `ids` the user owns or that are shared with them or one of `groupIds`, by id: one read. */
export const namesVisibleTo = async (
  ids: readonly string[],
  userId: string,
  groupIds: readonly string[],
  tx: Db = prisma
): Promise<Map<string, string>> => {
  if (ids.length === 0) return new Map();
  const rows = await tx.savedQuery.findMany({
    where: {
      id: { in: [...ids] },
      OR: [
        { ownerId: userId },
        { shares: { some: reaching(userId, groupIds) } },
      ],
    },
    select: { id: true, name: true },
  });
  return new Map(rows.map((r) => [r.id, r.name]));
};

/**
 * Those of `ids` the user may open (what `findForViewer` admits): owned,
 * shared with them or a group of theirs, or available for dashboards in
 * `organizationId` (null matches null). One read.
 */
export const openableAmong = async (
  ids: readonly string[],
  userId: string,
  groupIds: readonly string[],
  organizationId: string | null,
  tx: Db = prisma
): Promise<Set<string>> => {
  if (ids.length === 0) return new Set();
  const rows = await tx.savedQuery.findMany({
    where: {
      id: { in: [...ids] },
      OR: [
        { ownerId: userId },
        { shares: { some: reaching(userId, groupIds) } },
        {
          availableForDashboards: true,
          availableOrganizationId: organizationId,
        },
      ],
    },
    select: { id: true },
  });
  return new Set(rows.map((r) => r.id));
};

/** The names of those of `ids` that exist, by id: one read. */
export const namesOf = async (
  ids: readonly string[],
  tx: Db = prisma
): Promise<Map<string, string>> => {
  if (ids.length === 0) return new Map();
  const rows = await tx.savedQuery.findMany({
    where: { id: { in: [...ids] } },
    select: { id: true, name: true },
  });
  return new Map(rows.map((r) => [r.id, r.name]));
};

/**
 * Saved queries their owners made available for dashboards in `organizationId`
 * (null matches null), never those `excludeOwnerId` owns, for a list window
 * (one past the page), and the count of those the filters match.
 */
export const listAvailable = async (
  options: { organizationId: string | null; excludeOwnerId: string },
  window: ListWindow,
  count = false,
  tx: Db = prisma
): Promise<{ rows: SavedQuery[]; total?: number }> => {
  const { organizationId, excludeOwnerId } = options;
  const scoped: Prisma.SavedQueryWhereInput = {
    availableForDashboards: true,
    availableOrganizationId: organizationId,
    ownerId: { not: excludeOwnerId },
  };
  const [rows, total] = await Promise.all([
    tx.savedQuery.findMany({
      where: { AND: [scoped, window.where] },
      orderBy: window.orderBy as Prisma.SavedQueryOrderByWithRelationInput[],
      take: window.take,
    }),
    count
      ? tx.savedQuery.count({ where: { AND: [scoped, window.countWhere] } })
      : undefined,
  ]);
  return { rows, total };
};

/** Those of `ids` that exist, in one read. */
export const findByIds = (
  ids: readonly string[],
  tx: Db = prisma
): Promise<SavedQuery[]> =>
  ids.length === 0
    ? Promise.resolve([])
    : tx.savedQuery.findMany({ where: { id: { in: [...ids] } } });
