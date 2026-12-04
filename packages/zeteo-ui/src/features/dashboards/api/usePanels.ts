import type { ChartSettings, Panel, SavedPanel } from "./types";
import { useApiMutation } from "./mutation";

/** A new panel: own (a saved query and its chart), linked (a saved panel) or a section header; placed by the server. */
export type NewPanel = (
  | {
      kind: "own";
      savedQueryId: string;
      chart: ChartSettings;
      timeColumn?: string;
      title?: string;
    }
  | { kind: "linked"; savedPanelId: string; title?: string }
  | { kind: "section"; title: string; subtitle?: string }
) & {
  /** The tab it goes on; the dashboard's first when left out. */
  tabId?: string;
};

export interface PanelChanges {
  /** Moves it to this tab, to the first free cell there. */
  tabId?: string;
  title?: string | null;
  /** A section header's only; null removes it. */
  subtitle?: string | null;
  savedQueryId?: string;
  chart?: ChartSettings;
  timeColumn?: string | null;
}

const keys = (dashboardId: string) => [
  ["dashboards", dashboardId],
  ["saved-panels"],
];

/** The panel mutations of one dashboard; each refreshes the dashboard. */
export const usePanels = (dashboardId: string) => {
  const base = `/v1/dashboards/${dashboardId}/panels`;
  return {
    add: useApiMutation<Panel, NewPanel>(
      (api, body) => api.post(base, body),
      keys(dashboardId)
    ),
    update: useApiMutation<Panel, { panelId: string; changes: PanelChanges }>(
      (api, { panelId, changes }) => api.patch(`${base}/${panelId}`, changes),
      keys(dashboardId)
    ),
    remove: useApiMutation<void, string>(
      (api, panelId) => api.delete(`${base}/${panelId}`),
      keys(dashboardId)
    ),
    detach: useApiMutation<Panel, string>(
      (api, panelId) => api.post(`${base}/${panelId}/detach`),
      keys(dashboardId)
    ),
    saveAs: useApiMutation<
      SavedPanel,
      { panelId: string; name: string; description?: string }
    >(
      (api, { panelId, ...body }) => api.post(`${base}/${panelId}/save`, body),
      keys(dashboardId)
    ),
  };
};
