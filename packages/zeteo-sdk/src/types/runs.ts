import type { IdFilter, ListOptions, RangeFilter } from "./common.js";

export type RunOutcome = "ok" | "refused" | "failed" | "timeout" | "running";

export interface QueryRun {
  id: string;
  userId: string;
  /** Null when the query named no source the caller could see. */
  sourceId: string | null;
  entryPoint: "api" | "mcp" | "export" | "dashboard" | "measure_preview";
  /**
   * The query as it was sent; `{ withheld: true }` in `me.runs` for a run of a
   * saved query the caller cannot open (such as a panel of someone else's
   * dashboard) and for a refused saved query run.
   */
  query: unknown;
  durationMs: number;
  /** Null unless the run succeeded, and while an export is `running`. */
  rowCount: number | null;
  outcome: RunOutcome;
  errorCode: string | null;
  truncated: boolean;
  createdAt: string;
  /**
   * The saved query the run was of. `me.runs` names it only while the viewer
   * owns it or it is shared with them; `runs.list` (admin) always names it. A
   * refused saved query run has `query` as `{ withheld: true }` and `sourceId`
   * null.
   */
  savedQuery?: { id: string; name: string };
}

export type ListRunsOptions = ListOptions<
  "createdAt" | "durationMs",
  {
    userId?: IdFilter;
    sourceId?: IdFilter;
    /** Only the runs of this saved query. */
    savedQueryId?: IdFilter;
    dashboardId?: IdFilter;
    outcome?: IdFilter<RunOutcome>;
    entryPoint?: IdFilter<QueryRun["entryPoint"]>;
    createdAt?: RangeFilter;
    durationMs?: RangeFilter<number>;
  }
>;

/** The caller's own runs: the filters of `ListRunsOptions` without the user and source. */
export type ListMyRunsOptions = Omit<ListRunsOptions, "filter"> & {
  filter?: Omit<NonNullable<ListRunsOptions["filter"]>, "userId" | "sourceId">;
};
