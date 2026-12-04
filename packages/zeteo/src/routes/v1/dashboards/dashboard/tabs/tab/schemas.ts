import { TabNameSchema, TabPositionSchema } from "../schemas.js";
import { IdSchema } from "../../../../../../utils/idSchema.js";
import { z } from "zod";

export const TabParamsSchema = z.object({
  dashboardId: IdSchema,
  tabId: IdSchema,
});

/** What of a tab may change: its name and its place among the tabs. */
export const UpdateTabSchema = z
  .strictObject({
    name: TabNameSchema.optional(),
    position: TabPositionSchema.optional(),
  })
  .refine((body) => Object.keys(body).length > 0, {
    message: "Give at least one of name and position",
  });
