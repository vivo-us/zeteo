import { describe, expect, it } from "vitest";
import {
  makeDashboard,
  makePanel,
} from "@/features/dashboards/testing/fixtures";
import {
  dashboardHref,
  displayHref,
  panelsOn,
  shownTab,
} from "./dashboardTabs";

const tabs = [
  { id: "t1", name: "Overview", position: 0 },
  { id: "t2", name: "Costs", position: 1 },
];

describe("shownTab", () => {
  it("is the tab the address names, else the first", () => {
    const dashboard = makeDashboard({ tabs });
    expect(shownTab(dashboard, "t2")?.name).toBe("Costs");
    expect(shownTab(dashboard, null)?.name).toBe("Overview");
    expect(shownTab(dashboard, "gone")?.name).toBe("Overview");
  });
});

describe("panelsOn", () => {
  it("keeps the panels of the tab", () => {
    const a = makePanel({ id: "a", tabId: "t1" });
    const b = makePanel({ id: "b", tabId: "t2" });
    expect(panelsOn([a, b], "t2")).toEqual([b]);
  });
});

describe("dashboardHref and displayHref", () => {
  it("name the tab in the address when given", () => {
    expect(dashboardHref("d")).toBe("/dashboards/d");
    expect(dashboardHref("d", "t2")).toBe("/dashboards/d?tab=t2");
    expect(displayHref("d", "t2")).toBe("/dashboards/d/display?tab=t2");
  });
});
