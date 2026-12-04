import { idFilter } from "../../../../../utils/listFilters.js";
import { defineList } from "../../../../../utils/cursor.js";

/**
 * The users a rule using the key reaches who hold no value under it: worked
 * out from the grants and Tereo's group members on each request, then paged
 * in memory by user id.
 */
export const missingValuesList = defineList({
  sortFields: { userId: "userId" },
  defaultSort: "userId",
  defaultDir: "asc",
  tiebreaker: "userId",
  total: true,
  filters: { userId: idFilter() },
});

export const ListMissingValuesQuerySchema = missingValuesList.schema();
