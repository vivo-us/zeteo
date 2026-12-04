import type {
  SavedQueryShare,
  SavedQueryShares,
  SharePrincipal,
} from "./savedQueries.js";
import type {
  ColumnType,
  IdFilter,
  ListOptions,
  RangeFilter,
  TextFilter,
} from "./common.js";

/**
 * A named time range for a dashboard, applied to each panel's time column as
 * `>= start` and `< end`. The `last_*` ranges run from that long before now to
 * the start of the next minute; the others are the calendar day, week
 * (starting Monday), month, quarter or year, in UTC.
 */
export type TimeRangeKey =
  | "last_15_minutes"
  | "last_hour"
  | "last_6_hours"
  | "last_24_hours"
  | "last_7_days"
  | "last_30_days"
  | "last_90_days"
  | "last_6_months"
  | "last_year"
  | "last_2_years"
  | "today"
  | "this_week"
  | "this_month"
  | "this_quarter"
  | "this_year"
  | "previous_week"
  | "previous_month"
  | "previous_quarter"
  | "previous_year";

export type DashboardTheme = "light" | "dark" | "auto";

/**
 * Every field that names a column names a column of the saved query's result:
 * a select item's `as`, else its path.
 */
interface ChartCommon {
  version: 1;
  /** Decimal places shown, 0 to 6. */
  decimals?: number;
  legend?: "auto" | "none";
}

export interface StatChart extends ChartCommon {
  type: "stat";
  /** A number column. */
  value: string;
  /** Compare with the next row; the saved query then needs an `orderBy`. */
  compare?: "next_row";
  /** At most 20 characters. */
  unit?: string;
}

export interface LineChart extends ChartCommon {
  type: "line";
  /** A date, timestamp or number column. */
  x: string;
  /** 1 to 10 number columns. */
  y: string[];
  /**
   * Values of `y` drawn against a second axis on the right: each a `y`
   * column, once, leaving at least one on the left.
   */
  rightAxis?: string[];
  /** A text column. */
  series?: string;
}

export interface AreaChart extends ChartCommon {
  type: "area";
  /** A date, timestamp or number column. */
  x: string;
  /** 1 to 10 number columns. */
  y: string[];
  /**
   * Values of `y` drawn against a second axis on the right: each a `y`
   * column, once, leaving at least one on the left.
   */
  rightAxis?: string[];
  /** A text column. */
  series?: string;
  stacked?: boolean;
}

export interface BarChart extends ChartCommon {
  type: "bar";
  x: string;
  /** 1 to 10 number columns. */
  y: string[];
  /**
   * Values of `y` drawn against a second axis on the right: each a `y`
   * column, once, leaving at least one on the left.
   */
  rightAxis?: string[];
  /** A text column. */
  series?: string;
  stacked?: boolean;
  /** No `rightAxis` on a horizontal bar chart. */
  horizontal?: boolean;
}

export interface PieChart extends ChartCommon {
  type: "pie";
  /** A text column. */
  label: string;
  /** A number column. */
  value: string;
  donut?: boolean;
}

/**
 * A progress gauge read from the first row of the result, typically fed by
 * measures: `value` is the progress, `max` the end of the scale and `target`
 * a marker on it.
 */
export interface GaugeChart extends ChartCommon {
  type: "gauge";
  /** A number column. */
  value: string;
  /** A number column: the end of the scale. */
  max: string;
  /** A number column, drawn as a marker. */
  target?: string;
  /** The start of the scale: a number column or a number; 0 when left out. */
  min?: string | number;
  /** At most 20 characters. */
  unit?: string;
}

export interface TableChart extends ChartCommon {
  type: "table";
  /** 1 to 50 columns, in order; all of them when left out. */
  columns?: string[];
  /** 1 to 20 rules colouring rows and cells, in order. */
  formatRules?: FormatRule[];
}

/** A value a formatting rule compares with, of the column's type: a date is `YYYY-MM-DD`, a timestamp ISO 8601 with an offset or `Z`. */
export type FormatValue = string | number | boolean;

/**
 * Exactly one operator and its value, as in a query's `where`. `isNull` on
 * any column; `eq`, `ne`, `in`, `notIn` on numbers, dates, timestamps and
 * text; `gt`, `gte`, `lt`, `lte`, `between` (inclusive) on numbers, dates
 * and timestamps; `contains` and `startsWith` (case-insensitive) on text;
 * `eq` and `ne` on booleans. A null value meets only `{ isNull: true }`.
 */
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

/** The theme colours a rule paints with. */
export type FormatColor = "red" | "amber" | "green" | "blue" | "grey";

