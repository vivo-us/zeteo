import { OPERATIONS, type OperationId } from "../operations.js";
import { useStubbedClient } from "./support/callContext.js";
import type { ZeteoClient } from "../client.js";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const SPEC = new URL(
  "../../../zeteo/openapi/bundled-openapi.yaml",
  import.meta.url
);

function operationsInSpec(): {
  found: Record<string, { method: string; path: string }>;
  blocks: number;
} {
  const found: Record<string, { method: string; path: string }> = {};
  let path: string | undefined;
  let method: string | undefined;
  let inPaths = false;
  let blocks = 0;
  for (const line of readFileSync(SPEC, "utf8").split("\n")) {
    if (/^\S/.test(line)) inPaths = line === "paths:";
    if (!inPaths) continue;
    const p = /^ {2}(\/\S*):$/.exec(line);
    if (p) {
      path = p[1];
      method = undefined;
      continue;
    }
    const m = /^ {4}(get|post|put|patch|delete):$/.exec(line);
    if (m) {
      method = m[1];
      blocks += 1;
      continue;
    }
    const id = /^ {6}operationId: (\w+)$/.exec(line);
    if (id && path && method) {
      found[id[1]] = { method: method.toUpperCase(), path };
    }
  }
  return { found, blocks };
}

const ID = "11111111-1111-4111-8111-111111111111";
const ID2 = "22222222-2222-4222-8222-222222222222";
const query = { source: "s", from: "t", select: ["id"] };

// One operation behind two functions: a managed table's call and its upload
// table's (the body tells them apart).
const SHARED = new Set<OperationId>([
  "addTables",
  "patchTable",
  "updateColumn",
]);

