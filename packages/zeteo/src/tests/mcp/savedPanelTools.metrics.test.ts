// @module-tag int
// @module-tag platform
import { removeUploadSourcesOf, seedUploadSource } from "../support/uploads.js";
import { measureBody, metricBody, seedMeasures } from "../support/measures.js";
import { DATA_READ, MCP_READ } from "../../definitions/tereoDeclaration.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { removeDashboardsOf } from "../support/panelDecisions.js";
import { removeSources } from "../support/sources.js";
import { ENGINES } from "../support/engines.js";
import { BASE_URL } from "../support/http.js";
import {
  grantTo,
  removeRunsOf,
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

// preview_panel over a metric query: timeColumn "range" replaces its range;
// over a table query, "range" is a column like any other.
describe("MCP preview_panel over a metric query", () => {
  let source: SeededSource;
  let session: McpSession;
  let userId: string;

  beforeAll(async () => {
    const caller = await mcpCaller([MCP_READ, DATA_READ]);
    userId = caller.userId;
    source = await seedQuerySource(postgres, {}, "mcpmetricpanel");
    await grantTo({ type: "user", id: userId }, source.tables.orders!, "all");
    await seedMeasures(
      BASE_URL,
      source,
      [
        {
          ...measureBody("revenue", { sum: "total" }),
          dateColumn: "created_at",
        },
      ],
      [metricBody("double_revenue", { mul: [{ measure: "revenue" }, 2] })]
    );
    session = await connectMcp(caller.token);
  });
  afterAll(async () => {
    await session?.close();
    await removeDashboardsOf([userId]);
    await removeRunsOf([userId]);
    await removeSources([source.id]);
    await removeUploadSourcesOf([userId]);
  });

  it("cuts the metrics to the time range with timeColumn range, and refuses any other column", async () => {
    const query = {
      source: source.slug,
      metrics: ["double_revenue"],
      bucket: "month",
    };
    const chart = {
      type: "line",
      version: 1,
      x: "period",
      y: ["double_revenue"],
    };
    const whole = await callTool(session.client, "preview_panel", {
      query,
      chart,
    });
    expect(whole.isError, whole.text).toBe(false);
    expect(whole.json).toMatchObject({ rowCount: 6, problems: [] });
    // The fixture's orders are January to June 2026.
    const none = await callTool(session.client, "preview_panel", {
      query,
      chart,
      timeColumn: "range",
      timeRange: "previous_month",
    });
    expect(none.isError, none.text).toBe(false);
    expect(none.json).toMatchObject({ rowCount: 0, rows: [], problems: [] });
    const wrong = await callTool(session.client, "preview_panel", {
      query,
      chart,
      timeColumn: "created_at",
      timeRange: "previous_month",
    });
    expect(wrong.isError, wrong.text).toBe(false);
    expect(wrong.json).toMatchObject({
      problems: [{ setting: "timeColumn", problem: "wrong_type" }],
    });
  });

  it("reads timeColumn range on a table query as its own column named range", async () => {
    const day = (daysAgo: number) =>
      new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);
    const upload = await seedUploadSource({
      ownerId: userId,
      tables: [
        {
          name: "bookings",
          columns: [
            { name: "id", type: "number" },
            { name: "range", type: "date" },
          ],
          rows: [
            ["1", day(3)],
            ["2", "2001-01-01"],
          ],
        },
      ],
    });
    const preview = await callTool(session.client, "preview_panel", {
      query: { source: upload.slug, from: "bookings", select: ["id", "range"] },
      chart: { type: "table", version: 1 },
      timeColumn: "range",
      timeRange: "last_30_days",
    });
    expect(preview.isError, preview.text).toBe(false);
    expect(preview.json).toMatchObject({ rowCount: 1, problems: [] });
    expect(Number(preview.json.rows[0][0])).toBe(1);
  });
});
