import type { PrincipalLimit } from "../../../prisma/generated/client/index.js";
import type { ListWindow } from "../cursor.js";
import type { Principal } from "./grants.js";
import { prisma } from "./prisma.js";

export const findById = (id: string): Promise<PrincipalLimit | null> =>
  prisma.principalLimit.findUnique({ where: { id } });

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
