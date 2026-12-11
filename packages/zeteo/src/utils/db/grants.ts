import { prisma, type Prisma } from "./prisma.js";
import type { ListWindow } from "../cursor.js";
import type {
  Grant,
  GrantColumn,
  PrincipalType,
} from "../../../prisma/generated/client/index.js";

export interface Principal {
  type: PrincipalType;
  id: string;
}

export type GrantWithColumns = Grant & {
  columns: GrantColumn[];
  table: { sourceId: string; source: { archivedAt: Date | null } };
};

const withColumns = {
  columns: true,
  table: {
    select: {
      sourceId: true,
      source: { select: { archivedAt: true } },
    },
  },
} as const;

/** What a grant's view shows: its columns in table order with their names, and its table with the source's slug. */
export const detailInclude = {
  columns: {
    include: { column: true },
    orderBy: { column: { position: "asc" } },
  },
  table: { include: { source: { select: { id: true, slug: true } } } },
} as const;

export type GrantDetail = Prisma.GrantGetPayload<{
  include: typeof detailInclude;
}>;

export const findById = (
  id: string,
  tx?: Prisma.TransactionClient
): Promise<Grant | null> => (tx ?? prisma).grant.findUnique({ where: { id } });

export const findDetailById = (id: string): Promise<GrantDetail | null> =>
  prisma.grant.findUnique({ where: { id }, include: detailInclude });

/** Every grant held by any of the principals, with its column ids and its table's source. */
export const listForPrincipals = (
  principals: Principal[]
): Promise<GrantWithColumns[]> =>
  principals.length === 0
    ? Promise.resolve([])
    : prisma.grant.findMany({
        where: {
          OR: principals.map((p) => ({
            principalType: p.type,
            principalId: p.id,
          })),
        },
        include: withColumns,
        orderBy: { id: "asc" },
      });

/** The grants a list window reads (one past the page, to tell whether another follows), and the count of those the filters match. */
export const listPage = async (
  window: ListWindow,
  count = false
): Promise<{ rows: GrantDetail[]; total?: number }> => {
  const [rows, total] = await Promise.all([
    prisma.grant.findMany({
      where: window.where,
      include: detailInclude,
      orderBy: window.orderBy,
      take: window.take,
    }),
    count ? prisma.grant.count({ where: window.countWhere }) : undefined,
  ]);
  return { rows, total };
};

/** The grants whose rule uses the key and that a caller's access counts: on a live source, with at least one column. */
export const listCountedUsingKey = (
  keyId: string
): Promise<Array<Pick<Grant, "id" | "principalType" | "principalId">>> =>
  prisma.grant.findMany({
    where: {
      identityKeyIds: { has: keyId },
      table: { source: { archivedAt: null } },
      OR: [{ allColumns: true }, { columns: { some: {} } }],
    },
    select: { id: true, principalType: true, principalId: true },
    orderBy: { id: "asc" },
  });

/** The table's id, kind and columns (in table order), for an access report; null when there is no such table. */
export const findTableWithColumns = (tableId: string) =>
  prisma.sourceTable.findUnique({
    where: { id: tableId },
    select: {
      id: true,
      origin: true,
      columns: {
        select: {
          id: true,
          name: true,
          type: true,
          nativeType: true,
          position: true,
        },
        orderBy: { position: "asc" },
      },
    },
  });

/**
 * The grants on the table held by the user or by any of the groups, on a
 * live source, with each one's column count.
 */
export const listOnTableFor = (
  tableId: string,
  userId: string,
  groupIds: string[]
) =>
  prisma.grant.findMany({
    where: {
      tableId,
      table: { source: { archivedAt: null } },
      OR: [
        { principalType: "user", principalId: userId },
        ...(groupIds.length === 0
          ? []
          : [
              {
                principalType: "group" as const,
                principalId: { in: groupIds },
              },
            ]),
      ],
    },
    select: {
      id: true,
      principalType: true,
      principalId: true,
      allColumns: true,
      canWrite: true,
      rowAccess: true,
      rowRule: true,
      rowRuleDescription: true,
      _count: { select: { columns: true } },
    },
    orderBy: { id: "asc" },
  });

/** The row-rule grants on the table held by any of the groups, on a live source. */
export const listRuledOfGroups = (tableId: string, groupIds: string[]) =>
  prisma.grant.findMany({
    where: {
      tableId,
      table: { source: { archivedAt: null } },
      rowAccess: "rule",
      principalType: "group",
      principalId: { in: groupIds },
    },
    select: {
      principalId: true,
      allColumns: true,
      _count: { select: { columns: true } },
    },
  });

