import { enumFilter, textFilter } from "../utils/listFilters.js";
import { defineList } from "../utils/cursor.js";

/**
 * The shares of a saved query, dashboard or saved panel, and a source's
 * measure editors: read whole (a resource has at most `MAX_SHARES`), named
 * through Tereo, then paged in memory. `name` is null when Tereo does not
 * know the principal.
 */
export const sharesList = defineList({
  sortFields: { name: "name", sharedAt: "sharedAt" },
  defaultSort: "name",
  defaultDir: "asc",
  nullable: ["name"],
  total: true,
  filters: {
    type: enumFilter(["user", "group"]),
    name: textFilter(["equals", "contains", "startsWith"]),
  },
});

export const SharesQuerySchema = sharesList.schema();

/** The measure editors, as the shares are but with `addedAt` for `sharedAt`. */
export const editorsList = defineList({
  sortFields: { name: "name", addedAt: "addedAt" },
  defaultSort: "name",
  defaultDir: "asc",
  nullable: ["name"],
  total: true,
  filters: {
    type: enumFilter(["user", "group"]),
    name: textFilter(["equals", "contains", "startsWith"]),
  },
});

export const EditorsQuerySchema = editorsList.schema();
