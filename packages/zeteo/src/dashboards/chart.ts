import type { ColumnType } from "../adapters/types.js";
import { z } from "zod";
import {
  cellOf,
  formatRuleProblems,
  formatRulesSchema,
} from "./formatRules.js";

// A panel's chart settings, our own format (version 1). Every field that
// names a column names a result column: a select item's `as`, else its path.

const columnName = z.string().min(1).max(200);
const decimals = z.int().min(0).max(6).optional();
const legend = z.enum(["auto", "none"]).optional();
const yColumns = z.array(columnName).min(1).max(10);
// Values of `y` drawn against a second axis on the right, for values of a
// different size than the rest.
const rightAxis = z.array(columnName).min(1).max(9).optional();

type WithRightAxis = { y: string[]; rightAxis?: string[] };

/** `rightAxis` names values of `y`, each once, and leaves one on the left. */
const checkRightAxis = (chart: WithRightAxis, ctx: z.RefinementCtx) => {
  if (!chart.rightAxis) return;
  const seen = new Set<string>();
  chart.rightAxis.forEach((name, i) => {
    if (!chart.y.includes(name)) {
      ctx.addIssue({
        code: "custom",
        path: ["rightAxis", i],
        message: "Must be one of the chart's y columns",
      });
    } else if (seen.has(name)) {
      ctx.addIssue({
        code: "custom",
        path: ["rightAxis", i],
        message: "Names a y column twice",
      });
    }
    seen.add(name);
  });
  if (chart.y.every((name) => seen.has(name))) {
    ctx.addIssue({
      code: "custom",
      path: ["rightAxis"],
      message: "Must leave at least one y column on the left axis",
    });
  }
};

const statChart = z.strictObject({
  type: z.literal("stat"),
  version: z.literal(1),
  value: columnName,
  compare: z.literal("next_row").optional(),
  unit: z.string().max(20).optional(),
  decimals,
  legend,
});

const lineChart = z
  .strictObject({
    type: z.literal("line"),
    version: z.literal(1),
    x: columnName,
    y: yColumns,
    rightAxis,
    series: columnName.optional(),
    decimals,
    legend,
  })
  .superRefine(checkRightAxis);

const areaChart = z
  .strictObject({
    type: z.literal("area"),
    version: z.literal(1),
    x: columnName,
    y: yColumns,
    rightAxis,
    series: columnName.optional(),
    stacked: z.boolean().optional(),
    decimals,
    legend,
  })
  .superRefine(checkRightAxis);

const barChart = z
  .strictObject({
    type: z.literal("bar"),
    version: z.literal(1),
    x: columnName,
    y: yColumns,
    rightAxis,
    series: columnName.optional(),
    stacked: z.boolean().optional(),
    horizontal: z.boolean().optional(),
    decimals,
    legend,
  })
  .superRefine((chart, ctx) => {
    checkRightAxis(chart, ctx);
    if (chart.horizontal && chart.rightAxis) {
      ctx.addIssue({
        code: "custom",
        path: ["rightAxis"],
        message: "A horizontal bar chart has no right axis",
      });
    }
  });

const pieChart = z.strictObject({
  type: z.literal("pie"),
  version: z.literal(1),
  label: columnName,
  value: columnName,
  donut: z.boolean().optional(),
  decimals,
  legend,
});

// `formatRules` colour rows and cells (formatRules.ts); with `columns`, a
// cell rule paints one of them.
const tableChart = z
  .strictObject({
    type: z.literal("table"),
    version: z.literal(1),
    columns: z.array(columnName).min(1).max(50).optional(),
    formatRules: formatRulesSchema.optional(),
    decimals,
    legend,
  })
  .superRefine((chart, ctx) => {
    if (!chart.columns) return;
    chart.formatRules?.forEach((rule, i) => {
      if (rule.target === "cell" && !chart.columns!.includes(cellOf(rule))) {
        ctx.addIssue({
          code: "custom",
          path: [
            "formatRules",
            i,
            rule.targetColumn === undefined ? "column" : "targetColumn",
          ],
          message: "A cell rule paints one of the table's columns",
        });
      }
    });
  });

