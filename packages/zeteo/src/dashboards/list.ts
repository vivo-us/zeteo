import { defineList } from "../utils/cursor.js";
import { z } from "zod";
import {
  enumFilter,
  idFilter,
  textFilter,
  timeFilter,
} from "../utils/listFilters.js";

/** Filters that name other people's dashboards: they apply to `scope=all` only. */
export const SCOPE_ALL_FILTERS = ["ownerId"] as const;

export const dashboardsList = defineList({
  // Ids are time-ordered, so `createdAt` sorts by id.
  sortFields: { createdAt: "id", updatedAt: "updatedAt", name: "name" },
  defaultSort: "createdAt",
  defaultDir: "desc",
  total: true,
  filters: {
    name: textFilter(),
    ownerId: idFilter(),
    theme: enumFilter(["light", "dark", "auto"]),
    createdAt: timeFilter(),
    updatedAt: timeFilter(),
  },
});

/**
 * `scope` says whose dashboards the list reads and is its own parameter: `mine`,
 * `shared` with the caller, or `all` (admins).
 */
export const ListDashboardsQuerySchema = dashboardsList.schema({
  scope: z.enum(["mine", "shared", "all"]).default("mine"),
});

export type DashboardsQuery = z.output<typeof ListDashboardsQuerySchema>;
