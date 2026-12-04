// @module-tag int
// @module-tag platform
import { removeDashboardsOf } from "../../../../../support/panelDecisions.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { removeSources } from "../../../../../support/sources.js";
import { ndjsonLines } from "../../../../../support/exports.js";
import { prisma } from "../../../../../../utils/db/prisma.js";
import { ENGINES } from "../../../../../support/engines.js";
import { BASE_URL } from "../../../../../support/http.js";
import { db } from "../../../../../../utils/db/index.js";
import {
  savedPanelRow,
  savedQueryRow,
} from "../../../../../support/panelDecisions.js";
import {
  savedQueryOf,
  shareDirectly,
  uniqueName,
  userWithOrders,
} from "../../../../../support/savedQueries.js";
import {
  BAR,
  TABLE,
  addPanel,
  addTab,
  chartedQuery,
  createDashboard,
  dashboardOf,
  dashboardsCall,
  ownPanel,
  shareDashboardDirectly,
  tabsOf,
} from "../../../../../support/dashboards.js";
import {
  grantTo,
  newQueryUser,
  removeRunsOf,
  seedQuerySource,
  type SeededSource,
} from "../../../../../support/queries.js";

describe("POST /v1/dashboards/:dashboardId/panels", () => {
  let source: SeededSource;
  const users: string[] = [];
  const user = async () => {
    const u = await userWithOrders(source, "all");
    users.push(u.id);
    return u;
  };
  const savedQuery = (token: string) =>
    savedQueryOf(token, source, { query: chartedQuery(source) });

  beforeAll(async () => {
    source = await seedQuerySource(ENGINES[0]!, {}, "dashpanels");
  });
  afterAll(async () => {
    await removeDashboardsOf(users);
    await removeRunsOf(users);
    await removeSources([source.id]);
  });

  it("adds an own panel into the first free cell and answers the panel", async () => {
    const owner = await user();
    const sq = await savedQuery(owner.token);
    const id = await dashboardOf(owner.token);
    const first = await addPanel(owner.token, id, ownPanel(sq));
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({
      kind: "own",
      state: "ok",
      chart: BAR,
      x: 0,
      y: 0,
      w: 6,
      h: 4,
    });
    const second = await addPanel(owner.token, id, ownPanel(sq));
    expect([second.body.x, second.body.y]).toEqual([6, 0]);
    const wide = await addPanel(
      owner.token,
      id,
      ownPanel(sq, { chart: TABLE })
    );
    expect([wide.body.x, wide.body.y, wide.body.w]).toEqual([0, 4, 12]);
    const given = await addPanel(
      owner.token,
      id,
      ownPanel(sq, { x: 3, y: 20, w: 2, h: 1, title: "Mine" })
    );
    expect(given.body).toMatchObject({
      x: 3,
      y: 20,
      w: 2,
      h: 1,
      title: "Mine",
    });
    const whole = await dashboardsCall("GET", `/${id}`, owner.token);
    expect(whole.body.panels).toHaveLength(4);
  });

  it("adds a panel to the tab given, in that tab's first free cell, and refuses a tab not on the dashboard", async () => {
    const owner = await user();
    const sq = await savedQuery(owner.token);
    const id = await dashboardOf(owner.token, { panels: [ownPanel(sq)] });
    const costs = (await addTab(owner.token, id, { name: "Costs" })).body;
    const res = await addPanel(
      owner.token,
      id,
      ownPanel(sq, { tabId: costs.id })
    );
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ tabId: costs.id, x: 0, y: 0 });
    const other = await dashboardOf(owner.token);
    const foreign = (await tabsOf(owner.token, other)).tabs[0]!.id;
    const bad = await addPanel(
      owner.token,
      id,
      ownPanel(sq, { tabId: foreign })
    );
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({
      error: "invalid_panel",
      problems: [{ setting: "tabId", problem: "unknown_tab" }],
    });
  });

  it("refuses a tab on a new dashboard's panels, whose one tab has no id yet", async () => {
    const owner = await user();
    const sq = await savedQuery(owner.token);
    const res = await createDashboard(owner.token, {
      name: uniqueName("dash"),
      panels: [ownPanel(sq, { tabId: "11111111-1111-4111-8111-111111111111" })],
    });
    expect(res.status).toBe(400);
    expect(res.body.problems).toEqual([
      { setting: "tabId", problem: "unknown_tab" },
    ]);
  });

  it("refuses a panel past the limit of 50", async () => {
    const owner = await user();
    const sq = await savedQuery(owner.token);
    const id = await dashboardOf(owner.token, {
      panels: Array.from({ length: 50 }, () => ownPanel(sq)),
    });
    const res = await addPanel(owner.token, id, ownPanel(sq));
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("invalid_panel");
    expect(res.body.problems).toEqual([
      { setting: "panels", problem: "too_many" },
    ]);
  });

  it("refuses a chart naming a missing column with the problems", async () => {
    const owner = await user();
    const sq = await savedQuery(owner.token);
    const id = await dashboardOf(owner.token);
    const res = await addPanel(
      owner.token,
      id,
      ownPanel(sq, {
        chart: { type: "bar", version: 1, x: "nope", y: ["total"] },
      })
    );
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("invalid_panel");
    expect(res.body.problems).toEqual([
      { setting: "x", problem: "missing_column" },
    ]);
    const wrong = await addPanel(
      owner.token,
      id,
      ownPanel(sq, {
        chart: { type: "bar", version: 1, x: "status", y: ["status"] },
      })
    );
    expect(wrong.body.problems).toEqual([
      { setting: "y.0", problem: "wrong_type" },
    ]);
  });

  it("keeps a table's formatting rules, and refuses one that does not fit the result", async () => {
    const owner = await user();
    const sq = await savedQuery(owner.token);
    const id = await dashboardOf(owner.token);
    const formatRules = [
      { column: "total", condition: { lt: 0 }, target: "row", color: "red" },
      {
        column: "status",
        condition: { in: ["open", "late"] },
        target: "cell",
        targetColumn: "total",
        color: "amber",
      },
    ];
    const ok = await addPanel(
      owner.token,
      id,
      ownPanel(sq, { chart: { type: "table", version: 1, formatRules } })
    );
    expect(ok.status).toBe(201);
    expect(ok.body.chart.formatRules).toEqual(formatRules);
    const bad = await addPanel(
      owner.token,
      id,
      ownPanel(sq, {
        chart: {
          type: "table",
          version: 1,
          formatRules: [
            {
              column: "nope",
              condition: { lt: 0 },
              target: "row",
              color: "red",
            },
            {
              column: "total",
              condition: { lt: "0" },
              target: "row",
              color: "red",
            },
          ],
        },
      })
    );
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe("invalid_panel");
    expect(bad.body.problems).toEqual([
      { setting: "formatRules.0.column", problem: "missing_column" },
      { setting: "formatRules.1.condition", problem: "wrong_value" },
    ]);
    const shape = await addPanel(
      owner.token,
      id,
      ownPanel(sq, {
        chart: {
          type: "table",
          version: 1,
          formatRules: [
            {
              column: "total",
              condition: { lt: 0 },
              target: "row",
              color: "pink",
            },
          ],
        },
      })
    );
    expect(shape.status).toBe(400);
  });

  it("refuses a time column the query does not have", async () => {
    const owner = await user();
    const sq = await savedQuery(owner.token);
    const id = await dashboardOf(owner.token);
    const res = await addPanel(
      owner.token,
      id,
      ownPanel(sq, { timeColumn: "nope" })
    );
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("invalid_panel");
    expect(res.body.problems).toEqual([
      { setting: "timeColumn", problem: "missing_column" },
    ]);
  });

  it("accepts a time column the query has", async () => {
    const owner = await user();
    const sq = await savedQueryOf(owner.token, source, {
      query: {
        source: source.slug,
        from: "orders",
        select: ["id", "status", "total", "created_at"],
      },
    });
    const id = await dashboardOf(owner.token, { timeRange: "last_7_days" });
    const res = await addPanel(
      owner.token,
      id,
      ownPanel(sq, { timeColumn: "created_at" })
    );
    expect(res.status).toBe(201);
    expect(res.body.timeColumn).toBe("created_at");
  });

  it("is a 404 for a saved query that is neither the caller's, shared, nor available", async () => {
    const owner = await user();
    const other = await user();
    const sq = await savedQuery(other.token);
    const id = await dashboardOf(owner.token);
    const res = await addPanel(owner.token, id, ownPanel(sq));
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("not_found");
  });

  it("is a 403 for a saved query the caller sees but cannot run", async () => {
    const owner = await user();
    const narrow = await userWithOrders(source, ["id"]);
    users.push(narrow.id);
    const sq = await savedQuery(owner.token);
    await prisma.savedQuery.update({
      where: { id: sq },
      data: { availableForDashboards: true, availableOrganizationId: null },
    });
    const id = await dashboardOf(narrow.token);
    const res = await addPanel(narrow.token, id, ownPanel(sq));
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("saved_query_not_accessible");
  });

  it("refuses a shared saved query that is not available for dashboards", async () => {
    const owner = await user();
    const recipient = await user();
    const sq = await savedQuery(owner.token);
    await shareDirectly(sq, recipient.principal, owner.id);
    const id = await dashboardOf(recipient.token);
    const res = await addPanel(recipient.token, id, ownPanel(sq));
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("invalid_panel");
    expect(res.body.problems).toEqual([
      { setting: "savedQuery", problem: "not_available" },
    ]);
    await prisma.savedQuery.update({
      where: { id: sq },
      data: { availableForDashboards: true, availableOrganizationId: null },
    });
    expect((await addPanel(recipient.token, id, ownPanel(sq))).status).toBe(
      201
    );
  });

  it("is a 404 to a recipient of the dashboard, and to a stranger", async () => {
    const owner = await user();
    const recipient = await user();
    const stranger = await user();
    const sq = await savedQuery(owner.token);
    const id = await dashboardOf(owner.token);
    await shareDashboardDirectly(id, recipient.principal, owner.id);
    expect((await addPanel(recipient.token, id, ownPanel(sq))).status).toBe(
      404
    );
    expect((await addPanel(stranger.token, id, ownPanel(sq))).status).toBe(404);
  });

  describe("a linked panel", () => {
    const linkedBody = (savedPanelId: string, fields = {}) => ({
      kind: "linked",
      savedPanelId: savedPanelId,
      ...fields,
    });

    it("links the caller's own saved panel, sized by its chart type", async () => {
      const owner = await user();
      const sq = await db.savedQueries.create({
        ownerId: owner.id,
        createdBy: owner.id,
        updatedBy: owner.id,
        sourceId: source.id,
        name: `q ${owner.id}`,
        description: "",
        query: chartedQuery(source),
      });
      const sp = await savedPanelRow(owner.id, sq.id, BAR);
      const id = await dashboardOf(owner.token);
      const res = await addPanel(owner.token, id, linkedBody(sp.id));
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        kind: "linked",
        state: "ok",
        savedPanelId: sp.id,
        savedQueryId: sq.id,
        title: sp.name,
        w: 6,
        h: 4,
      });
    });

    it("is a 404 for a saved panel that is not the caller's or shared with them", async () => {
      const owner = await user();
      const other = await user();
      const sq = await savedQueryRow(other.id, source, chartedQuery(source));
      const sp = await savedPanelRow(other.id, sq.id, BAR);
      const id = await dashboardOf(owner.token);
      const res = await addPanel(owner.token, id, linkedBody(sp.id));
      expect(res.status).toBe(404);
      expect(res.body.error).toBe("not_found");
    });

    it("links a shared saved panel only while its saved query is available", async () => {
      const owner = await user();
      const other = await user();
      const sq = await savedQueryRow(
        other.id,
        source,
        { from: "orders", select: ["id", "status", "total"] },
        { availableForDashboards: false }
      );
      const sp = await savedPanelRow(other.id, sq.id, BAR);
      await prisma.savedPanelShare.create({
        data: {
          savedPanelId: sp.id,
          principalType: "user",
          principalId: owner.id,
          createdBy: other.id,
        },
      });
      const id = await dashboardOf(owner.token);
      const refused = await addPanel(owner.token, id, linkedBody(sp.id));
      expect(refused.status).toBe(400);
      expect(refused.body.error).toBe("invalid_panel");
      expect(refused.body.problems).toEqual([
        { setting: "savedPanel", problem: "not_available" },
      ]);
      await prisma.savedQuery.update({
        where: { id: sq.id },
        data: { availableForDashboards: true, availableOrganizationId: null },
      });
      const linked = await addPanel(owner.token, id, linkedBody(sp.id));
      expect(linked.status).toBe(201);
      expect(linked.body.state).toBe("ok");
    });

    it("refuses a saved panel whose saved query was deleted", async () => {
      const owner = await user();
      const sp = await savedPanelRow(owner.id, null, BAR);
      const id = await dashboardOf(owner.token);
      const res = await addPanel(owner.token, id, linkedBody(sp.id));
      expect(res.status).toBe(400);
      expect(res.body.problems).toEqual([
        { setting: "savedPanel", problem: "not_available" },
      ]);
    });
  });

  it("is a 403 for the caller's own saved query when their grants fall short", async () => {
    // Their own saved query, written directly: they hold too few columns to run it.
    const none = await newQueryUser();
    users.push(none.id);
    const sq = await savedQueryRow(none.id, source, chartedQuery(source));
    await grantTo(none.principal, source.tables.orders!, ["id"]);
    const id = await dashboardOf(none.token);
    const res = await addPanel(none.token, id, ownPanel(sq.id));
    expect(res.status).toBe(403);
  });
});

