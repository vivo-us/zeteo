import { defineList } from "../../../utils/cursor.js";
import {
  enumFilter,
  idFilter,
  numberFilter,
  timeFilter,
} from "../../../utils/listFilters.js";

const OUTCOMES = ["ok", "refused", "failed", "timeout", "running"] as const;
const ENTRY_POINTS = [
  "api",
  "mcp",
  "export",
  "dashboard",
  "measure_preview",
] as const;

/** Runs pile up (one per query, kept for the retention period): too many to count on request, so no total. */
const runFilters = {
  userId: idFilter(),
  sourceId: idFilter(),
  savedQueryId: idFilter(),
  dashboardId: idFilter(),
  outcome: enumFilter(OUTCOMES),
  entryPoint: enumFilter(ENTRY_POINTS),
  createdAt: timeFilter(),
  durationMs: numberFilter(),
};

export const runsList = defineList({
  // Ids are time-ordered, so `createdAt` sorts by id.
  sortFields: { createdAt: "id", durationMs: "durationMs" },
  defaultSort: "createdAt",
  defaultDir: "desc",
  filters: runFilters,
});

export const ListRunsQuerySchema = runsList.schema();

/** The caller's own runs: the admin list's filters without the other user and the source. */
const { userId: _userId, sourceId: _sourceId, ...ownFilters } = runFilters;

export const myRunsList = defineList({
  sortFields: { createdAt: "id", durationMs: "durationMs" },
  defaultSort: "createdAt",
  defaultDir: "desc",
  filters: ownFilters,
});

export const ListMyRunsQuerySchema = myRunsList.schema();
