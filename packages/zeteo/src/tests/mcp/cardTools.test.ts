// @module-tag int
// @module-tag platform
import { DATA_READ, MCP_READ } from "../../definitions/tereoDeclaration.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { removeDashboardsOf } from "../support/panelDecisions.js";
import { uniqueName } from "../support/savedQueries.js";
import { BAR, TABLE } from "../support/dashboards.js";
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
} from "../support/mcp.js";

const postgres = ENGINES.find((e) => e.type === "postgres")!;

describe("MCP card tools", () => {
  let source: SeededSource;
  let session: McpSession;
  let userId: string;

  const savedQuery = async (query: Record<string, unknown>) => {
    const made = await callTool(session.client, "create_saved_query", {
      name: uniqueName("mcpcard"),
      query: { source: source.slug, ...query },
    });
    expect(made.isError, made.text).toBe(false);
    return made.json.id as string;
  };

  const dashboardOf = async (
    panels: Array<{ savedQueryId: string; chart: unknown; title?: string }>
  ) => {
    const made = await callTool(session.client, "create_dashboard", {
      name: uniqueName("mcpcard"),
      timeRange: "last_30_days",
    });
    expect(made.isError, made.text).toBe(false);
    const ids: string[] = [];
    for (const panel of panels) {
      const added = await callTool(session.client, "add_panel", {
        dashboardId: made.json.id,
        ...panel,
      });
      expect(added.isError, added.text).toBe(false);
      ids.push(added.json.id as string);
    }
    return { id: made.json.id as string, panelIds: ids };
  };

  beforeAll(async () => {
    const caller = await mcpCaller([MCP_READ, DATA_READ]);
    userId = caller.userId;
    source = await seedQuerySource(
      postgres,
      { schemas: [...postgres.schemas, "probe"] },
      "mcpcard"
    );
    const me = { type: "user" as const, id: userId };
    await grantTo(me, source.tables.orders!, "all");
    await grantTo(me, source.tables.wide_rows!, "all");
    session = await connectMcp(caller.token);
  });
  afterAll(async () => {
    await session?.close();
    await removeDashboardsOf([userId]);
    await removeRunsOf([userId]);
    await removeSources([source.id]);
  });

  it("describes both tools as the card's, never for answering questions", async () => {
    const { tools } = await session.client.listTools();
    for (const name of ["card_panel_rows", "card_dashboard"]) {
      const tool = tools.find((t) => t.name === name);
      expect(tool?.description, name).toMatch(
        /^Used by zeteo's preview card; not for answering questions\./
      );
      expect(tool?.annotations?.readOnlyHint, name).toBe(true);
    }
  });

  it("card_panel_rows returns every row of a 50-row query, not the preview's 20", async () => {
    const query = await savedQuery({
      from: "wide_rows",
      select: ["id"],
      orderBy: [{ id: "asc" }],
      limit: 50,
    });
    const call = await callTool(session.client, "card_panel_rows", {
      savedQueryId: query,
      chart: TABLE,
    });
    expect(call.isError, call.text).toBe(false);
    expect(call.json).toMatchObject({
      title: null,
      chart: TABLE,
      problems: [],
    });
    expect(call.json.columns.map((c: { name: string }) => c.name)).toEqual([
      "id",
    ]);
    expect(call.json.rows).toHaveLength(50);
  });

  it("card_panel_rows gives the same problems as preview_panel", async () => {
    const query = await savedQuery({
      from: "orders",
      select: ["id", "status", "total"],
    });
    const chart = { ...BAR, y: ["total", "revenue"] };
    const [card, preview] = await Promise.all([
      callTool(session.client, "card_panel_rows", {
        savedQueryId: query,
        chart,
        timeColumn: "created_at",
        timeRange: "last_30_days",
      }),
      callTool(session.client, "preview_panel", {
        savedQueryId: query,
        chart,
        timeColumn: "created_at",
        timeRange: "last_30_days",
      }),
    ]);
    expect(card.isError, card.text).toBe(false);
    expect(card.json.problems).toEqual(preview.json.problems);
    expect(card.json.problems).toEqual([
      { setting: "y.1", problem: "missing_column" },
    ]);
    expect(card.json.columns).toEqual(preview.json.columns);
  });

  it("card_panel_rows by savedPanelId returns its chart and title", async () => {
    const query = await savedQuery({
      from: "orders",
      select: ["id", "status", "total"],
    });
    const name = uniqueName("cardsp");
    const made = await callTool(session.client, "create_saved_panel", {
      name,
      savedQueryId: query,
      chart: BAR,
    });
    expect(made.isError, made.text).toBe(false);
    const call = await callTool(session.client, "card_panel_rows", {
      savedPanelId: made.json.id,
    });
    expect(call.isError, call.text).toBe(false);
    expect(call.json).toMatchObject({
      title: name,
      chart: BAR,
      truncated: false,
      problems: [],
    });
    expect(call.json.rows).toHaveLength(12);
  });

  it("card_panel_rows with a query that is not saved returns its rows, chart and problems, as preview_panel does", async () => {
    const query = {
      source: source.slug,
      from: "orders",
      select: ["id", "status", "total"],
    };
    const chart = { ...BAR, y: ["total", "revenue"] };
    const [card, preview] = await Promise.all([
      callTool(session.client, "card_panel_rows", { query, chart }),
      callTool(session.client, "preview_panel", { query, chart }),
    ]);
    expect(card.isError, card.text).toBe(false);
    expect(card.json).toMatchObject({ title: null, chart, truncated: false });
    expect(card.json.rows).toHaveLength(12);
    expect(card.json.columns).toEqual(preview.json.columns);
    expect(card.json.problems).toEqual(preview.json.problems);
    expect(card.json.problems).toEqual([
      { setting: "y.1", problem: "missing_column" },
    ]);

    const filtered = await callTool(session.client, "card_panel_rows", {
      query,
      chart: BAR,
      timeColumn: "created_at",
      timeRange: "last_30_days",
    });
    expect(filtered.isError, filtered.text).toBe(false);
    expect(filtered.json.rows).toEqual([]);

    const runs = await runsOf([userId]);
    const last = runs[runs.length - 1]!;
    expect(last.entryPoint).toBe("mcp");
    expect(last.savedQueryId).toBeNull();
  });

  it("card_panel_rows refuses neither or both forms with invalid_request", async () => {
    const query = { source: "x", from: "orders", select: ["id"] };
    for (const args of [
      {},
      { savedQueryId: "x" },
      { savedPanelId: "x", savedQueryId: "y", chart: TABLE },
      { query },
      { query, savedQueryId: "y", chart: TABLE },
      { query, savedPanelId: "x" },
    ]) {
      const call = await callTool(session.client, "card_panel_rows", args);
      expect(call.isError, JSON.stringify(args)).toBe(true);
      expect(call.json?.error, JSON.stringify(args)).toBe("invalid_request");
    }
  });

  it("card_dashboard without panelIds returns the layout and runs nothing", async () => {
    const query = await savedQuery({
      from: "orders",
      select: ["id", "status", "total"],
    });
    const dash = await dashboardOf([
      { savedQueryId: query, chart: BAR, title: "Totals" },
      { savedQueryId: query, chart: TABLE },
    ]);
    const before = (await runsOf([userId])).length;
    const call = await callTool(session.client, "card_dashboard", {
      dashboardId: dash.id,
    });
    expect(call.isError, call.text).toBe(false);
    expect(Object.keys(call.json).sort()).toEqual([
      "id",
      "name",
      "panels",
      "tab",
      "tabs",
      "timeRange",
      "url",
    ]);
    expect(call.json.tab).toMatchObject({ name: "Overview", position: 0 });
    expect(call.json.id).toBe(dash.id);
    expect(call.json.timeRange).toBe("last_30_days");
    expect(call.json.url === null || typeof call.json.url === "string").toBe(
      true
    );
    expect(call.json.panels).toHaveLength(2);
    const [first] = call.json.panels;
    expect(first).toEqual({
      id: dash.panelIds[0],
      x: expect.any(Number),
      y: expect.any(Number),
      w: expect.any(Number),
      h: expect.any(Number),
      kind: "own",
      title: "Totals",
      state: "ok",
      chart: BAR,
    });
    expect((await runsOf([userId])).length).toBe(before);
  });

  it("card_dashboard lays out the tab asked for, else the first", async () => {
    const query = await savedQuery({ from: "orders", select: ["id"] });
    const dash = await dashboardOf([{ savedQueryId: query, chart: TABLE }]);
    const tab = await callTool(session.client, "add_tab", {
      dashboardId: dash.id,
      name: "Second",
    });
    const onSecond = await callTool(session.client, "add_panel", {
      dashboardId: dash.id,
      tabId: tab.json.id,
      savedQueryId: query,
      chart: TABLE,
    });
    const first = await callTool(session.client, "card_dashboard", {
      dashboardId: dash.id,
    });
    expect(first.json.panels.map((p: { id: string }) => p.id)).toEqual(
      dash.panelIds
    );
    const second = await callTool(session.client, "card_dashboard", {
      dashboardId: dash.id,
      tabId: tab.json.id,
    });
    expect(second.json.tab).toEqual(tab.json);
    expect(second.json.tabs).toHaveLength(2);
    expect(second.json.panels.map((p: { id: string }) => p.id)).toEqual([
      onSecond.json.id,
    ]);
  });

  it("card_dashboard with two panelIds returns two lines, recorded as dashboard runs", async () => {
    const a = await savedQuery({ from: "orders", select: ["id", "status"] });
    const b = await savedQuery({
      from: "orders",
      select: ["id", "status", "total"],
    });
    const dash = await dashboardOf([
      { savedQueryId: a, chart: TABLE },
      { savedQueryId: b, chart: BAR },
      { savedQueryId: a, chart: TABLE, title: "not asked for" },
    ]);
    const asked = dash.panelIds.slice(0, 2);
    const call = await callTool(session.client, "card_dashboard", {
      dashboardId: dash.id,
      panelIds: asked,
    });
    expect(call.isError, call.text).toBe(false);
    expect(Object.keys(call.json)).toEqual(["panels"]);
    expect(call.json.panels).toHaveLength(2);
    expect(
      call.json.panels.map((l: { panelId: string }) => l.panelId).sort()
    ).toEqual([...asked].sort());
    for (const line of call.json.panels) {
      expect(line.state).toBe("ok");
      expect(line.result.rows).toHaveLength(12);
      expect(line).not.toHaveProperty("done");
    }
    const runs = (await runsOf([userId])).filter(
      (r) => r.savedQueryId === a || r.savedQueryId === b
    );
    expect(runs.map((r) => r.savedQueryId).sort()).toEqual([a, b].sort());
    for (const run of runs) expect(run.entryPoint).toBe("dashboard");
  });

  it("card_dashboard refuses five panelIds with invalid_request", async () => {
    const call = await callTool(session.client, "card_dashboard", {
      dashboardId: "anything",
      panelIds: ["a", "b", "c", "d", "e"],
    });
    expect(call.isError).toBe(true);
    expect(call.json.error).toBe("invalid_request");
  });

  it("card_dashboard refuses a panel named twice with invalid_request", async () => {
    const call = await callTool(session.client, "card_dashboard", {
      dashboardId: "anything",
      panelIds: ["a", "b", "a"],
    });
    expect(call.isError).toBe(true);
    expect(call.json.error).toBe("invalid_request");
  });

  it("card_dashboard answers a panel too large for one result with too_large", async () => {
    const big = await savedQuery({
      from: "wide_rows",
      select: ["id", "filler"],
      orderBy: [{ id: "asc" }],
      limit: 1000,
    });
    const small = await savedQuery({
      from: "orders",
      select: ["id", "status"],
    });
    const dash = await dashboardOf([
      { savedQueryId: big, chart: TABLE },
      { savedQueryId: small, chart: TABLE },
    ]);
    const call = await callTool(session.client, "card_dashboard", {
      dashboardId: dash.id,
      panelIds: dash.panelIds,
    });
    expect(call.isError, call.text.slice(0, 200)).toBe(false);
    const byId = Object.fromEntries(
      call.json.panels.map((l: { panelId?: string; id?: string }) => [
        l.panelId ?? l.id,
        l,
      ])
    );
    expect(byId[dash.panelIds[0]!]).toEqual({
      id: dash.panelIds[0],
      state: "too_large",
    });
    expect(byId[dash.panelIds[1]!].state).toBe("ok");
    expect(byId[dash.panelIds[1]!].result.rows).toHaveLength(12);
  }, 60_000);
});
