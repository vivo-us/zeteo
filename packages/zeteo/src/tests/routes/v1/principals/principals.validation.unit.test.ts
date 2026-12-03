// @module-tag unit
// @module-tag platform
import { LookupPrincipalsBodySchema } from "../../../../routes/v1/principals/lookup/schemas.js";
import { PrincipalsQuerySchema } from "../../../../routes/v1/principals/schemas.js";
import { searchTermsOf } from "../../../../principals/page.js";
import { describe, expect, it } from "vitest";

const ID = "0197d000-0000-7000-8000-000000000001";

const terms = (query: Record<string, string>) =>
  searchTermsOf(PrincipalsQuerySchema.parse(query).filterWhere);

describe("PrincipalsQuerySchema", () => {
  it("defaults to 50 a page, by name", () => {
    const q = PrincipalsQuerySchema.parse({
      "filter[type]": "user",
      "filter[name]": "ab",
      "filter[name_op]": "contains",
    });
    expect(q.limit).toBe(50);
    expect(q.sort).toBe("name");
    expect(q.sortDir).toBe("asc");
  });

  it("accepts the bounds of a search", () => {
    expect(
      terms({
        "filter[type]": "group",
        "filter[name]": "x".repeat(100),
        "filter[name_op]": "contains",
      })
    ).toEqual({ type: "group", name: "x".repeat(100) });
    expect(PrincipalsQuerySchema.safeParse({ limit: "200" }).success).toBe(
      true
    );
  });

  it("reads a name with LIKE characters literally", () => {
    expect(
      terms({
        "filter[type]": "user",
        "filter[name]": "a_b%",
        "filter[name_op]": "contains",
      }).name
    ).toBe("a_b%");
  });

  it.each([
    [
      "a name of 1 character",
      {
        "filter[type]": "user",
        "filter[name]": "a",
        "filter[name_op]": "contains",
      },
    ],
    [
      "a name of 101 characters",
      {
        "filter[type]": "user",
        "filter[name]": "x".repeat(101),
        "filter[name_op]": "contains",
      },
    ],
    ["no name", { "filter[type]": "user" }],
    ["no type", { "filter[name]": "ab" }],
  ])("refuses %s as a search", (_, query) => {
    expect(() => terms(query)).toThrow();
  });

  it.each([
    ["limit 0", { limit: "0" }],
    ["limit 201", { limit: "201" }],
    ["a type that is neither", { "filter[type]": "robot" }],
    ["a filter it does not have", { "filter[email]": "ab" }],
    [
      "a name operator it does not have",
      { "filter[name_op]": "equals", "filter[name]": "ab" },
    ],
    ["a plain parameter", { type: "user" }],
    ["a total", { includeTotal: "true" }],
  ])("refuses %s", (_, query) => {
    expect(PrincipalsQuerySchema.safeParse(query).success).toBe(false);
  });
});

describe("LookupPrincipalsBodySchema", () => {
  const refs = (n: number) =>
    Array.from({ length: n }, () => ({ type: "user", id: ID }));

  it("accepts 1 and 100 principals", () => {
    expect(
      LookupPrincipalsBodySchema.safeParse({ principals: refs(1) }).success
    ).toBe(true);
    expect(
      LookupPrincipalsBodySchema.safeParse({ principals: refs(100) }).success
    ).toBe(true);
  });

  it.each([
    ["0 principals", { principals: [] }],
    ["101 principals", { principals: refs(101) }],
    ["an id that is no UUID", { principals: [{ type: "user", id: "nope" }] }],
    ["a type that is neither", { principals: [{ type: "robot", id: ID }] }],
    ["an unknown key", { principals: refs(1), extra: 1 }],
  ])("refuses %s", (_, body) => {
    expect(LookupPrincipalsBodySchema.safeParse(body).success).toBe(false);
  });
});