/**
 * When `column`'s value meets `condition`, colour the whole row (`target:
 * "row"`) or one cell (`"cell"`: `targetColumn`'s, else `column`'s). The
 * first matching rule wins, for a row and for each cell, and a cell's own
 * rule wins over its row's.
 */
export type FormatRule = {
  /** The result column tested; it need not be one of the table's `columns`. */
  column: string;
  condition: FormatCondition;
  color: FormatColor;
} & (
  | { target: "row" }
  | {
      target: "cell";
      /** One of the table's `columns` when it lists them. */
      targetColumn?: string;
    }
);

/** A panel's chart; narrow on `type`. */
export type ChartSettings =
  | StatChart
  | LineChart
  | AreaChart
  | BarChart
  | PieChart
  | GaugeChart
  | TableChart;

/**
 * What the viewer can do with a panel. `ok`: it can run. `not_accessible`:
 * not granted what the saved query reads (never told why). `*_deleted`: what
 * it was built on is gone. `not_available`: its saved query is no longer
 * available for dashboards, or its saved panel no longer shared. `needs_update`:
 * its chart no longer fits the saved query's result; its owner must change it.
 */
export type PanelState =
  | "ok"
  | "not_accessible"
  | "saved_query_deleted"
  | "saved_panel_deleted"
  | "not_available"
  | "needs_update";

export interface ChartProblem {
  /** The setting at fault: its key, with the index for a list (`y.1`). */
  setting: string;
  /** `missing_column`, `wrong_type`, `wrong_value` or `needs_order`; for a saved query or panel that cannot be used, its state. */
  problem: string;
}

/**
 * A panel as the viewer sees it. `chart`, `timeColumn`, `savedQueryId` and
 * `savedPanelId` are present only when `state` is `ok` (never null). A
 * section header (`kind: "section"`) is always `ok`, spans the grid, is at
 * most 3 rows tall, and has
 * its title and, when it has one, its subtitle.
 */
export interface Panel {
  id: string;
  /** The tab it is on; its place is on that tab's grid. */
  tabId: string;
  kind: "own" | "linked" | "section";
  /** Column on a grid of 12. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Its own title, else its saved panel's or saved query's name; null when none is left. */
  title: string | null;
  /** A section header's line under its title, when it has one. */
  subtitle?: string;
  state: PanelState;
  /** What the viewer is told when the state is not `ok`. */
  message?: string;
  chart?: ChartSettings;
  timeColumn?: string;
  savedQueryId?: string;
  savedPanelId?: string;
  /** For `needs_update`, and only for the panel's editor. */
  problems?: ChartProblem[];
}

/** A panel's place on the grid. `x` and `y` go together, and `x + w` is at most 12. */
export interface PanelPlace {
  /** 0 to 11. */
  x?: number;
  /** 0 to 1000. */
  y?: number;
  /** 1 to 12. */
  w?: number;
  /** 1 to 50. */
  h?: number;
}

/** The tab a new panel goes on: one of the dashboard's; its first when left out. */
export interface PanelTab {
  tabId?: string;
}

/** A new panel with its own saved query, chart and time column. */
export interface OwnPanelInput extends PanelPlace, PanelTab {
  kind: "own";
  savedQueryId: string;
  chart: ChartSettings;
  /** A date or timestamp column of the saved query's result; `"range"` for a metric query, whose range the dashboard's then replaces. */
  timeColumn?: string;
  /** 1 to 100 characters. */
  title?: string;
}

/** A new panel linked to a saved panel. */
export interface LinkedPanelInput extends PanelPlace, PanelTab {
  kind: "linked";
  savedPanelId: string;
  title?: string;
}

/**
 * A new section header: a title and an optional subtitle across the whole
 * grid, with nothing to run. `x`, when given, is 0, `w` 12 and `h` at most
 * 3; without a place it goes under everything, one row high.
 */
export interface SectionPanelInput extends PanelPlace, PanelTab {
  kind: "section";
  /** 1 to 100 characters. */
  title: string;
  /** 1 to 200 characters. */
  subtitle?: string;
}

export type PanelInput = OwnPanelInput | LinkedPanelInput | SectionPanelInput;

/** A panel kept by `update`'s list, with its place and optionally new own settings. */
export interface ExistingPanelInput extends PanelPlace {
  id: string;
  /** Moves it to this tab of the dashboard; it stays on its own when left out. */
  tabId?: string;
  /** Null removes the panel's own title (not a section header's). */
  title?: string | null;
  /** A section header's only; null removes it. */
  subtitle?: string | null;
  savedQueryId?: string;
  chart?: ChartSettings;
  /** Null removes the time column. */
  timeColumn?: string | null;
}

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
  /** When it was first shared with the viewer; present only when it was. */
  sharedAt?: string;
  /** Present only when the viewer may see the share list. */
  shareCount?: number;
  /** Where the admin UI shows it; present only when the admin UI is served. */
  url?: string;
}

