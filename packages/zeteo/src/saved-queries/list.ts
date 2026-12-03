import { idFilter, textFilter, timeFilter } from "../utils/listFilters.js";
import { defineList } from "../utils/cursor.js";
import { z } from "zod";

/** Filters that name another person's or source's queries: they apply to `scope=all` only. */
export const SCOPE_ALL_FILTERS = [
  "sourceId",
  "ownerId",
  "sharedWithUserId",
  "sharedWithGroupId",
] as const;

export const savedQueriesList = defineList({
  // Ids are time-ordered, so `createdAt` sorts by id.
  sortFields: { createdAt: "id", updatedAt: "updatedAt", name: "name" },
  defaultSort: "createdAt",
  defaultDir: "desc",
  total: true,
  filters: {
    name: textFilter(),
    sourceId: idFilter(),
    ownerId: idFilter(),
    sharedWithUserId: idFilter({
      toWhere: (condition) => ({
        shares: { some: { principalType: "user", principalId: condition } },
      }),
    }),
    sharedWithGroupId: idFilter({
      toWhere: (condition) => ({
        shares: { some: { principalType: "group", principalId: condition } },
      }),
    }),
    createdAt: timeFilter(),
    updatedAt: timeFilter(),
  },
});

/**
 * `scope` says whose saved queries the list reads and is its own parameter:
 * `mine`, `shared` with the caller, `all` (admins) or `available` for
 * dashboards.
 */
export const ListSavedQueriesQuerySchema = savedQueriesList.schema({
  scope: z.enum(["mine", "shared", "all", "available"]).default("mine"),
});

export type SavedQueriesQuery = z.output<typeof ListSavedQueriesQuerySchema>;
