import { boolFilter, textFilter } from "../../../../../utils/listFilters.js";
import { MAX_MEASURE_DESCRIPTION } from "../measures/schemas.js";
import { defineList } from "../../../../../utils/cursor.js";
import { noNul } from "../../../../../utils/text.js";
import { z } from "zod";
import {
  MEASURE_NAME_SCHEMA,
  measureFormulaSchema,
} from "../../../../../adapters/sql/language.js";

/** A metric's fields as a request gives them; the service checks the formula against the editor's catalogue. */
export const MetricFieldsShape = {
  name: MEASURE_NAME_SCHEMA,
  description: noNul(z.string().trim().min(1).max(MAX_MEASURE_DESCRIPTION)),
  formula: measureFormulaSchema,
};

export const CreateMetricSchema = z.strictObject(MetricFieldsShape);

/**
 * A source's metrics as the caller may see them, read whole and paged in
 * memory. A redacted metric has only its name, description and
 * `usable`, so the name, unique in the source, is the tie-breaker.
 */
export const metricsList = defineList({
  sortFields: { name: "name" },
  defaultSort: "name",
  defaultDir: "asc",
  tiebreaker: "name",
  total: true,
  filters: {
    name: textFilter(["equals", "contains", "startsWith"]),
    usable: boolFilter(),
  },
});

export const ListMetricsQuerySchema = metricsList.schema();
