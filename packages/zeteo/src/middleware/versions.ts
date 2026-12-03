import { type VersionOf, without } from "./conditional.js";
import type { Request } from "express";

// What each resource's ETag is computed over: its representation without the
// fields that change when nobody edits it (a refresh, a run, a share), so a
// background change does not turn an editor's save into a `412`.

/** A source: a refresh's status, size and sync state; the share count. */
export const sourceVersion: VersionOf = without(
  "status",
  "lastRefreshedAt",
  "sizeBytes",
  "sizeMeasuredAt",
  "sync",
  "shareCount"
);

type Row = Record<string, unknown>;

const withoutIn =
  (field: string, ...inner: string[]) =>
  (rep: Row): Row => ({
    ...rep,
    [field]: Array.isArray(rep[field])
      ? (rep[field] as Row[]).map((item) => {
          const copy = { ...item };
          for (const name of inner) delete copy[name];
          return copy;
        })
      : rep[field],
  });

/** A table: what a refresh or a sync measures, and what it marks missing. */
export const tableVersion: VersionOf = (representation) => {
  const rep = without(
    "lastSeenAt",
    "missingSince",
    "rowCount",
    "lastLoadedAt",
    "syncError"
  )(representation) as Row;
  return withoutIn(
    "relations",
    "missingSince"
  )(withoutIn("columns", "missingSince")(rep));
};

/** A saved query: when it was last run, and by how many it is shared. */
export const savedQueryVersion: VersionOf = without(
  "lastRunAt",
  "youLastRanAt",
  "shareCount"
);

/** A dashboard: by how many it is shared. */
export const dashboardVersion: VersionOf = without("shareCount");

/** A saved panel: by how many it is shared, and where it is used. */
export const savedPanelVersion: VersionOf = without(
  "shareCount",
  "usedByDashboards"
);

/**
 * The lock name of the resource `levels` path segments above the route's
 * own, for an update of a sub-resource whose `If-Match` names its parent
 * (`/dashboards/D/panels/P` with 2 levels is the dashboard `D`).
 */
export const ancestor =
  (levels: number) =>
  (req: Request): string =>
    req.baseUrl.replace(/\/+$/, "").split("/").slice(0, -levels).join("/");
