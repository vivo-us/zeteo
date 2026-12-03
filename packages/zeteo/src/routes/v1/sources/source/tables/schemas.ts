import { IdSchema } from "../../../../../utils/idSchema.js";
import { defineList } from "../../../../../utils/cursor.js";
import { TablesSchema } from "../../schemas.js";
import { z } from "zod";
import {
  enumFilter,
  flag,
  textFilter,
} from "../../../../../utils/listFilters.js";

export const tablesList = defineList({
  sortFields: {
    name: "name",
    schemaName: "schemaName",
    lastSeenAt: "lastSeenAt",
  },
  defaultSort: "name",
  defaultDir: "asc",
  total: true,
  filters: {
    name: textFilter(),
    schemaName: textFilter(["equals", "in", "contains", "startsWith"]),
    kind: enumFilter(["table", "view"]),
  },
});

export const ListTablesQuerySchema = tablesList.schema({
  includeMissing: flag(),
});

/** An upload source's new tables, from the caller's staging. */
export const AddTablesSchema = z.strictObject({
  stagingId: IdSchema,
  tables: TablesSchema,
});
