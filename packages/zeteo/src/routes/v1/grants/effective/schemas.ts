import { IdSchema } from "../../../../utils/idSchema.js";
import { z } from "zod";

/** Whose access to which table; `organizationId` counts that organization's groups too (absent: global groups only). */
export const EffectiveAccessQuerySchema = z.strictObject({
  userId: IdSchema,
  tableId: IdSchema,
  organizationId: IdSchema.optional(),
});
