// @module-tag unit
// @module-tag platform
import { DeclareRelationSchema } from "../../../../../../routes/v1/sources/source/relations/schemas.js";
import { describe, expect, it } from "vitest";

const relation = {
  name: "by_region",
  fromTableId: "0198f7a2-0000-7000-8000-000000000001",
  fromColumns: ["region"],
  toTableId: "0198f7a2-0000-7000-8000-000000000002",
  toColumns: ["region"],
  toMany: true,
};

describe("DeclareRelationSchema", () => {
  it("accepts a relation without NUL", () => {
    expect(DeclareRelationSchema.safeParse(relation).success).toBe(true);
  });

  it.each([
    ["the name", { name: "by\u0000region" }],
    ["a from column", { fromColumns: ["re\u0000gion"] }],
    ["a to column", { toColumns: ["re\u0000gion"] }],
  ])("refuses a NUL character in %s", (_, change) => {
    expect(
      DeclareRelationSchema.safeParse({ ...relation, ...change }).success
    ).toBe(false);
  });
});
