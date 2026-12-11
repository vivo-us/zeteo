import { IdSchema } from "../../../../../../../../utils/idSchema.js";
import { RowValuesSchema } from "../schemas.js";
import { z } from "zod";

/** `key` arrives decoded once by Express and is never decoded again. */
export const RowParamsSchema = z.object({
  sourceId: IdSchema,
  tableId: IdSchema,
  key: z.string(),
});

export const PatchRowSchema = RowValuesSchema.refine(
  (patch) => Object.keys(patch).length > 0,
  { message: "Name at least one column to change" }
);
