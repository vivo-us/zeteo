import { managedTableDefSchema } from "../../../../../managed/schema.js";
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

/**
 * A managed table: `kind: "managed"` and the definition's fields. The upload
 * tables' body has no `kind`; the controller tells the two apart by it.
 */
export const CreateManagedTableSchema = z.preprocess((body) => {
  if (typeof body !== "object" || body === null) return body;
  const { kind: _kind, ...definition } = body as Record<string, unknown>;
  return definition;
}, managedTableDefSchema);
