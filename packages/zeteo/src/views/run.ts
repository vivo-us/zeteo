import type { QueryRun } from "../../prisma/generated/client/index.js";

export const runView = (
  row: QueryRun,
  savedQuery?: { id: string; name: string }
) => ({
  id: row.id,
  userId: row.userId,
  sourceId: row.sourceId,
  entryPoint: row.entryPoint,
  query: row.query,
  durationMs: row.durationMs,
  rowCount: row.rowCount,
  outcome: row.outcome,
  errorCode: row.errorCode,
  truncated: row.truncated,
  createdAt: row.createdAt.toISOString(),
  ...(savedQuery && {
    saved_query: { id: savedQuery.id, name: savedQuery.name },
  }),
});

export type RunView = ReturnType<typeof runView>;
