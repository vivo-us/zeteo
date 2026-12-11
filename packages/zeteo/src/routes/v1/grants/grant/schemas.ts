import { RowAccessSchema } from "../../../../row-rules/schema.js";
import { IdSchema } from "../../../../utils/idSchema.js";
import { z } from "zod";
import {
  CanWriteShape,
  checkRows,
  GrantColumnsShape,
  GrantRowsShape,
} from "../schemas.js";

export const GrantParamsSchema = z.object({ grantId: IdSchema });

/**
 * The whole of a grant's columns and rows: the principal and table are fixed.
 * `rowAccess` is required, so a body of columns only cannot drop a rule.
 */
const ReplaceRowsShape = {
  ...GrantRowsShape,
  ...CanWriteShape,
  rowAccess: RowAccessSchema,
};

export const ReplaceGrantSchema = z
  .discriminatedUnion("allColumns", [
    z.strictObject({ ...GrantColumnsShape.all, ...ReplaceRowsShape }),
    z.strictObject({ ...GrantColumnsShape.list, ...ReplaceRowsShape }),
  ])
  .superRefine(checkRows);
