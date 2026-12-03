import type { FilterField, FilterOperator } from "./filters.js";
import { IdSchema } from "./idSchema.js";
import { noNul } from "./text.js";
import { z } from "zod";

// Builders for the `filter[<field>]` entries of a list (standards 5.15), so a
// list states its fields in one line each.

const TEXT_OPERATORS: FilterOperator[] = [
  "equals",
  "contains",
  "startsWith",
  "endsWith",
];

/** An id: `equals` or `in`. */
export const idFilter = (
  extra: Partial<Omit<FilterField, "operators" | "schema">> = {}
): FilterField => ({
  operators: ["equals", "in"],
  schema: IdSchema,
  ...extra,
});

/** One of `values`: `equals` or `in`. */
export const enumFilter = <T extends readonly [string, ...string[]]>(
  values: T,
  extra: Partial<Omit<FilterField, "operators" | "schema">> = {}
): FilterField => ({
  operators: ["equals", "in"],
  schema: z.enum(values),
  ...extra,
});

/** Text: `equals`, and by default the matches on part of it. */
export const textFilter = (
  operators: FilterOperator[] = TEXT_OPERATORS,
  extra: Partial<Omit<FilterField, "operators" | "schema">> = {}
): FilterField => ({
  operators,
  schema: noNul(z.string().min(1).max(500)),
  ...extra,
});

/** A point in time, as ISO 8601 with an offset or `Z`: the range operators. */
export const timeFilter = (
  extra: Partial<Omit<FilterField, "operators" | "schema">> = {}
): FilterField => ({
  operators: ["gt", "gte", "lt", "lte"],
  schema: z.iso.datetime({ offset: true }).transform((v) => new Date(v)),
  ...extra,
});

/** A whole number: `equals` and the range operators. */
export const numberFilter = (
  extra: Partial<Omit<FilterField, "operators" | "schema">> = {}
): FilterField => ({
  operators: ["equals", "gt", "gte", "lt", "lte"],
  schema: z.coerce.number().int(),
  ...extra,
});

/** `true` or `false`, as the query string writes them. */
export const boolFilter = (
  extra: Partial<Omit<FilterField, "operators" | "schema">> = {}
): FilterField => ({
  operators: ["equals"],
  schema: z.enum(["true", "false"]).transform((v) => v === "true"),
  ...extra,
});

/** A flag that is not a field comparison, such as `includeMissing`: `true` or `false`, `false` when absent. */
export const flag = () =>
  z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true");
