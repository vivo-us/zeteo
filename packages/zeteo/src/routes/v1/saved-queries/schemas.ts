import { noNul } from "../../../utils/text.js";
import { z } from "zod";

/** Trimmed, 1 to 100 characters; unique per owner whatever the case (the database holds that). */
export const SavedQueryNameSchema = noNul(z.string().trim().min(1).max(100));

export const SavedQueryDescriptionSchema = noNul(z.string().max(2000));

/** The query as `POST /v1/query` takes it: an object. Its source's language checks the rest. */
export const SavedQueryBodySchema = z.record(z.string(), z.unknown());

export const CreateSavedQuerySchema = z.strictObject({
  name: SavedQueryNameSchema,
  description: SavedQueryDescriptionSchema.default(""),
  query: SavedQueryBodySchema,
});

export { ListSavedQueriesQuerySchema } from "../../../saved-queries/list.js";
