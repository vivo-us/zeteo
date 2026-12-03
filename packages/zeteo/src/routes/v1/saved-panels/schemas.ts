import { TimeColumnSchema } from "../dashboards/dashboard/panels/schemas.js";
import { chartSchema } from "../../../dashboards/chart.js";
import { IdSchema } from "../../../utils/idSchema.js";
import { z } from "zod";
import {
  DashboardDescriptionSchema,
  DashboardNameSchema,
} from "../dashboards/schemas.js";

/** Trimmed, 1 to 100 characters; unique per owner whatever the case (the database holds that). */
export const SavedPanelNameSchema = DashboardNameSchema;

export const SavedPanelDescriptionSchema = DashboardDescriptionSchema;

export const SavedPanelParamsSchema = z.object({ savedPanelId: IdSchema });

export const CreateSavedPanelSchema = z.strictObject({
  name: SavedPanelNameSchema,
  description: SavedPanelDescriptionSchema.default(""),
  savedQueryId: IdSchema,
  chart: chartSchema,
  timeColumn: TimeColumnSchema.optional(),
});

export { ListSavedPanelsQuerySchema } from "../../../saved-panels/list.js";
