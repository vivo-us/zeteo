import { ExportConcurrencySchema, QueryConcurrencySchema } from "../schemas.js";
import { IdSchema } from "../../../../utils/idSchema.js";
import { z } from "zod";

export const PrincipalLimitParamsSchema = z.object({
  principalLimitId: IdSchema,
});

/** Either limit or both; null clears one. The principal never changes. */
export const UpdatePrincipalLimitSchema = z
  .strictObject({
    queryConcurrency: QueryConcurrencySchema.nullable().optional(),
    exportConcurrency: ExportConcurrencySchema.nullable().optional(),
  })
  .refine(
    (body) =>
      body.queryConcurrency !== undefined ||
      body.exportConcurrency !== undefined,
    { message: "Give queryConcurrency, exportConcurrency or both" }
  );
