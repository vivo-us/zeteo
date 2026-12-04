// @module-tag int
// @module-tag platform
import { DATA_READ, MCP_READ } from "../../definitions/tereoDeclaration.js";
import { dashboardsCall, BAR, TABLE } from "../support/dashboards.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { removeDashboardsOf } from "../support/panelDecisions.js";
import { uniqueName } from "../support/savedQueries.js";
import { removeSources } from "../support/sources.js";
import { ENGINES } from "../support/engines.js";
import {
  grantTo,
  removeRunsOf,
  runsOf,
  seedQuerySource,
  type SeededSource,
} from "../support/queries.js";
import {
  callTool,
  connectMcp,
  mcpCaller,
  type McpSession,
  mcpToken,
} from "../support/mcp.js";

const postgres = ENGINES.find((e) => e.type === "postgres")!;

describe("MCP dashboard tools", () => {
  let source: SeededSource;
  let session: McpSession;
  let userId: string;
  let userToken: string;

  const savedQuery = async (select: string[]) => {
    const made = await callTool(session.client, "create_saved_query", {
      name: uniqueName("mcpdash"),
      query: { source: source.slug, from: "orders", select },
    });
    expect(made.isError, made.text).toBe(false);
    return made.json.id as string;
  };

  beforeAll(async () => {
    const caller = await mcpCaller([MCP_READ, DATA_READ]);
    userId = caller.userId;
    userToken = caller.token;
    source = await seedQuerySource(postgres, {}, "mcpdash");
    await grantTo({ type: "user", id: userId }, source.tables.orders!, "all");
    session = await connectMcp(caller.token);
  });
  afterAll(async () => {
    await session?.close();
    await removeDashboardsOf([userId]);
    await removeRunsOf([userId]);
    await removeSources([source.id]);
  });

  it("builds a two-panel dashboard purely through tools, and the API reads it back", async () => {
    const barQuery = await savedQuery(["id", "status", "total"]);
    const tableQuery = await savedQuery(["id", "status"]);

    const preview = await callTool(session.client, "preview_panel", {
      savedQueryId: barQuery,
      chart: BAR,
    });
    expect(preview.isError, preview.text).toBe(false);
    expect(preview.json.problems).toEqual([]);
    expect(preview.json.columns.map((c: { name: string }) => c.name)).toEqual([
      "id",
      "status",
      "total",
    ]);
    expect(preview.json.rows.length).toBeLessThanOrEqual(20);
    expect(preview.json.rowCount).toBeGreaterThan(0);
    expect(preview.json.truncated).toBe(false);

    const created = await callTool(session.client, "create_dashboard", {
      name: uniqueName("mcpdash"),
      description: "built by a model",
      timeRange: "last_30_days",
    });
    expect(created.isError, created.text).toBe(false);
    expect(created.json.owner).not.toHaveProperty("id");
    const id = created.json.id as string;

    const first = await callTool(session.client, "add_panel", {
      dashboardId: id,
      savedQueryId: barQuery,
      chart: BAR,
      title: "Totals",
    });
    expect(first.isError, first.text).toBe(false);
    expect(first.json).toMatchObject({
      kind: "own",
      state: "ok",
      title: "Totals",
    });
    const second = await callTool(session.client, "add_panel", {
      dashboardId: id,
      savedQueryId: tableQuery,
      chart: TABLE,
    });
    expect(second.isError, second.text).toBe(false);
    // Default sizes, first free place: the 6x4 bar, then the 12x4 table below it.
    expect(first.json).toMatchObject({ x: 0, y: 0, w: 6, h: 4 });
    expect(second.json).toMatchObject({ x: 0, w: 12, h: 4 });
    expect(second.json.y).toBeGreaterThanOrEqual(4);

    const got = await callTool(session.client, "get_dashboard", { id });
    expect(got.json.panels).toHaveLength(2);
    expect(got.json.owner).not.toHaveProperty("id");

    const api = await dashboardsCall("GET", `/${id}`, userToken);
    expect(api.status).toBe(200);
    expect(api.body.name).toBe(created.json.name);
    expect(api.body.timeRange).toBe("last_30_days");
    expect(api.body.panels.map((p: { id: string }) => p.id).sort()).toEqual(
      [first.json.id, second.json.id].sort()
    );
    for (const p of api.body.panels) expect(p.state).toBe("ok");
    expect(
      api.body.panels.find((p: { id: string }) => p.id === first.json.id).chart
    ).toEqual(BAR);

    const listed = await callTool(session.client, "list_dashboards");
    expect(listed.json.truncated).toBe(false);
    expect(listed.json.dashboards.map((d: { id: string }) => d.id)).toContain(
      id
    );
    for (const d of listed.json.dashboards) {
      expect(d.owner).not.toHaveProperty("id");
    }
  });

  it("updates settings and a panel, removes a panel, and deletes the dashboard", async () => {
    const query = await savedQuery(["id", "status", "total"]);
    const made = await callTool(session.client, "create_dashboard", {
      name: uniqueName("mcpdash"),
    });
    const id = made.json.id as string;
    const panel = await callTool(session.client, "add_panel", {
      dashboardId: id,
      savedQueryId: query,
      chart: BAR,
      x: 0,
      y: 0,
    });

    const renamed = uniqueName("renamed");
    const updated = await callTool(session.client, "update_dashboard", {
      id,
      name: renamed,
      theme: "dark",
    });
    expect(updated.json).toMatchObject({ name: renamed, theme: "dark" });
    expect(updated.json.panels).toHaveLength(1);

    const moved = await callTool(session.client, "update_panel", {
      dashboardId: id,
      panelId: panel.json.id,
      title: "Moved",
      w: 12,
    });
    expect(moved.isError, moved.text).toBe(false);
    expect(moved.json).toMatchObject({ title: "Moved", w: 12, x: 0 });

    const bad = await callTool(session.client, "update_panel", {
      dashboardId: id,
      panelId: panel.json.id,
      chart: { ...BAR, x: "no_such_column" },
    });
    expect(bad.isError).toBe(true);
    expect(bad.json.error).toBe("invalid_panel");
    expect(bad.json.problems).toEqual([
      { setting: "x", problem: "missing_column" },
    ]);

    const removed = await callTool(session.client, "remove_panel", {
      dashboardId: id,
      panelId: panel.json.id,
    });
    expect(removed.json).toEqual({ removed: true });
    expect(
      (await callTool(session.client, "get_dashboard", { id })).json.panels
    ).toEqual([]);

    const deleted = await callTool(session.client, "delete_dashboard", { id });
    expect(deleted.json).toEqual({ deleted: true });
    const gone = await callTool(session.client, "get_dashboard", { id });
    expect(gone.isError).toBe(true);
    expect(gone.json.error).toBe("not_found");
  });

  it("preview_panel reports a missing_column problem, filters by time and records every call", async () => {
    const query = await savedQuery(["id", "status", "total"]);
    const before = await callTool(session.client, "preview_panel", {
      savedQueryId: query,
      chart: { ...BAR, y: ["total", "revenue"] },
    });
    expect(before.isError, before.text).toBe(false);
    expect(before.json.problems).toEqual([
      { setting: "y.1", problem: "missing_column" },
    ]);

    // A time column the saved query does not select still filters (it is a column of the table).
    const filtered = await callTool(session.client, "preview_panel", {
      savedQueryId: query,
      chart: BAR,
      timeColumn: "created_at",
      timeRange: "last_hour",
    });
    expect(filtered.isError, filtered.text).toBe(false);

    const runs = await runsOf([userId]);
    const previews = runs.filter((r) => r.savedQueryId === query);
    expect(previews.length).toBeGreaterThanOrEqual(2);
    for (const run of previews) expect(run.entryPoint).toBe("mcp");
  });

  it("adds a section header, changes its subtitle and reads it back", async () => {
    const made = await callTool(session.client, "create_dashboard", {
      name: uniqueName("mcpdash"),
    });
    const dashboardId = made.json.id as string;
    const added = await callTool(session.client, "add_section", {
      dashboardId,
      title: "Revenue",
      subtitle: "Last 30 days",
      y: 0,
    });
    expect(added.isError, added.text).toBe(false);
    expect(added.json).toMatchObject({
      kind: "section",
      x: 0,
      y: 0,
      w: 12,
      h: 1,
      title: "Revenue",
      subtitle: "Last 30 days",
      state: "ok",
    });
    const changed = await callTool(session.client, "update_panel", {
      dashboardId,
      panelId: added.json.id,
      subtitle: null,
    });
    expect(changed.isError, changed.text).toBe(false);
    expect(changed.json).not.toHaveProperty("subtitle");
    const tall = await callTool(session.client, "add_section", {
      dashboardId,
      title: "Too tall",
      h: 4,
    });
    expect(tall.isError).toBe(true);
    expect(tall.json.error).toBe("invalid_panel");
    expect(tall.json.problems).toEqual([
      { setting: "h", problem: "section_too_tall" },
    ]);
    const heightened = await callTool(session.client, "update_panel", {
      dashboardId,
      panelId: added.json.id,
      h: 4,
    });
    expect(heightened.isError).toBe(true);
    expect(heightened.json.problems).toEqual([
      { setting: "h", problem: "section_too_tall" },
    ]);
    const charted = await callTool(session.client, "update_panel", {
      dashboardId,
      panelId: added.json.id,
      chart: TABLE,
    });
    expect(charted.isError).toBe(true);
    expect(charted.json.error).toBe("invalid_panel");
    const read = await callTool(session.client, "get_dashboard", {
      id: dashboardId,
    });
    expect(read.json.panels).toEqual([
      expect.objectContaining({ kind: "section", title: "Revenue" }),
    ]);
  });

  it("deletes only the caller's own dashboards", async () => {
    const other = await connectMcp(await mcpToken([MCP_READ, DATA_READ]));
    try {
      const made = await callTool(session.client, "create_dashboard", {
        name: uniqueName("mcpdash"),
      });
      const call = await callTool(other.client, "delete_dashboard", {
        id: made.json.id,
      });
      expect(call.isError).toBe(true);
      expect(call.json.error).toBe("not_found");
    } finally {
      await other.close();
    }
  });
  it("adds, renames, moves and removes tabs, and puts panels on a tab by id", async () => {
    const query = await savedQuery(["id", "status", "total"]);
    const created = await callTool(session.client, "create_dashboard", {
      name: uniqueName("mcptabs"),
    });
    const id = created.json.id as string;
    const got = await callTool(session.client, "get_dashboard", { id });
    expect(got.json.tabs).toEqual([
      { id: expect.any(String), name: "Overview", position: 0 },
    ]);
    const added = await callTool(session.client, "add_tab", {
      dashboardId: id,
      name: "Costs",
    });
    expect(added.isError, added.text).toBe(false);
    expect(added.json).toMatchObject({ name: "Costs", position: 1 });
    const tabId = added.json.id as string;

    const panel = await callTool(session.client, "add_panel", {
      dashboardId: id,
      tabId,
      savedQueryId: query,
      chart: BAR,
    });
    expect(panel.isError, panel.text).toBe(false);
    expect(panel.json).toMatchObject({ tabId, tabName: "Costs", x: 0, y: 0 });
    const section = await callTool(session.client, "add_section", {
      dashboardId: id,
      title: "Top",
    });
    expect(section.json).toMatchObject({ tabName: "Overview" });

    const moved = await callTool(session.client, "update_panel", {
      dashboardId: id,
      panelId: section.json.id,
      tabId,
    });
    expect(moved.isError, moved.text).toBe(false);
    expect(moved.json).toMatchObject({ tabId, tabName: "Costs" });

    const renamed = await callTool(session.client, "update_tab", {
      dashboardId: id,
      tabId,
      name: "Spend",
      position: 0,
    });
    expect(renamed.json).toEqual({ id: tabId, name: "Spend", position: 0 });

    const removed = await callTool(session.client, "remove_tab", {
      dashboardId: id,
      tabId,
    });
    expect(removed.json).toEqual({ removed: true });
    const after = await dashboardsCall("GET", `/${id}`, userToken);
    expect(after.body.tabs.map((t: { name: string }) => t.name)).toEqual([
      "Overview",
    ]);
    expect(after.body.panels).toEqual([]);
    const last = await callTool(session.client, "remove_tab", {
      dashboardId: id,
      tabId: after.body.tabs[0].id,
    });
    expect(last.isError).toBe(true);
    expect(last.json.error).toBe("last_tab");
  });
});
