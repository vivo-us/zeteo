// Field for field the OpenAPI `Run` schema.

export type RunOutcome = "ok" | "refused" | "failed" | "timeout" | "running";
export type EntryPoint =
  "api" | "mcp" | "export" | "dashboard" | "measure_preview";

export const RUN_OUTCOMES: RunOutcome[] = [
  "ok",
  "refused",
  "failed",
  "timeout",
  "running",
];

export interface Run {
  id: string;
  userId: string;
  /** Null when the query named no source the caller could see. */
  sourceId: string | null;
  entryPoint: EntryPoint;
  /** The query as it was sent; any JSON, or absent. */
  query?: unknown;
  durationMs: number;
  /** Null unless the run succeeded (and while an export is `running`). */
  rowCount: number | null;
  outcome: RunOutcome;
  errorCode: string | null;
  truncated: boolean;
  createdAt: string;
  /** The saved query the run came from, when it came from one. */
  savedQuery?: { id: string; name: string };
}

export interface RunFilters {
  userId?: string;
  sourceId?: string;
  outcome?: RunOutcome;
}
