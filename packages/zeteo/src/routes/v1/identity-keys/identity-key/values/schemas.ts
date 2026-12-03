import { idFilter, textFilter } from "../../../../../utils/listFilters.js";
import { defineList } from "../../../../../utils/cursor.js";
import { noNul } from "../../../../../utils/text.js";
import { z } from "zod";

export const MAX_VALUES_PER_CALL = 1000;

export const identityValuesList = defineList({
  // Ids are time-ordered, so `createdAt` sorts by id.
  sortFields: { createdAt: "id", value: "value" },
  defaultSort: "createdAt",
  defaultDir: "asc",
  total: true,
  filters: {
    userId: idFilter(),
    value: textFilter(["equals", "contains", "startsWith"]),
  },
});

export const ListIdentityValuesQuerySchema = identityValuesList.schema();

/** A value is exact text of 1 to 500 characters; nothing is trimmed or folded. */
export const IdentityValueTextSchema = noNul(z.string().min(1).max(500));

export const AddIdentityValuesSchema = z.strictObject({
  values: z
    .array(
      z.strictObject({
        userId: z.uuid().transform((s) => s.toLowerCase()),
        value: IdentityValueTextSchema,
      })
    )
    .min(1)
    .max(MAX_VALUES_PER_CALL),
});
