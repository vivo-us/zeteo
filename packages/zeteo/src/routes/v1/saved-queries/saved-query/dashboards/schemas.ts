import { enumFilter, textFilter } from "../../../../../utils/listFilters.js";
import { defineList } from "../../../../../utils/cursor.js";

/** The dashboards and saved panels built on a saved query, read whole and paged in memory. */
export const savedQueryUsesList = defineList({
  sortFields: { name: "name", type: "type" },
  defaultSort: "name",
  defaultDir: "asc",
  total: true,
  filters: {
    type: enumFilter(["dashboard", "saved_panel"]),
    name: textFilter(["equals", "contains", "startsWith"]),
  },
});

export const ListSavedQueryUsesQuerySchema = savedQueryUsesList.schema();
