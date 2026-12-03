import { filterParams, nameContains, useCursorList } from "@/lib/api";
import type { SavedQuery } from "@/types/savedQueries";

export interface AllSavedQueryFilters {
  ownerId?: string;
  sourceId?: string;
  sharedWithType?: "user" | "group";
  sharedWithId?: string;
  /** Part of the name. */
  q?: string;
}

/** Every saved query (needs `zeteo.saved_queries.read`), newest first, narrowed by the filters. */
export const useAllSavedQueries = (filters: AllSavedQueryFilters = {}) =>
  useCursorList<SavedQuery>(["saved-queries", "all"], "/v1/saved-queries", {
    scope: "all",
    ...filterParams({
      ownerId: filters.ownerId,
      sourceId: filters.sourceId,
      ...(filters.sharedWithType === "user"
        ? { sharedWithUserId: filters.sharedWithId }
        : {}),
      ...(filters.sharedWithType === "group"
        ? { sharedWithGroupId: filters.sharedWithId }
        : {}),
    }),
    ...nameContains(filters.q),
  });
