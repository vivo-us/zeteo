import type { FormatRule } from "@/features/dashboards/api/types";
import { describe, expect, it } from "vitest";
import {
  cellColor,
  conditionFits,
  matches,
  rowColors,
  ruleFits,
} from "./formatRules";

describe("matches", () => {
  it("compares numbers, decimals sent as text included", () => {
    expect(matches({ lt: 0 }, -1, "number")).toBe(true);
    expect(matches({ lt: 0 }, "-0.5", "number")).toBe(true);
    expect(matches({ gte: 10 }, "10.000", "number")).toBe(true);
    expect(matches({ between: [1, 2] }, 2, "number")).toBe(true);
    expect(matches({ between: [1, 2] }, 2.01, "number")).toBe(false);
    expect(matches({ in: [1, 2] }, "2", "number")).toBe(true);
    expect(matches({ ne: 1 }, 1, "number")).toBe(false);
  });

  it("compares dates as dates and timestamps by their instant", () => {
    expect(matches({ lt: "2026-02-01" }, "2026-01-31", "date")).toBe(true);
    expect(matches({ gt: "2026-02-01" }, "2026-01-31", "date")).toBe(false);
    expect(
      matches(
        { eq: "2026-01-31T10:00:00+02:00" },
        "2026-01-31T08:00:00.000Z",
        "timestamp"
      )
    ).toBe(true);
    expect(
      matches(
        { lt: "2026-01-31T08:00:00Z" },
        "2026-01-31T07:59:59.999Z",
        "timestamp"
      )
    ).toBe(true);
  });

  it("matches text exactly, and contains and startsWith whatever the case", () => {
    expect(matches({ eq: "North" }, "north", "text")).toBe(false);
    expect(matches({ contains: "OR" }, "North", "text")).toBe(true);
    expect(matches({ startsWith: "no" }, "North", "text")).toBe(true);
    expect(matches({ notIn: ["South"] }, "North", "text")).toBe(true);
  });

  it("matches booleans", () => {
    expect(matches({ eq: true }, true, "boolean")).toBe(true);
    expect(matches({ ne: true }, false, "boolean")).toBe(true);
  });

  it("lets null meet only isNull: true, as a filter does", () => {
    expect(matches({ isNull: true }, null, "number")).toBe(true);
    expect(matches({ isNull: false }, null, "number")).toBe(false);
    expect(matches({ isNull: false }, 0, "number")).toBe(true);
    expect(matches({ ne: 1 }, null, "number")).toBe(false);
    expect(matches({ notIn: ["a"] }, null, "text")).toBe(false);
  });
});

describe("conditionFits", () => {
  it("needs an operator the type takes and values of its type", () => {
    expect(conditionFits({ lt: 0 }, "number")).toBe(true);
    expect(conditionFits({ lt: "" }, "number")).toBe(false);
    expect(conditionFits({ gt: "m" }, "text")).toBe(false);
    expect(conditionFits({ contains: "" }, "text")).toBe(false);
    expect(conditionFits({ in: [] }, "text")).toBe(false);
    expect(conditionFits({ lt: "2026-02-30" }, "date")).toBe(false);
    expect(conditionFits({ lt: "2026-01-31T08:00:00" }, "timestamp")).toBe(
      false
    );
    expect(conditionFits({ isNull: true }, "json")).toBe(true);
    expect(conditionFits({ eq: "{}" }, "json")).toBe(false);
  });
});

const columns = [
  { name: "name", type: "text" },
  { name: "margin", type: "number" },
  { name: "revenue", type: "number" },
];
const rows = [
  ["a", -1, 100],
  ["b", 0.5, 200],
  ["c", null, 300],
];

const rule = (r: Partial<FormatRule>): FormatRule => ({
  column: "margin",
  condition: { lt: 0 },
  target: "row",
  color: "red",
  ...r,
});

describe("rowColors", () => {
  it("colours rows and cells, the first matching rule winning, and a cell's own over its row's", () => {
    const colors = rowColors(
      [
        rule({}),
        rule({ condition: { lt: 1 }, color: "amber" }),
        rule({
          condition: { lt: 0 },
          target: "cell",
          targetColumn: "revenue",
          color: "blue",
        }),
        rule({
          condition: { lt: 100 },
          target: "cell",
          targetColumn: "revenue",
          color: "grey",
        }),
        rule({ condition: { isNull: true }, target: "cell", color: "green" }),
      ],
      columns,
      rows
    );
    expect(cellColor(colors[0], "name")).toBe("red");
    expect(cellColor(colors[0], "revenue")).toBe("blue");
    expect(cellColor(colors[1], "name")).toBe("amber");
    expect(cellColor(colors[1], "revenue")).toBe("grey");
    expect(cellColor(colors[2], "margin")).toBe("green");
    expect(cellColor(colors[2], "name")).toBeUndefined();
  });

  it("skips a rule whose columns are gone or whose condition no longer fits", () => {
    const stale = [
      rule({ column: "gone" }),
      rule({ target: "cell", targetColumn: "gone" }),
      rule({ column: "name" }),
    ];
    expect(
      stale.map((r) =>
        ruleFits(r, new Map(columns.map((c) => [c.name, c.type])))
      )
    ).toEqual([false, false, false]);
    expect(rowColors(stale, columns, rows)).toEqual([]);
    expect(rowColors(undefined, columns, rows)).toEqual([]);
  });
});