describe("operations against the API description", () => {
  it("lists the same 124 operations as the description", () => {
    const { found, blocks } = operationsInSpec();
    // A method block without an operationId would otherwise go unnoticed.
    expect(blocks).toBe(124);
    expect(Object.keys(found)).toHaveLength(124);
    expect(found).toEqual(OPERATIONS);
  });

  describe("the client", () => {
    const t = useStubbedClient();

    const calls: [string, (c: ZeteoClient) => Promise<unknown>][] = [
      ["health.live", (c) => c.health.live()],
      ["health.ready", (c) => c.health.ready()],
      ["catalog.get", (c) => c.catalog.get()],
      ["query.run", (c) => c.query.run(query)],
      [
        "export.rows",
        async (c) => {
          const out = await c.export.rows(query);
          for await (const row of out.rows) void row;
        },
      ],
      [
        "export.stream",
        async (c) => {
          const out = await c.export.stream(query);
          out.stream.resume();
          await new Promise((ok) => out.stream.once("close", ok));
        },
      ],
      ["runs.list", (c) => c.runs.list()],
      ["me.get", (c) => c.me.get()],
      ["ui.config", (c) => c.ui.config()],
      ["me.runs", (c) => c.me.runs()],
      ["me.principals", (c) => c.me.principals({ type: "user", name: "ad" })],
      ["me.allPrincipals", (c) => c.me.allPrincipals()],
      ["savedQueries.list", (c) => c.savedQueries.list()],
      [
        "savedQueries.create",
        (c) => c.savedQueries.create({ name: "n", query }),
      ],
      ["savedQueries.get", (c) => c.savedQueries.get(ID)],
      ["savedQueries.update", (c) => c.savedQueries.update(ID, { name: "n" })],
      ["savedQueries.delete", (c) => c.savedQueries.delete(ID)],
      ["savedQueries.copy", (c) => c.savedQueries.copy(ID, { name: "n" })],
      ["savedQueries.run", (c) => c.savedQueries.run(ID)],
      [
        "savedQueries.export.rows",
        async (c) => {
          const out = await c.savedQueries.export.rows(ID);
          for await (const row of out.rows) void row;
        },
      ],
      [
        "savedQueries.export.stream",
        async (c) => {
          const out = await c.savedQueries.export.stream(ID);
          out.stream.resume();
          await new Promise((ok) => out.stream.once("close", ok));
        },
      ],
      ["savedQueries.listShares", (c) => c.savedQueries.listShares(ID)],
      [
        "savedQueries.replaceShares",
        (c) => c.savedQueries.replaceShares(ID, [{ type: "user", id: ID2 }]),
      ],
      [
        "savedQueries.transfer",
        (c) => c.savedQueries.transfer(ID, { userId: ID2 }),
      ],
      ["savedQueries.dashboards", (c) => c.savedQueries.dashboards(ID)],
      ["measures.list", (c) => c.measures.list(ID)],
      ["measures.access", (c) => c.measures.access(ID)],
      [
        "measures.create",
        (c) =>
          c.measures.create(ID, {
            name: "m",
            description: "d",
            table: "orders",
            formula: { sum: "total" },
          }),
      ],
      ["measures.get", (c) => c.measures.get(ID, ID2)],
      ["measures.update", (c) => c.measures.update(ID, ID2, { name: "n" })],
      ["measures.delete", (c) => c.measures.delete(ID, ID2)],
      [
        "measures.preview",
        (c) =>
          c.measures.preview(ID, {
            measure: {
              name: "m",
              description: "d",
              table: "orders",
              formula: { sum: "total" },
            },
          }),
      ],
      ["metrics.list", (c) => c.metrics.list(ID)],
      [
        "metrics.create",
        (c) =>
          c.metrics.create(ID, {
            name: "m",
            description: "d",
            formula: { div: [{ measure: "a" }, { measure: "b" }] },
          }),
      ],
      ["metrics.get", (c) => c.metrics.get(ID, ID2)],
      ["metrics.update", (c) => c.metrics.update(ID, ID2, { name: "n" })],
      ["metrics.delete", (c) => c.metrics.delete(ID, ID2)],
      [
        "metrics.preview",
        (c) =>
          c.metrics.preview(ID, {
            metric: {
              name: "m",
              description: "d",
              formula: { div: [{ measure: "a" }, { measure: "b" }] },
            },
            bucket: "month",
          }),
      ],
      ["measures.editors", (c) => c.measures.editors(ID)],
      [
        "measures.replaceEditors",
        (c) => c.measures.replaceEditors(ID, [{ type: "user", id: ID2 }]),
      ],
      ["calendar.get", (c) => c.calendar.get()],
      [
        "calendar.replace",
        (c) =>
          c.calendar.replace({
            workingDays: [1, 2, 3, 4, 5],
            holidays: [],
            fiscalYearStartMonth: 1,
            timeZone: "UTC",
          }),
      ],
      ["savedPanels.list", (c) => c.savedPanels.list()],
      [
        "savedPanels.create",
        (c) =>
          c.savedPanels.create({
            name: "n",
            savedQueryId: ID,
            chart: { type: "table", version: 1 },
          }),
      ],
      ["savedPanels.get", (c) => c.savedPanels.get(ID)],
      ["savedPanels.update", (c) => c.savedPanels.update(ID, { name: "n" })],
      ["savedPanels.delete", (c) => c.savedPanels.delete(ID)],
      ["savedPanels.copy", (c) => c.savedPanels.copy(ID, { name: "n" })],
      ["savedPanels.listShares", (c) => c.savedPanels.listShares(ID)],
      [
        "savedPanels.replaceShares",
        (c) => c.savedPanels.replaceShares(ID, [{ type: "user", id: ID2 }]),
      ],
      [
        "savedPanels.transfer",
        (c) => c.savedPanels.transfer(ID, { userId: ID2 }),
      ],
      ["savedPanels.preview", (c) => c.savedPanels.preview(ID)],
      ["dashboards.list", (c) => c.dashboards.list()],
      ["dashboards.create", (c) => c.dashboards.create({ name: "n" })],
      ["dashboards.get", (c) => c.dashboards.get(ID)],
      ["dashboards.update", (c) => c.dashboards.update(ID, { name: "n" })],
      ["dashboards.delete", (c) => c.dashboards.delete(ID)],
      ["dashboards.copy", (c) => c.dashboards.copy(ID, { name: "n" })],
      ["dashboards.listShares", (c) => c.dashboards.listShares(ID)],
      [
        "dashboards.replaceShares",
        (c) => c.dashboards.replaceShares(ID, [{ type: "user", id: ID2 }]),
      ],
      [
        "dashboards.transfer",
        (c) => c.dashboards.transfer(ID, { userId: ID2 }),
      ],
      ["dashboards.addTab", (c) => c.dashboards.addTab(ID, { name: "n" })],
      [
        "dashboards.updateTab",
        (c) => c.dashboards.updateTab(ID, ID2, { name: "n" }),
      ],
      ["dashboards.removeTab", (c) => c.dashboards.removeTab(ID, ID2)],
      [
        "dashboards.addPanel",
        (c) => c.dashboards.addPanel(ID, { kind: "linked", savedPanelId: ID2 }),
      ],
      [
        "dashboards.updatePanel",
        (c) => c.dashboards.updatePanel(ID, ID2, { title: "t" }),
      ],
      ["dashboards.removePanel", (c) => c.dashboards.removePanel(ID, ID2)],
      ["dashboards.detachPanel", (c) => c.dashboards.detachPanel(ID, ID2)],
      [
        "dashboards.savePanel",
        (c) => c.dashboards.savePanel(ID, ID2, { name: "n" }),
      ],
      [
        "dashboards.run",
        async (c) => {
          for await (const line of c.dashboards.run(ID)) void line;
        },
      ],
      [
        "principals.search",
        (c) => c.principals.search({ type: "user", name: "ad" }),
      ],
      ["principals.all", (c) => c.principals.all()],
      [
        "principals.lookup",
        (c) => c.principals.lookup([{ type: "user", id: ID }]),
      ],
      [
        "uploads.create",
        (c) => c.uploads.create(new Blob(["a,b\n1,2\n"]), "a.csv"),
      ],
      ["uploads.discard", (c) => c.uploads.discard(ID)],
      ["uploads.fromLink", (c) => c.uploads.fromLink({ url: "abc" })],
      [
        "sources.createMergedTable",
        (c) =>
          c.sources.createMergedTable(ID, {
            name: "m",
            labelColumn: "l",
            members: [
              { tableId: ID, label: "a" },
              { tableId: ID2, label: "b" },
            ],
            columns: [{ name: "x", fromName: "x", include: true }],
          }),
      ],
      [
        "sources.updateMergedTable",
        (c) =>
          c.sources.updateMergedTable(ID, ID2, {
            name: "m",
            labelColumn: "l",
            members: [
              { tableId: ID, label: "a" },
              { tableId: ID2, label: "b" },
            ],
            columns: [{ name: "x", fromName: "x", include: true }],
          }),
      ],
      ["sources.mergedColumns", (c) => c.sources.mergedColumns(ID, [ID, ID2])],
      ["connections.google.get", (c) => c.connections.google.get()],
      [
        "connections.google.put",
        (c) => c.connections.google.put({ serviceAccountKey: "{}" }),
      ],
      ["sources.list", (c) => c.sources.list()],
      [
        "sources.create",
        (c) =>
          c.sources.create({
            slug: "sales",
            name: "Sales",
            type: "postgres",
            settings: { host: "h", database: "d", user: "u", password: "p" },
            schemas: ["public"],
          }),
      ],
      ["sources.get", (c) => c.sources.get(ID)],
      ["sources.update", (c) => c.sources.update(ID, { name: "n" })],
      ["sources.delete", (c) => c.sources.delete(ID)],
      ["sources.transfer", (c) => c.sources.transfer(ID, { userId: ID2 })],
      [
        "sources.addTables",
        (c) =>
          c.sources.addTables(ID, {
            stagingId: ID2,
            tables: [{ key: "csv" }],
          }),
      ],
      [
        "sources.reuploadTable",
        (c) => c.sources.reuploadTable(ID, ID2, { stagingId: ID, key: "csv" }),
      ],
      ["sources.removeTable", (c) => c.sources.removeTable(ID, ID2)],
      [
        "sources.updateColumn",
        (c) => c.sources.updateColumn(ID, ID2, ID, { type: "text" }),
      ],
      [
        "sources.createManagedTable",
        (c) =>
          c.sources.createManagedTable(ID, {
            name: "orders",
            columns: [
              { name: "sku", type: "text", nullable: false, unique: true },
            ],
          }),
      ],
      [
        "sources.changeManagedTable",
        (c) => c.sources.changeManagedTable(ID, ID2, { name: "n" }),
      ],
      [
        "sources.addColumn",
        (c) =>
          c.sources.addColumn(ID, ID2, {
            name: "qty",
            type: "number",
            nullable: true,
            unique: false,
          }),
      ],
      [
        "sources.changeColumn",
        (c) => c.sources.changeColumn(ID, ID2, ID, { nullable: true }),
      ],
      ["sources.dropColumn", (c) => c.sources.dropColumn(ID, ID2, ID)],
      ["rows.insert", (c) => c.rows.insert(ID, ID2, [{ sku: "a" }])],
      ["rows.get", (c) => c.rows.get(ID, ID2, 1)],
      ["rows.update", (c) => c.rows.update(ID, ID2, 1, { qty: 2 })],
      ["rows.delete", (c) => c.rows.delete(ID, ID2, 1)],
      ["sources.archive", (c) => c.sources.archive(ID)],
      ["sources.test", (c) => c.sources.test(ID)],
      ["sources.refresh", (c) => c.sources.refresh(ID)],
      ["sources.tables.list", (c) => c.sources.tables.list(ID)],
      ["sources.tables.get", (c) => c.sources.tables.get(ID, ID2)],
      [
        "sources.tables.update",
        (c) => c.sources.tables.update(ID, ID2, { description: "d" }),
      ],
      ["sources.relations.list", (c) => c.sources.relations.list(ID)],
      [
        "sources.relations.declare",
        (c) =>
          c.sources.relations.declare(ID, {
            name: "r",
            fromTableId: ID,
            fromColumns: ["a"],
            toTableId: ID2,
            toColumns: ["b"],
            toMany: false,
          }),
      ],
      [
        "sources.relations.update",
        (c) => c.sources.relations.update(ID, ID2, { name: "r" }),
      ],
      ["sources.relations.delete", (c) => c.sources.relations.delete(ID, ID2)],
      ["grants.list", (c) => c.grants.list()],
      [
        "grants.create",
        (c) =>
          c.grants.create({
            principalType: "user",
            principalId: ID,
            tableId: ID2,
            allColumns: true,
          }),
      ],
      ["grants.get", (c) => c.grants.get(ID)],
      [
        "grants.replace",
        (c) => c.grants.replace(ID, { allColumns: true, rowAccess: "all" }),
      ],
      ["grants.delete", (c) => c.grants.delete(ID)],
      ["principalLimits.list", (c) => c.principalLimits.list()],
      [
        "principalLimits.create",
        (c) =>
          c.principalLimits.create({
            principalType: "user",
            principalId: ID,
            queryConcurrency: 1,
          }),
      ],
      ["principalLimits.get", (c) => c.principalLimits.get(ID)],
      [
        "principalLimits.update",
        (c) => c.principalLimits.update(ID, { queryConcurrency: 2 }),
      ],
      ["principalLimits.delete", (c) => c.principalLimits.delete(ID)],
      [
        "grants.effective",
        (c) => c.grants.effective({ userId: ID, tableId: ID2 }),
      ],
      ["identityKeys.list", (c) => c.identityKeys.list()],
      [
        "identityKeys.create",
        (c) => c.identityKeys.create({ name: "rep_id", label: "Rep ID" }),
      ],
      [
        "identityKeys.update",
        (c) => c.identityKeys.update(ID, { label: "Rep" }),
      ],
      ["identityKeys.delete", (c) => c.identityKeys.delete(ID)],
      ["identityKeys.values.list", (c) => c.identityKeys.values.list(ID)],
      [
        "identityKeys.values.add",
        (c) => c.identityKeys.values.add(ID, [{ userId: ID2, value: "42" }]),
      ],
      [
        "identityKeys.values.delete",
        (c) => c.identityKeys.values.delete(ID, ID2),
      ],
      ["identityKeys.missing", (c) => c.identityKeys.missing(ID)],
    ];

    it("has a fixture entry for every function on the client", () => {
      const collect = (value: object, prefix: string): string[] =>
        Object.entries(value).flatMap(([key, member]) => {
          const name = prefix + key;
          if (typeof member === "function") return [name];
          return typeof member === "object" && member !== null
            ? collect(member, `${name}.`)
            : [];
        });
      const own = new Set(["withToken", "start", "stop"]);
      // `modify` composes a `get` and an update, each with its own entry.
      const methods = collect(t.client, "").filter(
        (name) => !own.has(name) && !name.endsWith(".modify")
      );
      expect(methods.sort()).toEqual(calls.map(([name]) => name).sort());
    });

    it("reaches every operation once, and each export twice", async () => {
      const run = "0193f1c2-7a4e-7c3d-9b1a-2f6e8d0c4b5a";
      t.stub.respond((req) => {
        if (req.path.startsWith("/health/")) return { body: { status: "ok" } };
        if (req.path.endsWith("/export")) {
          return {
            headers: { "x-zeteo-run-id": run },
            chunks: [
              `${JSON.stringify({ columns: [], warnings: [], runId: run })}\n`,
              `${JSON.stringify({ status: "complete", rows: 0 })}\n`,
            ],
          };
        }
        if (req.path.endsWith("/run")) {
          return { chunks: ['{"done":true}\n'] };
        }
        return undefined;
      });

      for (const [, call] of calls) await call(t.client);

      const hits = new Map<OperationId, number>();
      for (const request of t.stub.requests) {
        const all = Object.entries(OPERATIONS) as [
          OperationId,
          { method: string; path: string },
        ][];
        // A static path (/v1/grants/effective) beats a {param} one.
        const match =
          all.find(
            ([, op]) => op.method === request.method && op.path === request.path
          ) ??
          all.find(
            ([, op]) =>
              op.method === request.method &&
              new RegExp(`^${op.path.replace(/\{\w+\}/g, "[^/]+")}$`).test(
                request.path
              )
          );
        expect(match, `${request.method} ${request.path}`).toBeDefined();
        hits.set(match![0], (hits.get(match![0]) ?? 0) + 1);
      }

      for (const id of Object.keys(OPERATIONS) as OperationId[]) {
        const exported = id === "exportQuery" || id === "exportSavedQuery";
        expect(hits.get(id), id).toBe(exported || SHARED.has(id) ? 2 : 1);
      }
    });
  });
});
