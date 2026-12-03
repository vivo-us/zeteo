import { idFilter, textFilter, timeFilter } from "../utils/listFilters.js";
import { defineList } from "../utils/cursor.js";
import { z } from "zod";

/** Filters that name other people's saved panels: they apply to `scope=all` only. */
export const SCOPE_ALL_FILTERS = ["ownerId", "savedQueryId"] as const;

export const savedPanelsList = defineList({
  // Ids are time-ordered, so `createdAt` sorts by id.
  sortFields: { createdAt: "id", updatedAt: "updatedAt", name: "name" },
  defaultSort: "createdAt",
  defaultDir: "desc",
  total: true,
  filters: {
    name: textFilter(),
    ownerId: idFilter(),
    savedQueryId: idFilter(),
    createdAt: timeFilter(),
    updatedAt: timeFilter(),
  },
});

/**
 * `scope` says whose saved panels the list reads and is its own parameter: `mine`,
 * `shared` with the caller, or `all` (admins).
 */
export const ListSavedPanelsQuerySchema = savedPanelsList.schema({
  scope: z.enum(["mine", "shared", "all"]).default("mine"),
});

export type SavedPanelsQuery = z.output<typeof ListSavedPanelsQuerySchema>;
