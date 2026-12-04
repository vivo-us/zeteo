// @module-tag int
// @module-tag platform
import { removeDashboardsOf } from "../../../../../../support/panelDecisions.js";
import { BASE_URL, fetchWithHeaders } from "../../../../../../support/http.js";
import { removeSources } from "../../../../../../support/sources.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditRows } from "../../../../../../support/sources.js";
import { ENGINES } from "../../../../../../support/engines.js";
import {
  savedQueryOf,
  userWithOrders,
} from "../../../../../../support/savedQueries.js";
import {
  addPanel,
  addTab,
  chartedQuery,
  dashboardOf,
  dashboardsCall,
  ownPanel,
  shareDashboardDirectly,
  tabsOf,
} from "../../../../../../support/dashboards.js";
import {
  removeRunsOf,
  seedQuerySource,
  type SeededSource,
} from "../../../../../../support/queries.js";

const UNKNOWN = "11111111-1111-4111-8111-111111111111";

describe("/v1/dashboards/:dashboardId/tabs/:tabId", () => {
  let source: SeededSource;
  const users: string[] = [];
  const user = async () => {
    const u = await userWithOrders(source, "all");
    users.push(u.id);
    return u;
  };
  /** A dashboard with tabs Overview, B and C, as `{ owner, id, tabs }`. */
  const withTabs = async () => {
    const owner = await user();
    const id = await dashboardOf(owner.token);
    await addTab(owner.token, id, { name: "B" });
    await addTab(owner.token, id, { name: "C" });
    return { owner, id, tabs: (await tabsOf(owner.token, id)).tabs };
  };
  const path = (id: string, tabId: string) => `/${id}/tabs/${tabId}`;

  beforeAll(async () => {
    source = await seedQuerySource(ENGINES[0]!, {}, "dashtab");
  });
  afterAll(async () => {
    await removeDashboardsOf(users);
    await removeRunsOf(users);
    await removeSources([source.id]);
  });

  describe("PATCH", () => {
    it("renames a tab, and refuses another tab's name whatever the case", async () => {
      const { owner, id, tabs } = await withTabs();
      const res = await dashboardsCall(
        "PATCH",
        path(id, tabs[1]!.id),
        owner.token,
        { name: "Costs" }
      );
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ id: tabs[1]!.id, name: "Costs", position: 1 });
      const same = await dashboardsCall(
        "PATCH",
        path(id, tabs[1]!.id),
        owner.token,
        { name: "COSTS" }
      );
      expect(same.status).toBe(200);
      const taken = await dashboardsCall(
        "PATCH",
        path(id, tabs[2]!.id),
        owner.token,
        { name: "costs" }
      );
      expect(taken.status).toBe(409);
      expect(taken.body.error).toBe("tab_name_taken");
    });

    it("moves a tab, the others keeping their order, past the end to the end", async () => {
      const { owner, id, tabs } = await withTabs();
      const res = await dashboardsCall(
        "PATCH",
        path(id, tabs[2]!.id),
        owner.token,
        { position: 0 }
      );
      expect(res.body.position).toBe(0);
      expect((await tabsOf(owner.token, id)).tabs.map((t) => t.name)).toEqual([
        "C",
        "Overview",
        "B",
      ]);
      await dashboardsCall("PATCH", path(id, tabs[2]!.id), owner.token, {
        position: 50,
      });
      expect((await tabsOf(owner.token, id)).tabs.map((t) => t.name)).toEqual([
        "Overview",
        "B",
        "C",
      ]);
    });

    it("refuses a body with nothing to change, and a tab not on the dashboard", async () => {
      const { owner, id } = await withTabs();
      const empty = await dashboardsCall(
        "PATCH",
        path(id, UNKNOWN),
        owner.token,
        {}
      );
      expect(empty.status).toBe(400);
      const missing = await dashboardsCall(
        "PATCH",
        path(id, UNKNOWN),
        owner.token,
        { name: "X" }
      );
      expect(missing.status).toBe(404);
      const other = await withTabs();
      const foreign = await dashboardsCall(
        "PATCH",
        path(id, other.tabs[1]!.id),
        owner.token,
        { name: "X" }
      );
      expect(foreign.status).toBe(404);
    });

    it("answers 412 for an If-Match the dashboard no longer has", async () => {
      const { owner, id, tabs } = await withTabs();
      const url = (p: string) => `${BASE_URL}/v1/dashboards${p}`;
      const read = await fetchWithHeaders("GET", url(`/${id}`), owner.token);
      const etag = read.headers.get("etag")!;
      await dashboardsCall("PATCH", path(id, tabs[1]!.id), owner.token, {
        name: "Moved on",
      });
      const late = await fetchWithHeaders(
        "PATCH",
        url(path(id, tabs[2]!.id)),
        owner.token,
        { name: "Late" },
        { "If-Match": etag }
      );
      expect(late.status).toBe(412);
      const fresh = await fetchWithHeaders("GET", url(`/${id}`), owner.token);
      const ok = await fetchWithHeaders(
        "DELETE",
        url(path(id, tabs[2]!.id)),
        owner.token,
        undefined,
        { "If-Match": fresh.headers.get("etag")! }
      );
      expect(ok.status).toBe(204);
    });

    it("is the owner's alone", async () => {
      const { owner, id, tabs } = await withTabs();
      const recipient = await user();
      await shareDashboardDirectly(
        id,
        { type: "user", id: recipient.id },
        owner.id
      );
      const res = await dashboardsCall(
        "PATCH",
        path(id, tabs[1]!.id),
        recipient.token,
        { name: "Mine" }
      );
      expect(res.status).toBe(404);
    });
  });

  describe("DELETE", () => {
    it("removes a tab with its panels, leaving the other tabs' panels and order", async () => {
      const { owner, id, tabs } = await withTabs();
      const sq = await savedQueryOf(owner.token, source, {
        query: chartedQuery(source),
      });
      const kept = await addPanel(owner.token, id, ownPanel(sq));
      const gone = await addPanel(
        owner.token,
        id,
        ownPanel(sq, { tabId: tabs[1]!.id })
      );
      expect(gone.body.tabId).toBe(tabs[1]!.id);
      const res = await dashboardsCall(
        "DELETE",
        path(id, tabs[1]!.id),
        owner.token
      );
      expect(res.status).toBe(204);
      const after = await tabsOf(owner.token, id);
      expect(after.tabs.map((t) => [t.name, t.position])).toEqual([
        ["Overview", 0],
        ["C", 1],
      ]);
      expect(after.panels.map((p) => p.id)).toEqual([kept.body.id]);
      const rows = await auditRows(id);
      expect(rows.at(-1)!.payload.metadata).toMatchObject({
        changed: ["tabs"],
        tabRemoved: tabs[1]!.id,
        tabName: "B",
        panelsRemoved: 1,
      });
    });

    it("keeps the last tab", async () => {
      const owner = await user();
      const id = await dashboardOf(owner.token);
      const { tabs } = await tabsOf(owner.token, id);
      const res = await dashboardsCall(
        "DELETE",
        path(id, tabs[0]!.id),
        owner.token
      );
      expect(res.status).toBe(409);
      expect(res.body.error).toBe("last_tab");
      expect((await tabsOf(owner.token, id)).tabs).toHaveLength(1);
    });

    it("answers 404 for a tab not on the dashboard", async () => {
      const { owner, id } = await withTabs();
      const res = await dashboardsCall(
        "DELETE",
        path(id, UNKNOWN),
        owner.token
      );
      expect(res.status).toBe(404);
    });
  });
});
