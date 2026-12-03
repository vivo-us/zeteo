import type {
  QueryRun,
  RunOutcome,
} from "../../../prisma/generated/client/index.js";
import type { ListWindow } from "../cursor.js";
import { prisma, type Prisma } from "./prisma.js";

/** The runs a list window reads (one past the page, to tell whether another follows). */
export const listPage = (window: ListWindow): Promise<QueryRun[]> =>
  prisma.queryRun.findMany({
    where: window.where,
    orderBy: window.orderBy,
    take: window.take,
  });

/** Exports still `running` that started before `cutoff`, oldest first, after the `after` id. */
export const listRunningExportsBefore = (
  cutoff: Date,
  after: string | undefined,
  limit: number
) =>
  prisma.queryRun.findMany({
    where: {
      outcome: "running",
      entryPoint: "export",
      createdAt: { lt: cutoff },
      sourceId: { not: null },
      ...(after && { id: { gt: after } }),
    },
    orderBy: { id: "asc" },
    take: limit,
  });

/** Deletes up to `limit` runs created before `cutoff`, never a `running` one; resolves how many. */
export const deleteFinishedBefore = async (
  cutoff: Date,
  limit: number
): Promise<number> => {
  const ids = await prisma.queryRun.findMany({
    where: { createdAt: { lt: cutoff }, outcome: { not: "running" } },
    orderBy: { id: "asc" },
    take: limit,
    select: { id: true },
  });
  if (ids.length === 0) return 0;
  const { count } = await prisma.queryRun.deleteMany({
    where: { id: { in: ids.map((r) => r.id) }, outcome: { not: "running" } },
  });
  return count;
};

/** What a run is stored as; `query` is the body as the caller sent it. */
export interface RunData {
  userId: string;
  sourceId: string | null;
  entryPoint: QueryRun["entryPoint"];
  query: unknown;
  durationMs: number;
  rowCount: number | null;
  outcome: RunOutcome;
  errorCode: string | null;
  truncated: boolean;
  savedQueryId: string | null;
  dashboardId: string | null;
}

/** Stores a run; resolves its id. */
export const create = async (
  run: RunData,
  tx: Prisma.TransactionClient
): Promise<string> =>
  (
    await tx.queryRun.create({
      data: { ...run, query: run.query as Prisma.InputJsonValue },
      select: { id: true },
    })
  ).id;

/** Closes a run that is still `running`; resolves how many rows changed (0 when something else closed it). */
export const closeRunning = async (
  id: string,
  end: {
    durationMs: number;
    rowCount: number | null;
    outcome: RunOutcome;
    errorCode: string | null;
    truncated: boolean;
  },
  tx: Prisma.TransactionClient
): Promise<number> => {
  const { count } = await tx.queryRun.updateMany({
    where: { id, outcome: "running" },
    data: end,
  });
  return count;
};
