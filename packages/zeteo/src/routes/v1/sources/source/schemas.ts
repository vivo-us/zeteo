import { SourceFieldsShape, SyncIntervalSchema } from "../schemas.js";
import { IdSchema } from "../../../../utils/idSchema.js";
import { z } from "zod";

export const SourceParamsSchema = z.object({ sourceId: IdSchema });

/** Any of the create fields but `slug` and `type`; `settings` replaces the whole object. */
export const UpdateSourceSchema = z
  .strictObject({
    name: SourceFieldsShape.name.optional(),
    description: SourceFieldsShape.description.optional(),
    settings: SourceFieldsShape.settings.optional(),
    schemas: SourceFieldsShape.schemas.optional(),
    allowWritableLogin: SourceFieldsShape.allowWritableLogin.optional(),
    timeoutMs: SourceFieldsShape.timeoutMs.optional(),
    rowCap: SourceFieldsShape.rowCap.optional(),
    maxJoins: SourceFieldsShape.maxJoins.optional(),
    exportEnabled: SourceFieldsShape.exportEnabled.optional(),
    exportRowCap: SourceFieldsShape.exportRowCap.optional(),
    queryConcurrency: SourceFieldsShape.queryConcurrency.optional(),
    exportConcurrency: SourceFieldsShape.exportConcurrency.optional(),
    /** A Google Sheets source's minutes between syncs. */
    syncIntervalMinutes: SyncIntervalSchema.optional(),
  })
  .refine((body) => Object.keys(body).length > 0, {
    message: "Give at least one field to change",
  })
  .refine(
    (body) =>
      body.allowWritableLogin === undefined || body.settings !== undefined,
    {
      path: ["allowWritableLogin"],
      message: "allowWritableLogin applies only together with settings",
    }
  );
