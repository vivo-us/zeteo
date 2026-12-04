import { noNul } from "../../../../../utils/text.js";
import { z } from "zod";

/** A tab's name: 1 to 60 characters, trimmed; unique on its dashboard whatever the case (the database holds that). */
export const TabNameSchema = noNul(z.string().trim().min(1).max(60));

/** A place among a dashboard's tabs, from 0; past the end is the end. */
export const TabPositionSchema = z.int().min(0).max(1000);

export const AddTabSchema = z.strictObject({
  name: TabNameSchema,
  position: TabPositionSchema.optional(),
});
