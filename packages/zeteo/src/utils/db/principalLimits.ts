import type { PrincipalLimit } from "../../../prisma/generated/client/index.js";
import { prisma, type Prisma } from "./prisma.js";
import type { ListWindow } from "../cursor.js";
import type { Principal } from "./grants.js";

export const findById = (
  id: string,
  tx?: Prisma.TransactionClient
): Promise<PrincipalLimit | null> =>
  (tx ?? prisma).principalLimit.findUnique({ where: { id } });

/** The limit rows of any of the principals, in one query. */
export const listForPrincipals = (
  principals: Principal[]
): Promise<PrincipalLimit[]> =>
  principals.length === 0
    ? Promise.resolve([])
    : prisma.principalLimit.findMany({
        where: {
          OR: principals.map((p) => ({
            principalType: p.type,
            principalId: p.id,
          })),
        },
      });

/** The limits a list window reads (one past the page, to tell whether another follows), and the count of those the filters match. */
export const listPage = async (
  window: ListWindow,
  count = false
): Promise<{ rows: PrincipalLimit[]; total?: number }> => {
  const [rows, total] = await Promise.all([
    prisma.principalLimit.findMany({
      where: window.where,
      orderBy: window.orderBy,
      take: window.take,
    }),
    count
      ? prisma.principalLimit.count({ where: window.countWhere })
      : undefined,
  ]);
  return { rows, total };
};

export const findIdOfPrincipal = async (
  principal: Principal,
  tx: Prisma.TransactionClient
): Promise<string | null> =>
  (
    await tx.principalLimit.findUnique({
      where: {
        principalType_principalId: {
          principalType: principal.type,
          principalId: principal.id,
        },
      },
      select: { id: true },
    })
  )?.id ?? null;

export const create = (
  data: {
    principalType: Principal["type"];
    principalId: string;
    queryConcurrency: number | null;
    exportConcurrency: number | null;
    createdBy: string;
    updatedBy: string;
  },
  tx: Prisma.TransactionClient
): Promise<PrincipalLimit> => tx.principalLimit.create({ data });

/** Locks the row (`FOR UPDATE`) so concurrent changes take turns. */
export const lock = async (
  id: string,
  tx: Prisma.TransactionClient
): Promise<void> => {
  await tx.$queryRaw`SELECT "id" FROM "principal_limits"."principal_limits" WHERE "id" = ${id}::uuid FOR UPDATE`;
};

export const update = (
  id: string,
  data: {
    queryConcurrency: number | null;
    exportConcurrency: number | null;
    updatedBy: string;
  },
  tx: Prisma.TransactionClient
): Promise<PrincipalLimit> => tx.principalLimit.update({ where: { id }, data });

/** Removes the row; whether it was there (a concurrent removal may have taken it). */
export const remove = async (
  id: string,
  tx: Prisma.TransactionClient
): Promise<boolean> => {
  const { count } = await tx.principalLimit.deleteMany({ where: { id } });
  return count > 0;
};
