import type { ColumnType } from "../adapters/types.js";
import { noNul } from "../utils/text.js";
import { z } from "zod";

// Conditional formatting: rules that colour a result's row or one of its
// cells when a value of the row meets a condition. Only the table chart has
// them today; nothing here is specific to it, so a later chart over the same
// result rows takes the same rules. The UI evaluates them on the rows it
// renders (zeteo-ui's `features/dashboards/utils/formatRules.ts`, which
// follows the operator and value rules below); the server checks them
// against the planned result columns.

export const MAX_FORMAT_RULES = 20;
const MAX_IN_VALUES = 50;
const MAX_TEXT = 200;

/** Theme colours a rule paints with; the UI maps each to a theme token that works in light and dark. */
export const FORMAT_COLORS = ["red", "amber", "green", "blue", "grey"] as const;

export const FORMAT_OPERATORS = [
  "eq",
  "ne",
  "gt",
  "gte",
  "lt",
  "lte",
  "between",
  "in",
  "notIn",
  "contains",
  "startsWith",
  "isNull",
] as const;
export type FormatOperator = (typeof FORMAT_OPERATORS)[number];

const ORDERED: readonly FormatOperator[] = [
  "eq",
  "ne",
  "gt",
  "gte",
  "lt",
  "lte",
  "between",
  "in",
  "notIn",
  "isNull",
];

/** The operators a column of each type takes; text is not ordered, as engines sort it by their own collation. */
export const OPERATORS_BY_TYPE: Record<ColumnType, readonly FormatOperator[]> =
  {
    number: ORDERED,
    date: ORDERED,
    timestamp: ORDERED,
    text: ["eq", "ne", "in", "notIn", "contains", "startsWith", "isNull"],
    boolean: ["eq", "ne", "isNull"],
    json: ["isNull"],
    other: ["isNull"],
  };

const columnName = z.string().min(1).max(200);
const scalar = z.union([
  noNul(z.string().max(MAX_TEXT)),
  z.number().finite(),
  z.boolean(),
]);
const matchText = noNul(z.string().min(1).max(MAX_TEXT));
const scalars = z.array(scalar).min(1).max(MAX_IN_VALUES);

/** Exactly one operator and its value, as in the query language's filters. */
export const formatConditionSchema = z.union(
  [
    z.strictObject({ eq: scalar }),
    z.strictObject({ ne: scalar }),
    z.strictObject({ gt: scalar }),
    z.strictObject({ gte: scalar }),
    z.strictObject({ lt: scalar }),
    z.strictObject({ lte: scalar }),
    z.strictObject({ between: z.tuple([scalar, scalar]) }),
    z.strictObject({ in: scalars }),
    z.strictObject({ notIn: scalars }),
    z.strictObject({ contains: matchText }),
    z.strictObject({ startsWith: matchText }),
    z.strictObject({ isNull: z.boolean() }),
  ],
  {
    error: `A condition takes exactly one operator: ${FORMAT_OPERATORS.join(", ")}`,
  }
);
export type FormatCondition = z.infer<typeof formatConditionSchema>;

/**
 * One rule: when `column`'s value meets `condition`, paint the whole row, or
 * one cell: `targetColumn`'s, else `column`'s own.
 */
export const formatRuleSchema = z
  .strictObject({
    column: columnName,
    condition: formatConditionSchema,
    target: z.enum(["row", "cell"]),
    targetColumn: columnName.optional(),
    color: z.enum(FORMAT_COLORS),
  })
  .superRefine((rule, ctx) => {
    if (rule.target === "row" && rule.targetColumn !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["targetColumn"],
        message: 'Only a rule with target "cell" names a targetColumn',
      });
    }
  });
export type FormatRule = z.infer<typeof formatRuleSchema>;

export const formatRulesSchema = z
  .array(formatRuleSchema)
  .min(1)
  .max(MAX_FORMAT_RULES);

/** The column a cell rule paints. */
export const cellOf = (rule: FormatRule): string =>
  rule.targetColumn ?? rule.column;

/** The operator of a condition (it has exactly one). */
export const operatorOf = (condition: FormatCondition): FormatOperator =>
  Object.keys(condition)[0] as FormatOperator;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
// ISO 8601 with a time and an offset or Z, as the query language takes timestamps.
const TIMESTAMP =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;

/** A real calendar date: `2026-02-30` is not one. */
const isDate = (v: string) => {
  if (!DATE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
};

/** Whether `value` is a value of a column of `type` a condition can compare with. */
const fits = (value: unknown, type: ColumnType): boolean => {
  switch (type) {
    case "number":
      return typeof value === "number";
    case "date":
      return typeof value === "string" && isDate(value);
    case "timestamp":
      return (
        typeof value === "string" &&
        TIMESTAMP.test(value) &&
        !Number.isNaN(Date.parse(value))
      );
    case "text":
      return typeof value === "string";
    case "boolean":
      return typeof value === "boolean";
    default:
      return false;
  }
};

/** Whether the condition's value (each, for a list or a range) fits a column of `type`. */
export const conditionFits = (
  condition: FormatCondition,
  type: ColumnType
): boolean => {
  const op = operatorOf(condition);
  const value = (condition as Record<string, unknown>)[op];
  switch (op) {
    case "isNull":
      return true;
    case "contains":
    case "startsWith":
      return type === "text";
    case "between":
    case "in":
    case "notIn":
      return (value as unknown[]).every((v) => fits(v, type));
    default:
      return fits(value, type);
  }
};

export interface FormatRuleProblem {
  setting: string;
  problem: "missing_column" | "wrong_type" | "wrong_value";
}

/**
 * What in `rules` does not fit the result columns `types`: a column that is
 * not there, an operator the column's type does not take, or a value that is
 * not of the column's type. `setting` is `<prefix>.<i>.<field>`.
 */
export const formatRuleProblems = (
  rules: readonly FormatRule[] | undefined,
  types: ReadonlyMap<string, ColumnType>,
  prefix = "formatRules"
): FormatRuleProblem[] => {
  const problems: FormatRuleProblem[] = [];
  rules?.forEach((rule, i) => {
    const at = (field: string) => `${prefix}.${i}.${field}`;
    const type = types.get(rule.column);
    if (type === undefined) {
      problems.push({ setting: at("column"), problem: "missing_column" });
    } else if (!OPERATORS_BY_TYPE[type].includes(operatorOf(rule.condition))) {
      problems.push({ setting: at("condition"), problem: "wrong_type" });
    } else if (!conditionFits(rule.condition, type)) {
      problems.push({ setting: at("condition"), problem: "wrong_value" });
    }
    if (rule.targetColumn !== undefined && !types.has(rule.targetColumn)) {
      problems.push({ setting: at("targetColumn"), problem: "missing_column" });
    }
  });
  return problems;
};

/** Whether a chart problem is about a formatting rule, which stops a save but never a panel from showing. */
export const isFormatRuleProblem = (problem: { setting: string }): boolean =>
  problem.setting.startsWith("formatRules.");
