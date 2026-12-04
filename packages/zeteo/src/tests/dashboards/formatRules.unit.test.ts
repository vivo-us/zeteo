// @module-tag unit
// @module-tag platform
import { chartProblems, chartSchema } from "../../dashboards/chart.js";
import type { ColumnType } from "../../adapters/types.js";
import { describe, expect, it } from "vitest";
import {
  formatRuleProblems,
  formatRuleSchema,
  isFormatRuleProblem,
  MAX_FORMAT_RULES,
  type FormatRule,
} from "../../dashboards/formatRules.js";

const types = new Map<string, ColumnType>([
  ["margin", "number"],
  ["region", "text"],
  ["day", "date"],
  ["at", "timestamp"],
  ["paid", "boolean"],
  ["extra", "json"],
]);

const rule = (r: Partial<FormatRule> & Pick<FormatRule, "condition">) =>
  ({
    column: "margin",
    target: "row",
    color: "red",
    ...r,
  }) as FormatRule;

const table = (formatRules: unknown[], columns?: string[]) => ({
  type: "table",
  version: 1,
  ...(columns && { columns }),
  formatRules,
});

describe("formatRuleSchema", () => {
  it("accepts a row rule and a cell rule on another column", () => {
    expect(
      formatRuleSchema.safeParse(rule({ condition: { lt: 0 } })).success
    ).toBe(true);
    expect(
      formatRuleSchema.safeParse(
        rule({
          condition: { in: ["north", "south"] },
          column: "region",
          target: "cell",
          targetColumn: "margin",
          color: "amber",
        })
      ).success
    ).toBe(true);
  });

  it("refuses two operators, an unknown operator, a colour off the palette and a targetColumn on a row rule", () => {
    for (const bad of [
      rule({ condition: { lt: 0, gt: 1 } as never }),
      rule({ condition: { like: "a" } as never }),
      rule({ condition: { lt: 0 }, color: "pink" as never }),
      rule({ condition: { lt: 0 }, targetColumn: "region" }),
      rule({ condition: { in: [] } }),
      rule({ condition: { contains: "" } }),
      rule({ condition: { lt: 0 }, target: "column" as never }),
    ]) {
      expect(formatRuleSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("caps a table's rules", () => {
    const many = Array.from({ length: MAX_FORMAT_RULES + 1 }, () =>
      rule({ condition: { lt: 0 } })
    );
    expect(chartSchema.safeParse(table(many)).success).toBe(false);
    expect(
      chartSchema.safeParse(table(many.slice(0, MAX_FORMAT_RULES))).success
    ).toBe(true);
  });

  it("needs a cell rule to paint one of the table's columns when it lists them", () => {
    const cell = rule({ condition: { lt: 0 }, target: "cell" });
    expect(chartSchema.safeParse(table([cell], ["margin"])).success).toBe(true);
    const parsed = chartSchema.safeParse(table([cell], ["region"]));
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.path).toEqual(["formatRules", 0, "column"]);
    // A row rule may test a column the table does not show.
    expect(
      chartSchema.safeParse(table([rule({ condition: { lt: 0 } })], ["region"]))
        .success
    ).toBe(true);
  });

  it("has no rules on other chart types", () => {
    expect(
      chartSchema.safeParse({
        type: "stat",
        version: 1,
        value: "margin",
        formatRules: [rule({ condition: { lt: 0 } })],
      }).success
    ).toBe(false);
  });
});

describe("formatRuleProblems", () => {
  it("finds none in rules that fit their columns", () => {
    const rules = [
      rule({ condition: { lt: 0 } }),
      rule({ condition: { between: [0, 10] } }),
      rule({ column: "region", condition: { contains: "north" } }),
      rule({ column: "region", condition: { notIn: ["a", "b"] } }),
      rule({ column: "day", condition: { gte: "2026-01-31" } }),
      rule({ column: "at", condition: { lt: "2026-01-31T08:00:00Z" } }),
      rule({ column: "at", condition: { gt: "2026-01-31T08:00:00.5+02:00" } }),
      rule({ column: "paid", condition: { eq: false } }),
      rule({ column: "extra", condition: { isNull: true } }),
      rule({ condition: { lt: 0 }, target: "cell", targetColumn: "region" }),
    ];
    expect(formatRuleProblems(rules, types)).toEqual([]);
  });

  it("flags missing columns, operators the type does not take and values not of its type", () => {
    const rules = [
      rule({ column: "gone", condition: { lt: 0 } }),
      rule({ condition: { contains: "1" } }),
      rule({ column: "region", condition: { gt: "m" } }),
      rule({ column: "paid", condition: { in: [true] } }),
      rule({ condition: { lt: "0" } }),
      rule({ column: "day", condition: { eq: "2026-02-30" } }),
      rule({ column: "at", condition: { lt: "2026-01-31T08:00:00" } }),
      rule({ condition: { in: [1, "2"] } }),
      rule({ condition: { lt: 0 }, target: "cell", targetColumn: "gone" }),
    ];
    expect(formatRuleProblems(rules, types)).toEqual([
      { setting: "formatRules.0.column", problem: "missing_column" },
      { setting: "formatRules.1.condition", problem: "wrong_type" },
      { setting: "formatRules.2.condition", problem: "wrong_type" },
      { setting: "formatRules.3.condition", problem: "wrong_type" },
      { setting: "formatRules.4.condition", problem: "wrong_value" },
      { setting: "formatRules.5.condition", problem: "wrong_value" },
      { setting: "formatRules.6.condition", problem: "wrong_value" },
      { setting: "formatRules.7.condition", problem: "wrong_value" },
      { setting: "formatRules.8.targetColumn", problem: "missing_column" },
    ]);
  });

  it("are chart problems of a table, told apart from the rest", () => {
    const chart = chartSchema.parse(
      table([rule({ column: "gone", condition: { lt: 0 } })], ["missing"])
    );
    const problems = chartProblems(
      chart,
      [{ name: "margin", type: "number" }],
      {}
    );
    expect(problems).toEqual([
      { setting: "columns.0", problem: "missing_column" },
      { setting: "formatRules.0.column", problem: "missing_column" },
    ]);
    expect(problems.map(isFormatRuleProblem)).toEqual([false, true]);
  });
});
