import type { ChartProblem, ChartSettings } from "../dashboards/chart.js";
import type { PanelDecision, PanelState } from "../dashboards/decide.js";
import type {
  DashboardPanel,
  PanelKind,
} from "../../prisma/generated/client/index.js";

/** What a `not_available` panel with nothing of its own to call it by is titled: a saved query of someone else is not named. */
export const UNTITLED = "Untitled panel";

export interface PanelView {
  id: string;
  /** The tab it is on. */
  tabId: string;
  kind: PanelKind;
  x: number;
  y: number;
  w: number;
  h: number;
  /** The panel's own title, else its saved panel's or saved query's name (not a third party's, for a `not_available` panel); null when none is left. */
  title: string | null;
  /** A section header's line under its title, when it has one. */
  subtitle?: string;
  state: PanelState;
  message?: string;
  chart?: ChartSettings;
  timeColumn?: string;
  savedQueryId?: string;
  savedPanelId?: string;
  problems?: ChartProblem[];
}

/** A section header as every viewer sees it: its place, title and subtitle; always `ok`, as it runs nothing. */
const sectionView = (panel: DashboardPanel): PanelView => ({
  id: panel.id,
  tabId: panel.tabId,
  kind: panel.kind,
  x: panel.x,
  y: panel.y,
  w: panel.w,
  h: panel.h,
  title: panel.title,
  ...(panel.subtitle !== null && { subtitle: panel.subtitle }),
  state: "ok",
});

const queryPanelView = (
  panel: DashboardPanel,
  decision: PanelDecision
): PanelView => ({
  id: panel.id,
  tabId: panel.tabId,
  kind: panel.kind,
  x: panel.x,
  y: panel.y,
  w: panel.w,
  h: panel.h,
  title:
    panel.title ??
    decision.savedPanel?.name ??
    decision.savedQuery?.name ??
    (decision.state === "not_available" ? UNTITLED : null),
  state: decision.state,
  ...(decision.message !== undefined && { message: decision.message }),
  ...(decision.state === "ok" && {
    ...(decision.chart && { chart: decision.chart }),
    ...(decision.timeColumn !== undefined && {
      timeColumn: decision.timeColumn,
    }),
    ...(decision.savedQuery && { savedQueryId: decision.savedQuery.id }),
    ...(decision.savedPanel && { savedPanelId: decision.savedPanel.id }),
  }),
  ...(decision.problems && { problems: decision.problems }),
});

/**
 * A panel as a viewer sees it. What it shows and what it is built on (chart,
 * time column, saved query and saved panel ids) only when `ok`; the keys are
 * left out otherwise, never null. `problems` only when the decision carries
 * them, which is for the panel's editor alone. A section header has no
 * decision: it carries its subtitle and is always `ok`.
 */
export const panelView = (
  panel: DashboardPanel,
  decision: PanelDecision | undefined
): PanelView =>
  panel.kind === "section" || decision === undefined
    ? sectionView(panel)
    : queryPanelView(panel, decision);
