import { IdSchema } from "../../../../../../../utils/idSchema.js";
import env from "../../../../../../../env.js";
import { z } from "zod";

/** A row's values by column name; each is checked against its column by the service. */
export const RowValuesSchema = z.record(z.string(), z.unknown());

/** One row (`row`) or a batch (`rows`), not both. */
export const InsertRowsSchema = z.union([
  z.strictObject({ row: RowValuesSchema }),
  z.strictObject({
    rows: z.array(RowValuesSchema).min(1).max(env.MANAGED_MAX_INSERT_ROWS),
  }),
]);

export const RowsParamsSchema = z.object({
  sourceId: IdSchema,
  tableId: IdSchema,
});
