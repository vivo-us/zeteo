import { chartSchema } from "../../../../../../dashboards/chart.js";
import { IdSchema } from "../../../../../../utils/idSchema.js";
import { z } from "zod";
import {
  PanelSubtitleSchema,
  PanelTabSchema,
  PanelTitleSchema,
  PlaceFields,
  TimeColumnSchema,
} from "../schemas.js";

export const PanelParamsSchema = z.object({
  dashboardId: IdSchema,
  panelId: IdSchema,
});

/** What of a panel may change: its tab, title, subtitle, place, saved query, chart and time column. Whether they fit is for the service to judge. */
export const UpdatePanelSchema = z
  .strictObject({
    tabId: PanelTabSchema.optional(),
    title: PanelTitleSchema.nullable().optional(),
    subtitle: PanelSubtitleSchema.nullable().optional(),
    savedQueryId: IdSchema.optional(),
    chart: chartSchema.optional(),
    timeColumn: TimeColumnSchema.nullable().optional(),
    ...PlaceFields,
  })
  .refine((body) => Object.keys(body).length > 0, {
    message: "Give at least one field to change",
  })
  .refine(
    (body) =>
      body.x === undefined || body.w === undefined || body.x + body.w <= 12,
    { message: "x + w is at most 12", path: ["w"] }
  );
