// @module-tag unit
// @module-tag platform
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  escapeLike,
  MAX_CLAUSES_PER_FILTER,
  MAX_FILTER_VALUE_LENGTH,
  MAX_IN_VALUES,
  parseFilters,
  type FilterField,
} from "../../utils/filters.js";

const fields: Record<string, FilterField> = {
  name: { operators: ["equals", "contains", "startsWith"], schema: z.string() },
  ownerId: { operators: ["equals", "in"], schema: z.guid() },
  createdAt: {
    operators: ["gte", "lt"],
    schema: z.iso.datetime().transform((v) => new Date(v)),
  },
  status: { operators: ["equals"], schema: z.string(), prismaField: "state" },
  memberOf: {
    operators: ["equals", "in"],
    schema: z.guid(),
    toWhere: (condition) => ({
      memberships: { some: { organizationId: condition } },
    }),
  },
};

const ID = "01937c5e-8f2a-7b3c-9d4e-5f6a7b8c9d0e";
const ID2 = "01937c5e-8f2a-7b3c-9d4e-5f6a7b8c9d0f";

const parse = (query: Record<string, unknown>) =>
  z
    .looseObject({})
    .transform((q, ctx) => parseFilters(q, fields, ctx))
    .safeParse(query);

const where = (query: Record<string, unknown>) => {
  const result = parse(query);
  if (!result.success) throw new Error(JSON.stringify(result.error.issues));
  return result.data;
};

const issues = (query: Record<string, unknown>) => {
  const result = parse(query);
  return result.success ? [] : result.error.issues.map((i) => i.message);
};

describe("parseFilters", () => {
  it("is empty without filters, and ignores other keys and empty values", () => {
    expect(where({ limit: "5", "filter[name]": "" })).toEqual({});
  });

  it("defaults to equals", () => {
    expect(where({ "filter[name]": "Ann" })).toEqual({
      AND: [{ name: { equals: "Ann" } }],
    });
  });

  it("matches text without case and without wildcards", () => {
    expect(
      where({ "filter[name]": "50%_off", "filter[name_op]": "contains" })
    ).toEqual({
      AND: [{ name: { contains: "50\\%\\_off", mode: "insensitive" } }],
    });
  });

  it("takes a comma-separated list for in", () => {
    expect(
      where({ "filter[ownerId]": `${ID}, ${ID2}`, "filter[ownerId_op]": "in" })
    ).toEqual({ AND: [{ ownerId: { in: [ID, ID2] } }] });
  });

  it("takes ranges in the key and ANDs every clause", () => {
    expect(
      where({
        "filter[createdAt_gte]": "2026-01-01T00:00:00Z",
        "filter[createdAt_lt]": "2026-02-01T00:00:00Z",
      })
    ).toEqual({
      AND: [
        { createdAt: { gte: new Date("2026-01-01T00:00:00Z") } },
        { createdAt: { lt: new Date("2026-02-01T00:00:00Z") } },
      ],
    });
  });

  it("pairs repeated values with repeated operators", () => {
    expect(
      where({
        "filter[name]": ["a", "Ann"],
        "filter[name_op]": ["startsWith", "equals"],
      })
    ).toEqual({
      AND: [
        { name: { startsWith: "a", mode: "insensitive" } },
        { name: { equals: "Ann" } },
      ],
    });
  });

  it("filters the Prisma field the filter names", () => {
    expect(where({ "filter[status]": "open" })).toEqual({
      AND: [{ state: { equals: "open" } }],
    });
  });

  it("lets a field that isn't a column build its own where", () => {
    expect(
      where({ "filter[memberOf]": `${ID},${ID2}`, "filter[memberOf_op]": "in" })
    ).toEqual({
      AND: [{ memberships: { some: { organizationId: { in: [ID, ID2] } } } }],
    });
  });

  it.each([
    [{ "filter[email]": "a" }, 'Filter "email" is not allowed'],
    [{ "filter[email_op]": "contains" }, 'Filter "email" is not allowed'],
    [{ "filter[constructor]": "a" }, 'Filter "constructor" is not allowed'],
    [
      { "filter[ownerId]": ID, "filter[ownerId_op]": "contains" },
      'Operator "contains" is not allowed for "ownerId"',
    ],
    [
      { "filter[createdAt_lte]": "2026-01-01T00:00:00Z" },
      'Operator "lte" is not allowed for "createdAt"',
    ],
    [
      { "filter[name]": ["a", "b"], "filter[name_op]": ["contains"] },
      '1 operators for 2 values of "name"',
    ],
    [
      { "filter[name]": "x".repeat(MAX_FILTER_VALUE_LENGTH + 1) },
      `At most ${MAX_FILTER_VALUE_LENGTH} characters`,
    ],
    [
      {
        "filter[ownerId]": Array(MAX_IN_VALUES + 1)
          .fill(ID)
          .join(","),
        "filter[ownerId_op]": "in",
      },
      `At most ${MAX_IN_VALUES} values for "ownerId"`,
    ],
    [
      { "filter[name]": Array(MAX_CLAUSES_PER_FILTER + 1).fill("a") },
      `At most ${MAX_CLAUSES_PER_FILTER} values for "name"`,
    ],
    [
      {
        "filter[createdAt_gte]": Array(MAX_CLAUSES_PER_FILTER + 1).fill(
          "2026-01-01T00:00:00Z"
        ),
      },
      `At most ${MAX_CLAUSES_PER_FILTER} values for "createdAt"`,
    ],
    [
      {
        "filter[createdAt_gte]": Array(MAX_CLAUSES_PER_FILTER).fill(
          "2026-01-01T00:00:00Z"
        ),
        "filter[createdAt_lt]": "2027-01-01T00:00:00Z",
      },
      `At most ${MAX_CLAUSES_PER_FILTER} values for "createdAt"`,
    ],
  ])("refuses %o", (query, message) => {
    expect(issues(query)).toContain(message);
  });

  it("refuses a value its field's schema refuses", () => {
    expect(issues({ "filter[ownerId]": "not-a-uuid" })).not.toEqual([]);
  });
});

describe("escapeLike", () => {
  it("escapes LIKE's wildcards and escape character", () => {
    expect(escapeLike("a%b_c\\d")).toBe("a\\%b\\_c\\\\d");
  });
});