const section = (fields: Record<string, unknown> = {}) => ({
  kind: "section",
  title: "Sales",
  ...fields,
});

describe("section header panels", () => {
  let source: SeededSource;
  const users: string[] = [];
  const user = async () => {
    const u = await userWithOrders(source, "all");
    users.push(u.id);
    return u;
  };
  const savedQuery = (token: string) =>
    savedQueryOf(token, source, { query: chartedQuery(source) });

  beforeAll(async () => {
    source = await seedQuerySource(ENGINES[0]!, {}, "dashsections");
  });
  afterAll(async () => {
    await removeDashboardsOf(users);
    await removeRunsOf(users);
    await removeSources([source.id]);
  });

  it("adds a section header under everything, across the grid, with nothing to run", async () => {
    const owner = await user();
    const sq = await savedQuery(owner.token);
    const id = await dashboardOf(owner.token);
    await addPanel(owner.token, id, ownPanel(sq));
    const res = await addPanel(
      owner.token,
      id,
      section({ subtitle: "  By region  " })
    );
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      id: expect.any(String),
      tabId: expect.any(String),
      kind: "section",
      x: 0,
      y: 4,
      w: 12,
      h: 1,
      title: "Sales",
      subtitle: "By region",
      state: "ok",
    });
    const placed = await addPanel(
      owner.token,
      id,
      section({ title: "Top", x: 0, y: 0, h: 2 })
    );
    expect(placed.body).toMatchObject({ x: 0, y: 0, w: 12, h: 2 });
    expect(placed.body).not.toHaveProperty("subtitle");
  });

  it("refuses a section header that does not span the grid, or has no title", async () => {
    const owner = await user();
    const id = await dashboardOf(owner.token);
    const narrow = await addPanel(owner.token, id, section({ w: 6 }));
    expect(narrow.status).toBe(400);
    expect(narrow.body.error).toBe("invalid_panel");
    expect(narrow.body.problems).toEqual([
      { setting: "w", problem: "not_full_width" },
    ]);
    const tall = await addPanel(owner.token, id, section({ h: 4 }));
    expect(tall.status).toBe(400);
    expect(tall.body.error).toBe("invalid_panel");
    expect(tall.body.problems).toEqual([
      { setting: "h", problem: "section_too_tall" },
    ]);
    const tallest = await addPanel(owner.token, id, section({ h: 3 }));
    expect(tallest.status).toBe(201);
    const untitled = await addPanel(owner.token, id, { kind: "section" });
    expect(untitled.status).toBe(400);
    const charted = await addPanel(
      owner.token,
      id,
      section({ chart: { type: "table", version: 1 } })
    );
    expect(charted.status).toBe(400);
  });

  it("changes a section header's title, subtitle and row, and nothing else", async () => {
    const owner = await user();
    const sq = await savedQuery(owner.token);
    const id = await dashboardOf(owner.token);
    const added = await addPanel(owner.token, id, section());
    const path = `/${id}/panels/${added.body.id}`;
    const changed = await dashboardsCall("PATCH", path, owner.token, {
      title: "Costs",
      subtitle: "This year",
      y: 7,
    });
    expect(changed.status).toBe(200);
    expect(changed.body).toMatchObject({
      title: "Costs",
      subtitle: "This year",
      x: 0,
      y: 7,
      w: 12,
    });
    const cleared = await dashboardsCall("PATCH", path, owner.token, {
      subtitle: null,
    });
    expect(cleared.body).not.toHaveProperty("subtitle");

    for (const body of [
      { title: null },
      { w: 6 },
      { h: 4 },
      { savedQueryId: sq },
      { chart: { type: "table", version: 1 } },
    ]) {
      const res = await dashboardsCall("PATCH", path, owner.token, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.error).toBe("invalid_panel");
    }

    const own = await addPanel(owner.token, id, ownPanel(sq));
    const subtitled = await dashboardsCall(
      "PATCH",
      `/${id}/panels/${own.body.id}`,
      owner.token,
      { subtitle: "No" }
    );
    expect(subtitled.status).toBe(400);
    expect(subtitled.body.error).toBe("invalid_panel");
  });

  it("keeps section headers through a replacement list and a copy", async () => {
    const owner = await user();
    const sq = await savedQuery(owner.token);
    const id = await dashboardOf(owner.token, {
      panels: [section({ subtitle: "Sub" }), ownPanel(sq)],
    });
    const read = await dashboardsCall("GET", `/${id}`, owner.token);
    const [head, panel] = read.body.panels as Array<Record<string, number>>;
    expect(head).toMatchObject({ kind: "section", y: 0, w: 12 });
    expect(panel).toMatchObject({ kind: "own", y: 1 });

    const replaced = await dashboardsCall("PATCH", `/${id}`, owner.token, {
      panels: [
        { id: panel!.id, x: 0, y: 0, w: 6, h: 4 },
        { id: head!.id, x: 0, y: 4, w: 12, h: 1, subtitle: "Moved" },
        section({ title: "End" }),
      ],
    });
    expect(replaced.status).toBe(200);
    const sections = (
      replaced.body.panels as Array<Record<string, unknown>>
    ).filter((p) => p.kind === "section");
    expect(sections).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: head!.id, y: 4, subtitle: "Moved" }),
        expect.objectContaining({ title: "End", x: 0, w: 12, y: 5 }),
      ])
    );

    const narrowed = await dashboardsCall("PATCH", `/${id}`, owner.token, {
      panels: [{ id: head!.id, x: 2, y: 4, w: 10, h: 1 }],
    });
    expect(narrowed.status).toBe(400);
    expect(narrowed.body.error).toBe("invalid_panel");

    const heightened = await dashboardsCall("PATCH", `/${id}`, owner.token, {
      panels: [{ id: head!.id, x: 0, y: 4, w: 12, h: 4 }],
    });
    expect(heightened.status).toBe(400);
    expect(heightened.body.problems).toEqual([
      { setting: "h", problem: "section_too_tall" },
    ]);

    const copy = await dashboardsCall("POST", `/${id}/copy`, owner.token, {
      name: "Sections copy",
    });
    expect(copy.status).toBe(201);
    expect(copy.body.panels).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "section", subtitle: "Moved" }),
      ])
    );
  });

  it("runs no section header and saves none as a saved panel", async () => {
    const owner = await user();
    const sq = await savedQuery(owner.token);
    const id = await dashboardOf(owner.token, {
      panels: [section(), ownPanel(sq)],
    });
    const read = await dashboardsCall("GET", `/${id}`, owner.token);
    const [head, panel] = read.body.panels as Array<{ id: string }>;

    const res = await fetch(`${BASE_URL}/v1/dashboards/${id}/run`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${owner.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ panels: [head!.id, panel!.id] }),
    });
    expect(res.status).toBe(200);
    const lines = ndjsonLines(await res.text()) as Array<{ panelId?: string }>;
    expect(lines.map((l) => l.panelId)).toEqual([panel!.id, undefined]);

    const saved = await dashboardsCall(
      "POST",
      `/${id}/panels/${head!.id}/save`,
      owner.token,
      { name: "Not a chart" }
    );
    expect(saved.status).toBe(400);
    expect(saved.body.error).toBe("invalid_panel");

    const removed = await dashboardsCall(
      "DELETE",
      `/${id}/panels/${head!.id}`,
      owner.token
    );
    expect(removed.status).toBe(204);
  });
});
