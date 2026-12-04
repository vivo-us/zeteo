import type { z } from "zod";

// List filters (standards 5.15): `filter[<field>]=<value>`, with the operator
// in `filter[<field>_op]` (`equals` when absent) or, for a range, in the key
// itself (`filter[<field>_gte]`). Each list allows its own fields and, per
// field, its own operators; anything else is 400 `invalid_request`. A field is
// a field of the resource as clients see it: a column of the row, or anything
// `toWhere` can express (a related row, a derived condition).

export type FilterOperator =
  | "equals"
  | "in"
  | "contains"
  | "startsWith"
  | "endsWith"
  | "gt"
  | "gte"
  | "lt"
  | "lte";

export interface FilterField {
  operators: FilterOperator[];
  /** One value, as the query string sends it. */
  schema: z.ZodType;
  /** The Prisma field, when it isn't the filter's name. */
  prismaField?: string;
  /**
   * The `where` for one condition (`{ equals: v }`, `{ in: [...] }`,
   * `{ contains: v, mode }`, `{ gte: v }`), for a field that isn't a column of
   * the row: `(c) => ({ members: { some: { organizationId: c } } })`.
   */
  toWhere?: (condition: Record<string, unknown>) => Record<string, unknown>;
}

export const MAX_FILTER_VALUE_LENGTH = 500;
export const MAX_IN_VALUES = 100;
/** Repeated keys (`filter[x]=a&filter[x]=b`) each add a clause. */
export const MAX_CLAUSES_PER_FILTER = 20;

const LIKE_OPERATORS = new Set<FilterOperator>([
  "contains",
  "startsWith",
  "endsWith",
]);

/** LIKE's wildcards and escape character, so a value matches only itself. */
export const escapeLike = (value: string) => value.replace(/[\\%_]/g, "\\$&");

/** `escapeLike` undone: the text a LIKE condition matches, for a list filtered in memory. */
export const unescapeLike = (value: string) =>
  value.replace(/\\([\\%_])/g, "$1");

/**
 * The `where` the query's `filter[…]` keys ask for, every clause ANDed;
 * problems are added to `ctx` as issues on the offending key.
 */
export const parseFilters = (
  query: Record<string, unknown>,
  fields: Record<string, FilterField>,
  ctx: z.RefinementCtx
): Record<string, unknown> => {
  const clauses: Record<string, unknown>[] = [];
  const issue = (key: string, message: string) =>
    ctx.addIssue({ code: "custom", path: [key], message });
  // Clauses per field, over its plain key and its range keys together.
  const counts = new Map<string, number>();
  const withinCap = (key: string, name: string, added: number) => {
    const total = (counts.get(name) ?? 0) + added;
    counts.set(name, total);
    if (total <= MAX_CLAUSES_PER_FILTER) return true;
    issue(key, `At most ${MAX_CLAUSES_PER_FILTER} values for "${name}"`);
    return false;
  };
  // Own properties only: `filter[constructor]` must not find Object's.
  const fieldFor = (name: string) =>
    Object.hasOwn(fields, name) ? fields[name] : undefined;

  const value = (
    key: string,
    field: FilterField,
    raw: unknown
  ): { ok: true; value: unknown } | { ok: false } => {
    if (typeof raw !== "string") {
      issue(key, "Expected one value");
      return { ok: false };
    }
    if (raw.length > MAX_FILTER_VALUE_LENGTH) {
      issue(key, `At most ${MAX_FILTER_VALUE_LENGTH} characters`);
      return { ok: false };
    }
    const parsed = field.schema.safeParse(raw);
    if (!parsed.success) {
      for (const i of parsed.error.issues) issue(key, i.message);
      return { ok: false };
    }
    return { ok: true, value: parsed.data };
  };

  const clause = (
    key: string,
    name: string,
    field: FilterField,
    op: string,
    raw: unknown
  ) => {
    if (!field.operators.includes(op as FilterOperator)) {
      issue(key, `Operator "${op}" is not allowed for "${name}"`);
      return;
    }
    const add = (condition: Record<string, unknown>) =>
      clauses.push(
        field.toWhere
          ? field.toWhere(condition)
          : { [field.prismaField ?? name]: condition }
      );
    if (op === "in") {
      const parts = typeof raw === "string" ? raw.split(",") : [];
      if (parts.length > MAX_IN_VALUES) {
        issue(key, `At most ${MAX_IN_VALUES} values for "${name}"`);
        return;
      }
      const values: unknown[] = [];
      for (const part of parts) {
        const v = value(key, field, part.trim());
        if (!v.ok) return;
        values.push(v.value);
      }
      add({ in: values });
      return;
    }
    const v = value(key, field, raw);
    if (!v.ok) return;
    add(
      LIKE_OPERATORS.has(op as FilterOperator)
        ? { [op]: escapeLike(String(v.value)), mode: "insensitive" }
        : { [op]: v.value }
    );
  };

  for (const [key, raw] of Object.entries(query)) {
    const match = /^filter\[(.+)\]$/.exec(key);
    if (!match || raw === undefined || raw === "") continue;
    const name = match[1];
    if (name.endsWith("_op")) {
      if (!fieldFor(name.slice(0, -3))) {
        issue(key, `Filter "${name.slice(0, -3)}" is not allowed`);
      }
      continue;
    }

    // `filter[<field>_gte]=v` and the like.
    const range = /^(.+)_(gte|lte|gt|lt)$/.exec(name);
    if (range && fieldFor(range[1])) {
      const values = Array.isArray(raw) ? raw : [raw];
      if (!withinCap(key, range[1], values.length)) continue;
      for (const v of values) {
        clause(key, range[1], fieldFor(range[1])!, range[2], v);
      }
      continue;
    }

    const field = fieldFor(name);
    if (!field) {
      issue(key, `Filter "${name}" is not allowed`);
      continue;
    }
    const values = Array.isArray(raw) ? raw : [raw];
    if (!withinCap(key, name, values.length)) continue;
    // One operator applies to every value; repeated operators pair with the
    // values by position.
    const rawOps = query[`filter[${name}_op]`];
    const ops = Array.isArray(rawOps)
      ? rawOps.map(String)
      : values.map(() =>
          typeof rawOps === "string" && rawOps !== "" ? rawOps : "equals"
        );
    if (ops.length !== values.length) {
      issue(
        `filter[${name}_op]`,
        `${ops.length} operators for ${values.length} values of "${name}"`
      );
      continue;
    }
    values.forEach((v, i) => clause(key, name, field, ops[i], v));
  }

  return clauses.length > 0 ? { AND: clauses } : {};
};
