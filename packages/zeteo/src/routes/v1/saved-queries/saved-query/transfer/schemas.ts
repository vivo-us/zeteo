import { IdSchema } from "../../../../../utils/idSchema.js";
import { z } from "zod";

export const TransferSavedQuerySchema = z.strictObject({
  userId: IdSchema,
  keepAccess: z.boolean().default(true),
});