/** A page of a dashboard, with its own grid of panels. */
export interface DashboardTab {
  id: string;
  /** 1 to 60 characters; unique on its dashboard, whatever the case. */
  name: string;
  /** Its place among the dashboard's tabs, from 0. */
  position: number;
}

/** A dashboard with its tabs (at least one, in order) and the panels of every tab. */
export interface Dashboard extends DashboardSummary {
  tabs: DashboardTab[];
  panels: Panel[];
}

export interface AddTabRequest {
  /** 1 to 60 characters, trimmed; unique on the dashboard, whatever the case. */
  name: string;
  /** Where among the tabs, from 0; at the end when left out (or past it). */
  position?: number;
}

/** At least one field. */
export interface UpdateTabRequest {
  name?: string;
  /** Its new place among the tabs, from 0; past the end is the end. */
  position?: number;
}

export interface ListDashboardsOptions extends ListOptions<
  "createdAt" | "updatedAt" | "name",
  {
    name?: TextFilter;
    /** `scope: "all"` only. */
    ownerId?: IdFilter;
    theme?: IdFilter;
    createdAt?: RangeFilter;
    updatedAt?: RangeFilter;
  }
> {
  /** `mine` (the default), `shared` with the caller, or `all` (`zeteo.dashboards.read`). */
  scope?: "mine" | "shared" | "all";
}

export interface CreateDashboardRequest {
  /** 1 to 100 characters, trimmed; unique per owner, whatever the case. */
  name: string;
  /** At most 2000 characters; the API's default is `""`. */
  description?: string;
  timeRange?: TimeRangeKey | null;
  /** At least the deploy's `DASHBOARD_MIN_REFRESH_SECONDS` (default 60), at most 86400. */
  refreshSeconds?: number | null;
  theme?: DashboardTheme;
  /** At most 50, all on the new dashboard's one tab (no `tabId`). */
  panels?: PanelInput[];
}

/** At least one field. */
export interface UpdateDashboardRequest {
  name?: string;
  description?: string;
  timeRange?: TimeRangeKey | null;
  refreshSeconds?: number | null;
  theme?: DashboardTheme;
  /**
   * The whole list, of every tab: a panel with an `id` is kept (and changed
   * as given), one without is added (to its `tabId`, else the first tab), and
   * one of the dashboard not listed is removed.
   */
  panels?: (ExistingPanelInput | PanelInput)[];
}

/** At least one field; the settings are for an own panel only. */
export interface UpdatePanelRequest extends PanelPlace {
  /** Moves it to this tab: to the first free cell there unless `x` and `y` are given. */
  tabId?: string;
  /** Null removes the panel's own title (not a section header's). */
  title?: string | null;
  /** A section header's only; null removes it. */
  subtitle?: string | null;
  savedQueryId?: string;
  chart?: ChartSettings;
  /** Null removes the time column. */
  timeColumn?: string | null;
}

export interface CopyDashboardRequest {
  name: string;
}

export interface TransferOwnerRequest {
  userId: string;
  /** The previous owner keeps a direct share; the API's default is true. */
  keepAccess?: boolean;
}

export type DashboardShare = SavedQueryShare;
export type DashboardShares = SavedQueryShares;
export type { SharePrincipal };

export interface RunDashboardOptions {
  /** Run this tab's panels; with neither it nor `panels`, the first tab's run. */
  tabId?: string;
  /** Run only these panels (1 to 100 ids, each once, of any tab or of `tabId`); an id not on the dashboard is ignored. */
  panels?: string[];
  /** The range for this run; null for none; left out for the dashboard's own. */
  timeRange?: TimeRangeKey | null;
  signal?: AbortSignal;
}

/**
 * One panel's line of a dashboard's run, in the order panels are ready. Never
 * its chart or its query. `result` only for an `ok` panel that ran; `error`
 * for an `ok` panel whose run failed.
 */
export interface PanelLine {
  panelId: string;
  state: PanelState;
  message?: string;
  result?: {
    columns: { name: string; type: ColumnType }[];
    /** In the wire forms of `query.run`. */
    rows: unknown[][];
    truncated: boolean;
    truncatedBy?: "rows" | "bytes";
    /** When rows were left out for the row cap: what the viewer is told. */
    notice?: string;
  };
  /** With `result`: a row rule of the viewer's limited the rows it read. */
  rowsLimited?: boolean;
  /** When the result came from the cache: when it was read from the source. */
  cachedAt?: string;
  error?: { error: string; error_description: string };
}