// Value, target and max name result columns (the first row is read); `min`
// is a column name or a fixed number, 0 when left out.
const gaugeChart = z.strictObject({
  type: z.literal("gauge"),
  version: z.literal(1),
  value: columnName,
  max: columnName,
  target: columnName.optional(),
  min: z.union([columnName, z.number().finite()]).optional(),
  unit: z.string().max(20).optional(),
  decimals,
  legend,
});

export const chartSchema = z.discriminatedUnion("type", [
  statChart,
  lineChart,
  areaChart,
  barChart,
  pieChart,
  tableChart,
  gaugeChart,
]);

export type ChartSettings = z.infer<typeof chartSchema>;
export type ChartType = ChartSettings["type"];

export interface ChartProblem {
  /** The setting at fault: its key, with the index for a list (`y.1`). */
  setting: string;
  problem: "missing_column" | "wrong_type" | "wrong_value" | "needs_order";
}

/** A new panel's size on the 12-column grid, by chart type. */
export const DEFAULT_SIZES: Record<ChartType, { w: number; h: number }> = {
  stat: { w: 3, h: 2 },
  table: { w: 12, h: 4 },
  line: { w: 6, h: 4 },
  area: { w: 6, h: 4 },
  bar: { w: 6, h: 4 },
  pie: { w: 6, h: 4 },
  gauge: { w: 3, h: 3 },
};

const NUMBER: readonly ColumnType[] = ["number"];
const TEXT: readonly ColumnType[] = ["text"];
const X_AXIS: readonly ColumnType[] = ["date", "timestamp", "number"];

/**
 * What in `chart` does not fit the result `columns` (from the plan, so
 * nothing runs): a column that is not there, one of the wrong type, a
 * `compare` on a query with no `orderBy`, or a formatting rule's value not of
 * its column's type. Empty when it fits.
 */
export const chartProblems = (
  chart: ChartSettings,
  columns: readonly { name: string; type: ColumnType }[],
  query: { orderBy?: unknown }
): ChartProblem[] => {
  const types = new Map(columns.map((c) => [c.name, c.type]));
  const problems: ChartProblem[] = [];
  const check = (
    setting: string,
    name: string | undefined,
    allowed?: readonly ColumnType[]
  ) => {
    if (name === undefined) return;
    const type = types.get(name);
    if (type === undefined) {
      problems.push({ setting, problem: "missing_column" });
    } else if (allowed && !allowed.includes(type)) {
      problems.push({ setting, problem: "wrong_type" });
    }
  };
  const checkEach = (
    setting: string,
    names: readonly string[] | undefined,
    allowed?: readonly ColumnType[]
  ) => names?.forEach((name, i) => check(`${setting}.${i}`, name, allowed));

  switch (chart.type) {
    case "stat":
      check("value", chart.value, NUMBER);
      if (
        chart.compare !== undefined &&
        !(Array.isArray(query.orderBy) && query.orderBy.length > 0)
      ) {
        problems.push({ setting: "compare", problem: "needs_order" });
      }
      break;
    case "line":
    case "area":
      check("x", chart.x, X_AXIS);
      checkEach("y", chart.y, NUMBER);
      check("series", chart.series, TEXT);
      break;
    case "bar":
      check("x", chart.x);
      checkEach("y", chart.y, NUMBER);
      check("series", chart.series, TEXT);
      break;
    case "pie":
      check("label", chart.label, TEXT);
      check("value", chart.value, NUMBER);
      break;
    case "gauge":
      check("value", chart.value, NUMBER);
      check("max", chart.max, NUMBER);
      check("target", chart.target, NUMBER);
      if (typeof chart.min === "string") check("min", chart.min, NUMBER);
      break;
    case "table":
      checkEach("columns", chart.columns);
      problems.push(...formatRuleProblems(chart.formatRules, types));
      break;
  }
  return problems;
};
