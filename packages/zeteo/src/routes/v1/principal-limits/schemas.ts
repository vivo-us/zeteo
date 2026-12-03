import { enumFilter, idFilter } from "../../../utils/listFilters.js";
import { PrincipalTypeSchema } from "../grants/schemas.js";
import { IdSchema } from "../../../utils/idSchema.js";
import { defineList } from "../../../utils/cursor.js";
import { z } from "zod";

/** How many queries one principal may run at once. */
export const QueryConcurrencySchema = z.number().int().min(1).max(100);

/** How many exports one principal may run at once. */
export const ExportConcurrencySchema = z.number().int().min(1).max(10);

export const CreatePrincipalLimitSchema = z
  .strictObject({
    principalType: PrincipalTypeSchema,
    principalId: IdSchema,
    queryConcurrency: QueryConcurrencySchema.optional(),
    exportConcurrency: ExportConcurrencySchema.optional(),
  })
  .refine(
    (body) =>
      body.queryConcurrency !== undefined ||
      body.exportConcurrency !== undefined,
    { message: "Give queryConcurrency, exportConcurrency or both" }
  );

export const principalLimitsList = defineList({
  // Ids are time-ordered, so `createdAt` sorts by id.
  sortFields: { createdAt: "id", updatedAt: "updatedAt" },
  defaultSort: "createdAt",
  defaultDir: "asc",
  total: true,
  filters: {
    principalType: enumFilter(["user", "group"]),
    principalId: idFilter(),
  },
});

export const ListPrincipalLimitsQuerySchema = principalLimitsList.schema();
