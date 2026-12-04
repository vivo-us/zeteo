import type {
  Dashboard,
  DashboardTab,
  Panel,
} from "@/features/dashboards/api/types";

/** The search parameter naming the tab a dashboard's page or display shows. */
export const TAB_PARAM = "tab";

/** The tab to show: the one the address names, else the first. */
export const shownTab = (
  dashboard: Pick<Dashboard, "tabs">,
  requested: string | null
): DashboardTab | undefined =>
  dashboard.tabs.find((t) => t.id === requested) ?? dashboard.tabs[0];

/** The panels on `tabId`; every panel when there is no tab (a dashboard read before tabs). */
export const panelsOn = (panels: Panel[], tabId: string | undefined) =>
  tabId === undefined ? panels : panels.filter((p) => p.tabId === tabId);

const withTab = (path: string, tabId: string | undefined) =>
  tabId === undefined
    ? path
    : `${path}?${TAB_PARAM}=${encodeURIComponent(tabId)}`;

/** A dashboard's page, open at `tabId` when given. */
export const dashboardHref = (dashboardId: string, tabId?: string) =>
  withTab(`/dashboards/${dashboardId}`, tabId);

/** A dashboard's display, showing `tabId` when given. */
export const displayHref = (dashboardId: string, tabId?: string) =>
  withTab(`/dashboards/${dashboardId}/display`, tabId);
