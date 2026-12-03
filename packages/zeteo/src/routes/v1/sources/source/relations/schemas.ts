import { IdSchema } from "../../../../../utils/idSchema.js";
import { defineList } from "../../../../../utils/cursor.js";
import { noNul } from "../../../../../utils/text.js";
import { z } from "zod";
import {
  enumFilter,
  idFilter,
  textFilter,
} from "../../../../../utils/listFilters.js";

/** The database's own limit on a relation name, and the shape the query language will use. */
export const RELATION_NAME_PATTERN = /^[a-z][a-z0-9_]{0,62}$/;

export const RelationParamsSchema = z.object({
  sourceId: IdSchema,
  relationId: IdSchema,
});

export const relationsList = defineList({
  // Ids are time-ordered, so `createdAt` sorts by id.
  sortFields: { createdAt: "id", name: "name" },
  defaultSort: "createdAt",
  defaultDir: "asc",
  total: true,
  filters: {
    name: textFilter(["equals", "contains", "startsWith"]),
    fromTableId: idFilter(),
    toTableId: idFilter(),
    origin: enumFilter(["discovered", "declared"]),
  },
});

export const ListRelationsQuerySchema = relationsList.schema();

const Columns = z
  .array(noNul(z.string().min(1).max(128)))
  .min(1)
  .max(32);

const RelationName = z.string().regex(RELATION_NAME_PATTERN, {
  message:
    "A relation name is lower case letters, digits and underscores, starting with a letter, 1 to 63 characters",
});

export const RenameRelationSchema = z.strictObject({ name: RelationName });

export const DeclareRelationSchema = z.strictObject({
  name: RelationName,
  fromTableId: IdSchema,
  fromColumns: Columns,
  toTableId: IdSchema,
  toColumns: Columns,
  toMany: z.boolean(),
});