/** The source of the grant's table; null when there is no such grant. */
export const findSourceIdOf = async (
  id: string,
  tx?: Prisma.TransactionClient
): Promise<string | null> =>
  (
    await (tx ?? prisma).grant.findUnique({
      where: { id },
      select: { table: { select: { sourceId: true } } },
    })
  )?.table.sourceId ?? null;

/** The source of a table; null when there is no such table. */
export const findSourceIdOfTable = async (
  tableId: string
): Promise<string | null> =>
  (
    await prisma.sourceTable.findUnique({
      where: { id: tableId },
      select: { sourceId: true },
    })
  )?.sourceId ?? null;

/** The columns by id that rules name, with what resolving a rule needs of each. */
export const listColumnsForRules = (columnIds: string[]) =>
  prisma.sourceColumn.findMany({
    where: { id: { in: columnIds } },
    select: {
      id: true,
      tableId: true,
      name: true,
      type: true,
      nativeType: true,
      missingSince: true,
    },
  });

/** The names and whether missing of the columns by id, for showing a stored rule. */
export const listColumnNames = (columnIds: string[]) =>
  prisma.sourceColumn.findMany({
    where: { id: { in: columnIds } },
    select: { id: true, name: true, missingSince: true },
  });

/** The table's columns a rule may name, by name. */
export const listColumnsOfTable = (
  tableId: string,
  tx: Prisma.TransactionClient
) =>
  tx.sourceColumn.findMany({
    where: { tableId },
    select: { id: true, name: true, type: true, missingSince: true },
  });

/** How many of `columnIds` are columns of the table. */
export const countColumnsOfTable = (
  tableId: string,
  columnIds: string[],
  tx: Prisma.TransactionClient
): Promise<number> =>
  tx.sourceColumn.count({ where: { tableId, id: { in: columnIds } } });

/** The table with its source's archive state, for a new grant. */
export const findTableWithSource = (
  tableId: string,
  tx: Prisma.TransactionClient
) =>
  tx.sourceTable.findUnique({
    where: { id: tableId },
    include: { source: { select: { archivedAt: true } } },
  });

/** Locks the grant's row (`FOR UPDATE`); false when there is none. */
export const lock = async (
  id: string,
  tx: Prisma.TransactionClient
): Promise<boolean> => {
  const rows = await tx.$queryRaw<
    Array<{ id: string }>
  >`SELECT "id" FROM "grants"."grants" WHERE "id" = ${id}::uuid FOR UPDATE`;
  return rows.length > 0;
};

export const findDetailByIdOrThrow = (
  id: string,
  tx: Prisma.TransactionClient
): Promise<GrantDetail> =>
  tx.grant.findUniqueOrThrow({ where: { id }, include: detailInclude });

/** The grant with its table and the table's source. */
export const findWithSource = (id: string, tx: Prisma.TransactionClient) =>
  tx.grant.findUnique({
    where: { id },
    include: { table: { include: { source: true } } },
  });

/** The grant with its columns and its table's source id. */
export const findWithColumns = (id: string, tx: Prisma.TransactionClient) =>
  tx.grant.findUnique({
    where: { id },
    include: { table: { select: { sourceId: true } }, columns: true },
  });

/** The id of the principal's grant on the table, when it has one. */
export const findIdOfPrincipalOnTable = async (
  principal: Principal,
  tableId: string,
  tx: Prisma.TransactionClient
): Promise<string | null> =>
  (
    await tx.grant.findFirst({
      where: {
        principalType: principal.type,
        principalId: principal.id,
        tableId,
      },
      select: { id: true },
    })
  )?.id ?? null;

export const create = (
  data: Prisma.GrantUncheckedCreateInput,
  tx: Prisma.TransactionClient
): Promise<Grant> => tx.grant.create({ data });

export const update = (
  id: string,
  data: Prisma.GrantUncheckedUpdateInput & { updatedBy: string },
  tx: Prisma.TransactionClient
): Promise<Grant> => tx.grant.update({ where: { id }, data });

/** Replaces the grant's listed columns with `columnIds`. */
export const replaceColumns = async (
  grantId: string,
  columnIds: string[],
  tx: Prisma.TransactionClient
): Promise<void> => {
  await tx.grantColumn.deleteMany({ where: { grantId } });
  await tx.grantColumn.createMany({
    data: columnIds.map((columnId) => ({ grantId, columnId })),
  });
};

/** Removes the grant; its columns go with it (ON DELETE CASCADE). */
export const remove = async (
  id: string,
  tx: Prisma.TransactionClient
): Promise<void> => {
  await tx.grant.delete({ where: { id } });
};
