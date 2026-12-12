// @module-tag unit
// @module-tag platform
import { postgresDialect } from "../../adapters/sql/dialects/postgres.js";
import type { RowRule, RuleColumn } from "../../row-rules/resolve.js";
import { ruleCondition } from "../../managed/ruleSql.js";
import { describe, expect, it } from "vitest";

const columns = new Map<string, RuleColumn>([
  [
    "c_region",
    { id: "c_region", name: "region", type: "text", nativeType: "text" },
  ],
  [
    "c_qty",
    { id: "c_qty", name: "qty", type: "number", nativeType: "numeric" },
  ],
]);

const filter = (f: object): RowRule => ({
  kind: "filter",
  filter: f as never,
  columns,
  descriptions: [],
});

const render = (rule: RowRule | undefined, alias?: string) => {
  const c = ruleCondition(rule, alias);
  if (typeof c === "string") throw new Error(c);
  return c.compile(postgresDialect.kysely);
};

describe("ruleCondition", () => {
  it("is true with no rule", () => {
    expect(render(undefined).sql).toBe("true");
  });

  it("is never or unavailable for those kinds", () => {
    expect(ruleCondition({ kind: "never" })).toBe("never");
    expect(
      ruleCondition({ kind: "unavailable", reason: "column_missing" })
    ).toBe("unavailable");
  });

  it("is unavailable when a rule column is gone", () => {
    expect(ruleCondition(filter({ c_gone: { eq: "x" } }))).toBe("unavailable");
  });

  it("binds every value as a parameter, with no literal in the text", () => {
    const { sql, parameters } = render(
      filter({
        and: [{ c_region: { in: ["EMEA", "APAC"] } }, { c_qty: { gt: 41 } }],
      })
    );
    expect(sql).not.toMatch(/EMEA|APAC|41/);
    expect(JSON.stringify(parameters)).toMatch(/EMEA/);
    expect(JSON.stringify(parameters)).toMatch(/APAC/);
    expect(JSON.stringify(parameters)).toMatch(/41/);
    expect(sql).toContain('"region"');
  });

  it("does not let a value become SQL", () => {
    const { sql } = render(
      filter({ c_region: { eq: "x'; drop table t; --" } })
    );
    expect(sql).not.toMatch(/drop table/);
  });

  it("qualifies columns with the alias", () => {
    const { sql } = render(filter({ c_region: { eq: "EMEA" } }), "t");
    expect(sql).toContain('"t"."region"');
  });
});
