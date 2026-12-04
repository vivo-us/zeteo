import { prisma, type Prisma } from "./prisma.js";
import type { ListWindow } from "../cursor.js";
import type {
  QueryRun,
  RunOutcome,
} from "../../../prisma/generated/client/index.js";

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

// `query_runs` is range-partitioned by month on `created_at` (the migration
// `actors_and_query_runs_partitions`); its partitions are `query_runs_YYYY_MM`.

/** A monthly partition of `query_runs`: its name and its bounds, `from` included, `to` not. */
export interface RunsPartition {
  name: string;
  from: Date;
  to: Date;
}

/** Only names of this shape are created or dropped: identifiers cannot be bound parameters. */
export const PARTITION_NAME = /^query_runs_\d{4}_\d{2}$/;

const day = (d: Date): string => d.toISOString().slice(0, 10);

/** The first instant of `date`'s UTC month, `offset` months on. */
export const monthStart = (date: Date, offset = 0): Date =>
  new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + offset, 1));

/** `query_runs_YYYY_MM`, the partition of the UTC month starting at `month`. */
export const partitionName = (month: Date): string =>
  `query_runs_${month.toISOString().slice(0, 7).replace("-", "_")}`;

/** The partitions of `query_runs` with a range (a default partition, if an operator added one, is left out). */
export const listPartitions = (
  tx: Prisma.TransactionClient = prisma
): Promise<RunsPartition[]> =>
  tx.$queryRaw<RunsPartition[]>`
    SELECT c.relname AS "name",
      (regexp_match(pg_get_expr(c.relpartbound, c.oid), 'FROM \\(''([^'']+)''\\)'))[1]::timestamp AS "from",
      (regexp_match(pg_get_expr(c.relpartbound, c.oid), 'TO \\(''([^'']+)''\\)'))[1]::timestamp AS "to"
    FROM pg_inherits i
    JOIN pg_class c ON c.oid = i.inhrelid
    JOIN pg_class p ON p.oid = i.inhparent
    JOIN pg_namespace n ON n.oid = p.relnamespace
    WHERE n.nspname = 'runs' AND p.relname = 'query_runs'
      AND pg_get_expr(c.relpartbound, c.oid) <> 'DEFAULT'
    ORDER BY 2`;

/** Creates the partition `name` for [`from`, `to`), unless it exists. */
export const createPartition = async (
  name: string,
  from: Date,
  to: Date,
  tx: Prisma.TransactionClient
): Promise<void> => {
  if (!PARTITION_NAME.test(name)) throw new Error(`bad partition ${name}`);
  await tx.$executeRawUnsafe(
    `CREATE TABLE IF NOT EXISTS "runs"."${name}" PARTITION OF "runs"."query_runs" FOR VALUES FROM ('${day(from)}') TO ('${day(to)}')`
  );
};

/** Whether the partition holds an export still `running`. */
export const partitionHasRunning = async (
  name: string,
  tx: Prisma.TransactionClient
): Promise<boolean> => {
  if (!PARTITION_NAME.test(name)) throw new Error(`bad partition ${name}`);
  const rows = await tx.$queryRawUnsafe<unknown[]>(
    `SELECT 1 FROM "runs"."${name}" WHERE "outcome" = 'running' LIMIT 1`
  );
  return rows.length > 0;
};

/** Drops the partition and the runs in it. */
export const dropPartition = async (
  name: string,
  tx: Prisma.TransactionClient
): Promise<void> => {
  if (!PARTITION_NAME.test(name)) throw new Error(`bad partition ${name}`);
  await tx.$executeRawUnsafe(`DROP TABLE IF EXISTS "runs"."${name}"`);
  forgetPartition(name);
};

// The months this process has seen a partition for. A run is dated by the
// Node clock (Prisma fills `@default(now())` itself), so a month the
// housekeeping job has not reached yet still gets its partition here.
const knownMonths = new Set<string>();

const partitionExists = async (name: string): Promise<boolean> => {
  const [row] = await prisma.$queryRaw<{ found: boolean }[]>`
    SELECT to_regclass(${`"runs"."${name}"`}) IS NOT NULL AS "found"`;
  return row?.found === true;
};

/**
 * Makes sure the partition of `at`'s month exists, creating it when missing.
 * Runs in its own transaction, before the run's, so a creation never holds a
 * lock on `query_runs` while a run is written.
 */
export const ensurePartitionFor = async (at: Date): Promise<void> => {
  const from = monthStart(at);
  const name = partitionName(from);
  if (knownMonths.has(name)) return;
  if (!(await partitionExists(name))) {
    try {
      await prisma.$transaction((tx) =>
        createPartition(name, from, monthStart(at, 1), tx)
      );
    } catch (err) {
      // Another pod may have created it first.
      if (!(await partitionExists(name))) throw err;
    }
  }
  knownMonths.add(name);
};

/** Forgets the months seen, for a partition dropped in this process. */
export const forgetPartition = (name: string): void => {
  knownMonths.delete(name);
};

/** What a run is stored as; `query` is the body as the caller sent it. */
export interface RunData {
  createdAt: Date;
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
