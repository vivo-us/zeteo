---
"@zeteo-io/sdk": minor
---

Dashboards have tabs: `Dashboard.tabs` (`DashboardTab`: `id`, `name`, `position`) and `Panel.tabId`; `dashboards.addTab`, `dashboards.updateTab` and `dashboards.removeTab`; `tabId` on `PanelInput`, `ExistingPanelInput`, `UpdatePanelRequest` and `RunDashboardOptions` (a run without it or `panels` runs the first tab's panels).
