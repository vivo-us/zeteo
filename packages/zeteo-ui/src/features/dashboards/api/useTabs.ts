import type { DashboardTab } from "./types";
import { useApiMutation } from "./mutation";

/** The tab mutations of one dashboard; each refreshes the dashboard. */
export const useTabs = (dashboardId: string) => {
  const base = `/v1/dashboards/${dashboardId}/tabs`;
  const keys = [["dashboards", dashboardId]];
  return {
    add: useApiMutation<DashboardTab, { name: string; position?: number }>(
      (api, body) => api.post(base, body),
      keys
    ),
    update: useApiMutation<
      DashboardTab,
      { tabId: string; name?: string; position?: number }
    >((api, { tabId, ...body }) => api.patch(`${base}/${tabId}`, body), keys),
    remove: useApiMutation<void, string>(
      (api, tabId) => api.delete(`${base}/${tabId}`),
      keys
    ),
  };
};
