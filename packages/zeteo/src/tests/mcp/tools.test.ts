// @module-tag int
// @module-tag platform
import { measureBody, metricBody, seedMeasures } from "../support/measures.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { newManagedTable, callerOf } from "../support/managed.js";
import { removeUploadSourcesOf } from "../support/uploads.js";
import { removeSources } from "../support/sources.js";
import { startV1Routes } from "../support/v1App.js";
import { prisma } from "../../utils/db/prisma.js";
import { ENGINES } from "../support/engines.js";
import { BASE_URL } from "../support/http.js";
import { randomUUID } from "crypto";
import {
  DATA_READ,
  DATA_WRITE,
  MCP_READ,
} from "../../definitions/tereoDeclaration.js";
import {
  grantTo,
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

describe("MCP discovery tools", () => {
  let source: SeededSource;
  let session: McpSession;
  let userId: string;

  beforeAll(async () => {
    const caller = await mcpCaller([MCP_READ, DATA_READ]);
    userId = caller.userId;
    source = await seedQuerySource(
      postgres,
      { rowCap: 2000, description: "Sales orders and customers" },
      "mcp-tools"
    );
    const principal = { type: "user" as const, id: userId };
    await grantTo(principal, source.tables.orders!, [
      "id",
      "customer_id",
      "status",
    ]);
    await grantTo(principal, source.tables.customers!, ["id", "region"]);
    // Measures over granted columns (visible), one over `total` (never);
    // dated_orders is dated by `created_at`, which is not granted.
    await seedMeasures(
      BASE_URL,
      source,
      [
        {
          ...measureBody(
            "paid_orders",
            { count: "*" },
            { status: { eq: "paid" } }
          ),
          description: "Orders that are paid",
        },
        {
          ...measureBody("dated_orders", { count: "*" }),
          description: "Orders by creation",
          dateColumn: "created_at",
        },
        {
          ...measureBody("customer_total", { count: "*" }),
          table: "customers",
          description: "All customers",
          fixed: true,
        },
        measureBody("total_revenue", { sum: "total" }),
      ],
      [
        {
          ...metricBody("paid_per_customer", {
            div: [{ measure: "paid_orders" }, { measure: "customer_total" }],
          }),
          description: "Paid orders per customer",
        },
        // Over total_revenue, which the caller cannot see: never listed.
        metricBody("revenue_share", {
          div: [{ measure: "total_revenue" }, { measure: "paid_orders" }],
        }),
      ]
    );
    session = await connectMcp(caller.token);
  });
  afterAll(async () => {
    await session?.close();
    await removeSources([source.id]);
  });

  it("list_sources lists the granted source with its table count and MCP limits", async () => {
    const call = await callTool(session.client, "list_sources");
    expect(call.isError).toBe(false);
    expect(call.json.sources).toHaveLength(1);
    const [listed] = call.json.sources;
    expect(listed).toEqual({
      slug: source.slug,
      name: "Sales",
      description: "Sales orders and customers",
      type: "postgres",
      kind: "database",
      language: expect.any(String),
      tables: 2,
      measures: 3,
      metrics: 1,
      limits: {
        defaultRows: 100,
        // The profile's 5,000, under the source's own cap.
        maxRows: 2000,
        timeoutMs: expect.any(Number),
        maxJoins: 4,
      },
    });
  });

  it("list_sources gives a source with no description an empty one", async () => {
    await prisma.source.update({
      where: { id: source.id },
      data: { description: "" },
    });
    try {
      const call = await callTool(session.client, "list_sources");
      expect(call.json.sources[0].description).toBe("");
    } finally {
      await prisma.source.update({
        where: { id: source.id },
        data: { description: "Sales orders and customers" },
      });
    }
  });

  it("list_tables and describe_table show the as-of time of a table that has one", async () => {
    const at = new Date("2026-11-17T10:00:00.000Z");
    await prisma.sourceTable.update({
      where: { id: source.tables.customers!.id },
      data: { lastSyncedAt: at },
    });
    const listed = await callTool(session.client, "list_tables", {
      source: source.slug,
    });
    expect(
      listed.json.tables.map(
        (t: { name: string; lastLoadedAt: string | null }) => [
          t.name,
          t.lastLoadedAt,
        ]
      )
    ).toEqual([
      ["customers", at.toISOString()],
      ["orders", null],
    ]);
    const described = await callTool(session.client, "describe_table", {
      source: source.slug,
      table: "customers",
    });
    expect(described.json.table.lastLoadedAt).toBe(at.toISOString());
    await prisma.sourceTable.update({
      where: { id: source.tables.customers!.id },
      data: { lastSyncedAt: null },
    });
  });

  it("list_tables lists exactly the granted tables, each with its granted column count", async () => {
    const call = await callTool(session.client, "list_tables", {
      source: source.slug,
    });
    expect(call.isError).toBe(false);
    expect(call.json).toEqual({
      source: source.slug,
      tables: [
        {
          name: "customers",
          schemaName: "sales",
          kind: "table",
          description: null,
          missing: false,
          lastLoadedAt: null,
          columns: 2,
          measures: 1,
          rowsLimited: false,
        },
        {
          name: "orders",
          schemaName: "sales",
          kind: "table",
          description: null,
          missing: false,
          lastLoadedAt: null,
          columns: 3,
          measures: 2,
          rowsLimited: false,
        },
      ],
      metrics: [
        {
          name: "paid_per_customer",
          description: "Paid orders per customer",
          formula: {
            div: [{ measure: "paid_orders" }, { measure: "customer_total" }],
          },
        },
      ],
    });
    expect(call.text).not.toContain("revenue_share");
  });

  it("describe_table shows exactly the granted columns and the relations whose keys are granted", async () => {
    const call = await callTool(session.client, "describe_table", {
      source: source.slug,
      table: "orders",
    });
    expect(call.isError).toBe(false);
    expect(call.json).toEqual({
      source: source.slug,
      table: {
        name: "orders",
        schemaName: "sales",
        kind: "table",
        description: null,
        missing: false,
        lastLoadedAt: null,
        rowsLimited: false,
        columns: [
          {
            name: "id",
            type: "number",
            nullable: false,
            description: null,
            missing: false,
          },
          {
            name: "customer_id",
            type: "number",
            nullable: false,
            description: null,
            missing: false,
          },
          {
            name: "status",
            type: "text",
            nullable: false,
            description: null,
            missing: false,
          },
        ],
        relations: [
          {
            name: "customers",
            to: "customers",
            toMany: false,
            missing: false,
          },
        ],
        measures: [
          {
            // Stored with dateColumn created_at, which the caller lacks.
            name: "dated_orders",
            description: "Orders by creation",
            formula: { count: "*" },
            where: null,
            fixed: false,
            dateColumn: null,
          },
          {
            name: "paid_orders",
            description: "Orders that are paid",
            formula: { count: "*" },
            where: { status: { eq: "paid" } },
            fixed: false,
            dateColumn: null,
          },
        ],
      },
    });
    // Never an id, and nothing of the measure over the ungranted `total`.
    expect(call.text).not.toContain("total_revenue");
    expect(call.text).not.toContain('"total"');
    expect(call.text).not.toContain("created_at");
  });

  it("describe_table shows a fixed measure on its home table", async () => {
    const call = await callTool(session.client, "describe_table", {
      source: source.slug,
      table: "customers",
    });
    expect(call.json.table.measures).toEqual([
      {
        name: "customer_total",
        description: "All customers",
        formula: { count: "*" },
        where: null,
        fixed: true,
        dateColumn: null,
      },
    ]);
  });

  it("answers an unknown table with not_found_or_not_accessible, suggesting only visible names", async () => {
    const call = await callTool(session.client, "describe_table", {
      source: source.slug,
      table: "orderz",
    });
    expect(call.isError).toBe(true);
    expect(call.json).toEqual({
      error: "not_found_or_not_accessible",
      error_description: 'Table "orderz" was not found or is not accessible',
      path: ["table"],
      suggestions: ["orders"],
      request_id: expect.any(String),
    });
  });

  it("answers an unknown source the same way, suggesting the visible slug", async () => {
    const near = `${source.slug.slice(0, -1)}_`;
    const call = await callTool(session.client, "list_tables", {
      source: near,
    });
    expect(call.isError).toBe(true);
    expect(call.json).toMatchObject({
      error: "not_found_or_not_accessible",
      path: ["source"],
      suggestions: [source.slug],
    });
  });

  it("lists no sources to a user with no grants", async () => {
    const other = await connectMcp(await mcpToken([MCP_READ, DATA_READ]));
    try {
      const call = await callTool(other.client, "list_sources");
      expect(call.json).toEqual({ sources: [] });
    } finally {
      await other.close();
    }
  });
});

const managedOwnerId = randomUUID();
let managedSlug: string;
let managedTableId: string;
const managedSessions: McpSession[] = [];
let managedApp: Awaited<ReturnType<typeof startV1Routes>>;

beforeAll(async () => {
  managedApp = await startV1Routes();
  const made = await newManagedTable(callerOf(managedOwnerId), {
    name: "tickets",
    columns: [
      {
        name: "status",
        type: "text",
        nullable: false,
        unique: false,
        enum: ["open", "closed"],
      },
    ],
  });
  managedTableId = made.tableId;
  managedSlug = (
    await prisma.source.findUniqueOrThrow({ where: { id: made.sourceId } })
  ).slug;
});
afterAll(async () => {
  await Promise.all(managedSessions.map((s) => s.close()));
  await removeUploadSourcesOf([managedOwnerId]);
  await managedApp.close();
});

/** A caller granted the table, with or without a write grant and `zeteo.data.write`. */
const describeAs = async (
  permissions: string[],
  canWrite: boolean
): Promise<{
  table: {
    primaryKey: string;
    canWrite: boolean;
    columns: { name: string; enumValues?: string[] }[];
  };
}> => {
  const caller = await mcpCaller(permissions);
  await prisma.grant.create({
    data: {
      principalType: "user",
      principalId: caller.userId,
      tableId: managedTableId,
      allColumns: true,
      canWrite,
      rowAccess: "unlimited_default",
      identityKeyIds: [],
      createdBy: managedOwnerId,
      updatedBy: managedOwnerId,
    },
  });
  const session = await connectMcp(caller.token);
  managedSessions.push(session);
  const call = await callTool(session.client, "describe_table", {
    source: managedSlug,
    table: "tickets",
  });
  expect(call.isError).toBe(false);
  return call.json;
};

describe("describe_table on a managed table", () => {
  it("lists the primary key, enum values and canWrite true with a write grant and zeteo.data.write", async () => {
    const { table } = await describeAs([MCP_READ, DATA_READ, DATA_WRITE], true);
    expect(table.primaryKey).toBe("id");
    expect(table.canWrite).toBe(true);
    expect(table.columns.find((c) => c.name === "status")?.enumValues).toEqual([
      "open",
      "closed",
    ]);
  });

  it("says canWrite false with a write grant but no zeteo.data.write, and with only a read grant", async () => {
    expect((await describeAs([MCP_READ, DATA_READ], true)).table.canWrite).toBe(
      false
    );
    expect(
      (await describeAs([MCP_READ, DATA_READ, DATA_WRITE], false)).table
        .canWrite
    ).toBe(false);
  });
});
