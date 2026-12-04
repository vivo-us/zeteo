import type { PanelRun } from "@/features/dashboards/api/useRunDashboard";

/**
 * How far behind the newest result a panel's may be and still count as the
 * page's time: results served from the dashboard cache are up to its lifetime
 * (a minute by default) older than those just run.
 */
export const OUT_OF_STEP_MS = 5 * 60_000;

export interface Freshness {
  /** The page's "Updated" time: the oldest result among the panels in step; undefined before any. */
  updatedAt?: string;
  /** The panels out of step with the page: a failed refresh, or a result older than the page's time by more than `OUT_OF_STEP_MS`. */
  outOfStep: ReadonlySet<string>;
}

const timeOf = (iso: string) => new Date(iso).getTime();

/**
 * One time for the whole dashboard, and the panels that do not share it. A
 * panel whose last refresh failed (`staleSince`) is out of step, as is one
 * whose result is more than `OUT_OF_STEP_MS` older than the newest on the
 * page; the page's time is then the oldest result of the rest, so it never
 * claims a panel shown without a mark is newer than it is.
 */
export const freshnessOf = (
  runs: Readonly<Record<string, PanelRun | undefined>>,
  panelIds: readonly string[]
): Freshness => {
  const current: [string, number][] = [];
  const outOfStep = new Set<string>();
  for (const id of panelIds) {
    const run = runs[id];
    if (!run?.updatedAt || run.state !== "ok") continue;
    if (run.staleSince) outOfStep.add(id);
    else current.push([id, timeOf(run.updatedAt)]);
  }
  if (current.length === 0) return { outOfStep };
  const newest = Math.max(...current.map(([, t]) => t));
  let oldest = newest;
  for (const [id, t] of current) {
    if (newest - t > OUT_OF_STEP_MS) outOfStep.add(id);
    else oldest = Math.min(oldest, t);
  }
  return { updatedAt: new Date(oldest).toISOString(), outOfStep };
};
