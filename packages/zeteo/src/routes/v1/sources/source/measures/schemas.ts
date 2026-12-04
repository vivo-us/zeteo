import { boolFilter, textFilter } from "../../../../../utils/listFilters.js";
import { defineList } from "../../../../../utils/cursor.js";
import { noNul } from "../../../../../utils/text.js";
import { z } from "zod";
import {
  MEASURE_NAME_SCHEMA,
  measureFormulaSchema,
  measureWhereSchema,
} from "../../../../../adapters/sql/language.js";

/** At most this many characters in a measure's description. */
export const MAX_MEASURE_DESCRIPTION = 2000;

/** A measure's fields as a request gives them; the planner checks them against the editor's catalogue. */
export const MeasureFieldsShape = {
  name: MEASURE_NAME_SCHEMA,
  description: noNul(z.string().trim().min(1).max(MAX_MEASURE_DESCRIPTION)),
  table: noNul(z.string().min(1).max(256)),
  formula: measureFormulaSchema,
  where: measureWhereSchema.nullable(),
  fixed: z.boolean(),
  /** A column path from the home table, through to-one relations; null for none. */
  dateColumn: noNul(z.string().min(1).max(256)).nullable(),
};

export const CreateMeasureSchema = z.strictObject({
  ...MeasureFieldsShape,
  where: MeasureFieldsShape.where.optional(),
  fixed: MeasureFieldsShape.fixed.optional(),
  dateColumn: MeasureFieldsShape.dateColumn.optional(),
});

/**
 * A source's measures as the caller may see them, read whole and paged in
 * memory. A redacted measure has only its name, description, table and
 * `usable`, so the name, unique in the source, is the tie-breaker.
 */
export const measuresList = defineList({
  sortFields: { name: "name" },
  defaultSort: "name",
  defaultDir: "asc",
  tiebreaker: "name",
  total: true,
  filters: {
    name: textFilter(["equals", "contains", "startsWith"]),
    table: textFilter(["equals", "contains", "startsWith"]),
    usable: boolFilter(),
  },
});

export const ListMeasuresQuerySchema = measuresList.schema();
