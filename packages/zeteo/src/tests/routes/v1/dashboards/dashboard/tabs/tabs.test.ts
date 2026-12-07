// @module-tag int
// @module-tag platform
import { removeDashboardsOf } from "../../../../../support/panelDecisions.js";
import { userWithOrders } from "../../../../../support/savedQueries.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { removeSources } from "../../../../../support/sources.js";
import { auditRows } from "../../../../../support/sources.js";
import { ENGINES } from "../../../../../support/engines.js";
import {
  addTab,
  dashboardOf,
  shareDashboardDirectly,
  tabsOf,
} from "../../../../../support/dashboards.js";
import {
  removeRunsOf,
  seedQuerySource,
  type SeededSource,
} from "../../../../../support/queries.js";

describe("POST /v1/dashboards/:dashboardId/tabs", () => {
  let source: SeededSource;
  const users: string[] = [];
  const user = async () => {
    const u = await userWithOrders(source, "all");
    users.push(u.id);
    return u;
  };

  beforeAll(async () => {
    source = await seedQuerySource(ENGINES[0]!, {}, "dashtabs");
  });
  afterAll(async () => {
    await removeDashboardsOf(users);
    await removeRunsOf(users);
    await removeSources([source.id]);
  });

  it("gives a new dashboard one tab, Overview, and adds tabs at the end", async () => {
    const owner = await user();
    const id = await dashboardOf(owner.token);
    const before = await tabsOf(owner.token, id);
    expect(before.tabs).toEqual([
      { id: expect.any(String), name: "Overview", position: 0 },
    ]);
    const res = await addTab(owner.token, id, { name: "  Costs  " });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      id: expect.any(String),
      name: "Costs",
      position: 1,
    });
    const after = await tabsOf(owner.token, id);
    expect(after.tabs.map((t) => t.name)).toEqual(["Overview", "Costs"]);
  });

  it("puts a tab at the position given, the others keeping their order", async () => {
    const owner = await user();
    const id = await dashboardOf(owner.token);
    await addTab(owner.token, id, { name: "B" });
    const first = await addTab(owner.token, id, { name: "A", position: 0 });
    expect(first.body.position).toBe(0);
    const past = await addTab(owner.token, id, { name: "Z", position: 99 });
    expect(past.body.position).toBe(3);
    const { tabs } = await tabsOf(owner.token, id);
    expect(tabs.map((t) => [t.name, t.position])).toEqual([
      ["A", 0],
      ["Overview", 1],
      ["B", 2],
      ["Z", 3],
    ]);
  });

  it("refuses a name the dashboard has whatever the case", async () => {
    const owner = await user();
    const id = await dashboardOf(owner.token);
    const res = await addTab(owner.token, id, { name: "overview" });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("tab_name_taken");
  });

  it("refuses a tab past the limit of 20", async () => {
    const owner = await user();
    const id = await dashboardOf(owner.token);
    for (let i = 1; i < 20; i++) {
      expect((await addTab(owner.token, id, { name: `T${i}` })).status).toBe(
        201
      );
    }
    const res = await addTab(owner.token, id, { name: "One too many" });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("too_many_tabs");
  });

  it("refuses an empty or over-long name and an unknown field", async () => {
    const owner = await user();
    const id = await dashboardOf(owner.token);
    for (const body of [
      { name: "  " },
      { name: "x".repeat(61) },
      { name: "A", position: -1 },
      { name: "A", panels: [] },
    ]) {
      const res = await addTab(owner.token, id, body);
      expect(res.status).toBe(400);
      expect(res.body.error).toBe("invalid_request");
    }
  });

  it("is the owner's alone: a recipient is told it does not exist", async () => {
    const owner = await user();
    const recipient = await user();
    const id = await dashboardOf(owner.token);
    await shareDashboardDirectly(
      id,
      { type: "user", id: recipient.id },
      owner.id
    );
    const res = await addTab(recipient.token, id, { name: "Mine" });
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("not_found");
    expect((await tabsOf(owner.token, id)).tabs).toHaveLength(1);
  });

  it("records a zeteo.dashboard.updated entry naming the tab", async () => {
    const owner = await user();
    const id = await dashboardOf(owner.token);
    const res = await addTab(owner.token, id, { name: "Costs" });
    const rows = await auditRows(id);
    expect(rows.at(-1)!.payload.metadata).toMatchObject({
      event: "zeteo.dashboard.updated",
      changed: ["tabs"],
      tabAdded: res.body.id,
      tabName: "Costs",
    });
  });
});
