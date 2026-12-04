import type {
  FormatColor,
  FormatCondition,
  FormatOperator,
  FormatRule,
  FormatValue,
  ResultColumn,
} from "@/features/dashboards/api/types";

// Conditional formatting, evaluated on the rows a table renders. Which
// operator a column's type takes and which values fit it follow the server's
// `src/dashboards/formatRules.ts`, which refuses a panel saved otherwise; a
// rule that stops fitting when the saved query changes paints nothing.

export const MAX_FORMAT_RULES = 20;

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

/** The operators a column of each type takes; text is not ordered. */
export const OPERATORS_BY_TYPE: Record<string, readonly FormatOperator[]> = {
  number: ORDERED,
  date: ORDERED,
  timestamp: ORDERED,
  text: ["eq", "ne", "in", "notIn", "contains", "startsWith", "isNull"],
  boolean: ["eq", "ne", "isNull"],
};

export const operatorsFor = (type: string): readonly FormatOperator[] =>
  OPERATORS_BY_TYPE[type] ?? ["isNull"];

export const operatorOf = (condition: FormatCondition): FormatOperator =>
  Object.keys(condition)[0] as FormatOperator;

const operandOf = (condition: FormatCondition): unknown =>
  (condition as Record<string, unknown>)[operatorOf(condition)];

/** The column a cell rule paints. */
export const cellOf = (rule: FormatRule): string =>
  rule.targetColumn ?? rule.column;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIMESTAMP =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;

const isDate = (v: string) => {
  if (!DATE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
};

/** Whether `value` is a value a condition on a column of `type` compares with. */
export const valueFits = (value: unknown, type: string): boolean => {
  switch (type) {
    case "number":
      return typeof value === "number" && Number.isFinite(value);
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

/** Whether a condition's operator suits a column of `type` and its values (each, for a list or a range) fit it. */
export const conditionFits = (
  condition: FormatCondition,
  type: string
): boolean => {
  const op = operatorOf(condition);
  if (!operatorsFor(type).includes(op)) return false;
  const operand = operandOf(condition);
  switch (op) {
    case "isNull":
      return typeof operand === "boolean";
    case "contains":
    case "startsWith":
      return typeof operand === "string" && operand !== "";
    case "between":
      return (
        Array.isArray(operand) &&
        operand.length === 2 &&
        operand.every((v) => valueFits(v, type))
      );
    case "in":
    case "notIn":
      return (
        Array.isArray(operand) &&
        operand.length > 0 &&
        operand.every((v) => valueFits(v, type))
      );
    default:
      return valueFits(operand, type);
  }
};

/** Whether a rule can be evaluated on a result of these columns: its columns are there and its condition fits. */
export const ruleFits = (
  rule: FormatRule,
  types: ReadonlyMap<string, string>
): boolean => {
  const type = types.get(rule.column);
  if (type === undefined || !conditionFits(rule.condition, type)) return false;
  return rule.target === "row" || types.has(cellOf(rule));
};

/**
 * A comparable form of a value of a column of `type`: a number for numbers
 * (decimals travel as strings) and for timestamps (their instant), the text
 * itself for dates and text; null when it has none.
 */
const comparable = (value: unknown, type: string): number | string | null => {
  if (value === null || value === undefined) return null;
  switch (type) {
    case "number": {
      const n = typeof value === "number" ? value : Number(value);
      return Number.isNaN(n) ? null : n;
    }
    case "timestamp": {
      const t = Date.parse(String(value));
      return Number.isNaN(t) ? null : t;
    }
    case "boolean":
      return typeof value === "boolean" ? String(value) : null;
    default:
      return typeof value === "string" ? value : String(value);
  }
};

const compare = (a: number | string, b: number | string) =>
  a < b ? -1 : a > b ? 1 : 0;

/**
 * Whether `value`, of a column of `type`, meets `condition`. Null meets only
 * `isNull: true`, as in a query's filters (`ne` and `notIn` included);
 * `contains` and `startsWith` ignore case.
 */
export const matches = (
  condition: FormatCondition,
  value: unknown,
  type: string
): boolean => {
  const op = operatorOf(condition);
  const operand = operandOf(condition);
  const isNull = value === null || value === undefined;
  if (op === "isNull") return isNull === operand;
  const v = comparable(value, type);
  if (v === null) return false;
  const of = (x: unknown) => comparable(x as FormatValue, type);
  switch (op) {
    case "contains":
    case "startsWith": {
      const text = String(v).toLowerCase();
      const part = String(operand).toLowerCase();
      return op === "contains" ? text.includes(part) : text.startsWith(part);
    }
    case "in":
    case "notIn": {
      const found = (operand as FormatValue[]).some((x) => of(x) === v);
      return op === "in" ? found : !found;
    }
    case "between": {
      const [low, high] = (operand as FormatValue[]).map(of);
      return (
        low !== null &&
        high !== null &&
        compare(v, low) >= 0 &&
        compare(v, high) <= 0
      );
    }
    default: {
      const o = of(operand);
      if (o === null) return false;
      const c = compare(v, o);
      switch (op) {
        case "eq":
          return c === 0;
        case "ne":
          return c !== 0;
        case "gt":
          return c > 0;
        case "gte":
          return c >= 0;
        case "lt":
          return c < 0;
        case "lte":
          return c <= 0;
      }
    }
  }
  return false;
};

/** A row's colours: the row's own, and each cell's by column name. */
export interface RowColors {
  row?: FormatColor;
  cells: Map<string, FormatColor>;
}

/**
 * The colour of each cell of each row under `rules`, the first matching rule
 * winning for a row and for each cell, and a cell's own rule over its
 * row's. Rules that do not fit the columns are skipped. Undefined for a row
 * no rule colours.
 */
export const rowColors = (
  rules: readonly FormatRule[] | undefined,
  columns: readonly ResultColumn[],
  rows: readonly unknown[][]
): (RowColors | undefined)[] => {
  if (!rules?.length) return [];
  const types = new Map(columns.map((c) => [c.name, c.type]));
  const index = new Map(columns.map((c, i) => [c.name, i]));
  const usable = rules.filter((r) => ruleFits(r, types));
  if (usable.length === 0) return [];
  return rows.map((row) => {
    let rowColor: FormatColor | undefined;
    const cells = new Map<string, FormatColor>();
    for (const rule of usable) {
      const done =
        rule.target === "row"
          ? rowColor !== undefined
          : cells.has(cellOf(rule));
      if (done) continue;
      const value = row[index.get(rule.column)!];
      if (!matches(rule.condition, value, types.get(rule.column)!)) continue;
      if (rule.target === "row") rowColor = rule.color;
      else cells.set(cellOf(rule), rule.color);
    }
    return rowColor === undefined && cells.size === 0
      ? undefined
      : { ...(rowColor && { row: rowColor }), cells };
  });
};

/** The colour a cell is painted: its own rule's, else its row's. */
export const cellColor = (
  colors: RowColors | undefined,
  column: string
): FormatColor | undefined => colors?.cells.get(column) ?? colors?.row;
