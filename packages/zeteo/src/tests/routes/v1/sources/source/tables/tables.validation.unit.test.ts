// @module-tag unit
// @module-tag platform
import { ListTablesQuerySchema } from "../../../../../../routes/v1/sources/source/tables/schemas.js";
import { describe, expect, it } from "vitest";

describe("ListTablesQuerySchema", () => {
  it("defaults to the name order, 50 a page, without missing tables", () => {
    expect(ListTablesQuerySchema.parse({})).toMatchObject({
      sort: "name",
      sortDir: "asc",
      limit: 50,
      includeMissing: false,
      includeTotal: false,
    });
  });

  it.each([
    [{ "filter[name]": "ord", "filter[name_op]": "startsWith" }],
    [{ "filter[schemaName]": "sales,hr", "filter[schemaName_op]": "in" }],
    [{ "filter[kind]": "view" }],
    [{ includeMissing: "true", includeTotal: "true", sort: "lastSeenAt" }],
  ])("accepts %j", (query) => {
    expect(ListTablesQuerySchema.safeParse(query).success).toBe(true);
  });

  it.each([
    ["a NUL character in a filter", { "filter[name]": "or\u0000ders" }],
    ["a kind that is none", { "filter[kind]": "materialized" }],
    ["a field that is not allowed", { "filter[rowCount]": "3" }],
    [
      "an operator the field does not allow",
      { "filter[kind]": "x", "filter[kind_op]": "gt" },
    ],
    ["a sort that is not allowed", { sort: "rowCount" }],
    ["includeMissing that is no boolean", { includeMissing: "1" }],
  ])("refuses %s", (_, query) => {
    expect(ListTablesQuerySchema.safeParse(query).success).toBe(false);
  });
});
