import type { FilterOperator, ListOptions } from "./types/common.js";

type Query = Record<string, string | number | boolean | undefined>;

const RANGE = new Set<FilterOperator>(["gt", "gte", "lt", "lte"]);

function addFilter(query: Query, field: string, value: unknown): void {
  if (value === undefined) return;
  if (Array.isArray(value)) {
    query[`filter[${field}]`] = value.map(String).join(",");
    query[`filter[${field}_op]`] = "in";
    return;
  }
  if (value === null || typeof value !== "object") {
    query[`filter[${field}]`] = String(value);
    return;
  }
  for (const [op, operand] of Object.entries(value)) {
    if (operand === undefined) continue;
    if (RANGE.has(op as FilterOperator)) {
      // A range sits in the key, which lets one field have two bounds.
      query[`filter[${field}_${op}]`] = String(operand);
    } else {
      query[`filter[${field}]`] = Array.isArray(operand)
        ? operand.map(String).join(",")
        : String(operand);
      query[`filter[${field}_op]`] = op;
    }
  }
}

/** The query of a principal search: its `type` and `name` are filters, the rest paging. */
export function searchQuery(options: {
  type: string;
  name: string;
  limit?: number;
  cursor?: string;
  sortDir?: string;
}): Query {
  const { type, name, ...paging } = options;
  return listQuery({ ...paging, filter: { type, name: { contains: name } } });
}

/**
 * The query of a list call: paging and order as given, `filter` as
 * `filter[<field>]` with `filter[<field>_op]`, and any other option (a flag
 * such as `scope`) as it is.
 */
export function listQuery(options?: object): Query {
  const { filter, ...rest } = (options ?? {}) as ListOptions &
    Record<string, unknown>;
  const query: Query = {};
  for (const [key, value] of Object.entries(rest)) {
    if (value !== undefined) query[key] = value as string | number | boolean;
  }
  for (const [field, value] of Object.entries(filter ?? {})) {
    addFilter(query, field, value);
  }
  return query;
}
