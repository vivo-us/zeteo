/** What a panel's chart is drawn from: the saved query's result (the engine's column types). */
export interface RunResult {
  columns: { name: string; type: string }[];
  rows: unknown[][];
  truncated: boolean;
  /** The caller's rows are limited by a row rule. */
  rowsLimited?: boolean;
}

interface ChartBase {
  version: 1;
  legend?: "auto" | "none";
  decimals?: number;
}

export interface StatSettings extends ChartBase {
  type: "stat";
  value: string;
  compare?: "next_row";
  unit?: string;
}
export interface LineSettings extends ChartBase {
  type: "line";
  x: string;
  y: string[];
  /** Values of `y` drawn against a second axis on the right. */
  rightAxis?: string[];
  series?: string;
}
export interface AreaSettings extends ChartBase {
  type: "area";
  x: string;
  y: string[];
  /** Values of `y` drawn against a second axis on the right. */
  rightAxis?: string[];
  series?: string;
  stacked?: boolean;
}
export interface BarSettings extends ChartBase {
  type: "bar";
  x: string;
  y: string[];
  /** Values of `y` drawn against a second axis on the right. */
  rightAxis?: string[];
  series?: string;
  stacked?: boolean;
  horizontal?: boolean;
}
export interface PieSettings extends ChartBase {
  type: "pie";
  label: string;
  value: string;
  donut?: boolean;
}
export interface GaugeSettings extends ChartBase {
  type: "gauge";
  value: string;
  max: string;
  target?: string;
  /** A number column's name, or a fixed number; 0 when left out. */
  min?: string | number;
  unit?: string;
}
export interface TableSettings extends ChartBase {
  type: "table";
  columns?: string[];
  /** Rules colouring rows and cells, in order (at most `MAX_FORMAT_RULES`). */
  formatRules?: FormatRule[];
}

/** A value a formatting rule compares with, of its column's type. */
export type FormatValue = string | number | boolean;

/** Exactly one operator and its value, as in a query's `where` (the server's `formatConditionSchema`). */
export type FormatCondition =
  | { eq: FormatValue }
  | { ne: FormatValue }
  | { gt: FormatValue }
  | { gte: FormatValue }
  | { lt: FormatValue }
  | { lte: FormatValue }
  | { between: [FormatValue, FormatValue] }
  | { in: FormatValue[] }
  | { notIn: FormatValue[] }
  | { contains: string }
  | { startsWith: string }
  | { isNull: boolean };

type KeysOf<T> = T extends unknown ? keyof T : never;
export type FormatOperator = KeysOf<FormatCondition>;

export const FORMAT_COLORS = ["red", "amber", "green", "blue", "grey"] as const;
export type FormatColor = (typeof FORMAT_COLORS)[number];

/** When `column`'s value meets `condition`, colour the row, or one cell: `targetColumn`'s, else `column`'s. */
export interface FormatRule {
  column: string;
  condition: FormatCondition;
  target: "row" | "cell";
  /** Only with `target: "cell"`. */
  targetColumn?: string;
  color: FormatColor;
}

/** The chart settings format, version 1 (the server validates the same shape). */
export type ChartSettings =
  | StatSettings
  | LineSettings
  | AreaSettings
  | BarSettings
  | PieSettings
  | GaugeSettings
  | TableSettings;

export type ChartType = ChartSettings["type"];

/** A result column as the engine types it. */
export interface ResultColumn {
  name: string;
  type: string;
}

/** The range keys a dashboard and a run take (the server's `TIME_RANGE_KEYS`). */
export const TIME_RANGE_KEYS = [
  "last_15_minutes",
  "last_hour",
  "last_6_hours",
  "last_24_hours",
  "last_7_days",
  "last_30_days",
  "last_90_days",
  "last_6_months",
  "last_year",
  "last_2_years",
  "today",
  "this_week",
  "this_month",
  "this_quarter",
  "this_year",
  "previous_week",
  "previous_month",
  "previous_quarter",
  "previous_year",
] as const;

export type TimeRangeKey = (typeof TIME_RANGE_KEYS)[number];

export type PanelState =
  | "ok"
  | "not_accessible"
  | "saved_query_deleted"
  | "saved_panel_deleted"
  | "not_available"
  | "needs_update";

/** What in a panel's settings does not fit: the setting's key (`y.1` for a list) and why. */
export interface ChartProblem {
  setting: string;
  problem: string;
}

/** A panel as a viewer sees it: settings and ids only when `ok`. A section header runs nothing and is always `ok`. */
export interface Panel {
  id: string;
  /** The tab it is on; its place is on that tab's grid. */
  tabId: string;
  kind: "own" | "linked" | "section";
  x: number;
  y: number;
  w: number;
  h: number;
  title: string | null;
  /** A section header's line under its title. */
  subtitle?: string;
  state: PanelState;
  message?: string;
  chart?: ChartSettings;
  timeColumn?: string;
  savedQueryId?: string;
  savedPanelId?: string;
  /** For the panel's editor alone. */
  problems?: ChartProblem[];
}

export type DashboardTheme = "light" | "dark" | "auto";

export interface DashboardSummary {
  id: string;
  name: string;
  description: string;
  owner: { id: string; name: string | null };
  timeRange: TimeRangeKey | null;
  refreshSeconds: number | null;
  theme: DashboardTheme;
  createdAt: string;
  updatedAt: string;
  sharedAt?: string;
  shareCount?: number;
  url?: string;
}

/** A page of a dashboard, with its own grid of panels. */
export interface DashboardTab {
  id: string;
  name: string;
  /** Its place among the dashboard's tabs, from 0. */
  position: number;
}

/** A dashboard with its tabs (at least one, in order) and the panels of every tab. */
export interface Dashboard extends DashboardSummary {
  tabs: DashboardTab[];
  panels: Panel[];
}

export interface SavedPanel {
  id: string;
  name: string;
  description: string;
  owner: { id: string; name: string | null };
  state: PanelState;
  message?: string;
  chart?: ChartSettings;
  timeColumn?: string;
  savedQueryId?: string;
  problems?: ChartProblem[];
  usedBy?: { dashboards: number };
  createdAt: string;
  updatedAt: string;
  sharedAt?: string;
  shareCount?: number;
}

/** A dashboard run's result for one panel. */
export interface PanelResult extends RunResult {
  truncatedBy?: "rows" | "bytes";
  notice?: string;
}

/** One line of a dashboard run's NDJSON stream. */
export interface PanelLine {
  panelId: string;
  state: PanelState;
  message?: string;
  result?: PanelResult;
  /** The viewer's rows were limited by a row rule. */
  rowsLimited?: boolean;
  cachedAt?: string;
  error?: { error: string; error_description: string };
}

/** The changes a panel's editor makes to an own panel. */
export interface OwnPanelSettings {
  savedQueryId: string;
  chart: ChartSettings;
  timeColumn?: string;
}
