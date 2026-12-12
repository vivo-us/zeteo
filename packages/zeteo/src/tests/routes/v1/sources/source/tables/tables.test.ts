// @module-tag int
// @module-tag platform
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serviceCaller } from "../../../../../support/callers.js";
import { startV1Routes } from "../../../../../support/v1App.js";
import { prisma } from "../../../../../../utils/db/prisma.js";
import { fetchJson } from "../../../../../support/http.js";
import { randomUUID } from "crypto";
import {
  DATA_READ,
  UPLOADS_WRITE,
} from "../../../../../../definitions/tereoDeclaration.js";
import {
  createThrowawayDb,
  type ThrowawayDb,
} from "../../../../../support/throwawayDb.js";
import {
  createUploadSource,
  csvOf,
  removeUploadSourcesOf,
} from "../../../../../support/uploads.js";
import {
  auditRows,
  readToken,
  removeSources,
  sourceBody,
  sourceSettings,
  writeToken,
} from "../../../../../support/sources.js";

describe("/v1/sources/:sourceId/tables", () => {
  let app: Awaited<ReturnType<typeof startV1Routes>>;
  const created: string[] = [];
  let sourceId: string;
  let otherId: string;

  const call = async (
    method: string,
    path: string,
    token?: string | null,
    body?: unknown
  ) =>
    fetchJson(
      method,
      `${app.url}/v1/sources${path}`,
      token === undefined ? await writeToken() : token,
      body
    );

  const newSource = async () => {
    const res = await call(
      "POST",
      "",
      await writeToken(),
      sourceBody(sourceSettings("ro"), { schemas: ["sales"] })
    );
    expect(res.status).toBe(201);
    created.push(res.body.id);
    return res.body.id as string;
  };
  const tableId = async (id: string, name: string) =>
    (
      await prisma.sourceTable.findFirstOrThrow({
        where: { sourceId: id, name },
      })
    ).id;

  beforeAll(async () => {
    app = await startV1Routes();
    sourceId = await newSource();
    otherId = await newSource();
  });
  afterAll(async () => {
    await removeSources(created);
    await app.close();
  });

  describe("GET /", () => {
    it("lists the source's tables in schema and name order", async () => {
      const res = await call("GET", `/${sourceId}/tables`, await readToken());
      expect(res.status).toBe(200);
      expect(res.body.nextCursor).toBeNull();
      expect(res.body.data.map((t: { name: string }) => t.name)).toEqual([
        "accounts",
        "ad_spend",
        "blobs",
        "broken_orders",
        "customers",
        "ledger",
        "moods",
        "order_lines",
        "orders",
        "paid_orders",
        "session_flags",
        "slow_orders",
        "typed_values",
      ]);
      expect(res.body.data[0]).toEqual({
        id: expect.any(String),
        sourceId: sourceId,
        schemaName: "sales",
        name: "accounts",
        kind: "table",
        description: null,
        lastSeenAt: expect.any(String),
        missingSince: null,
        // Never analyzed: the live-row count stands in for an estimate.
        rowCount: 2,
        lastLoadedAt: null,
        origin: null,
        syncError: null,
        managed: null,
      });
      expect(
        res.body.data.find((t: { name: string }) => t.name === "paid_orders")
          .kind
      ).toBe("view");
    });

    it("pages with limit and cursor", async () => {
      const first = await call("GET", `/${sourceId}/tables?limit=5`);
      expect(first.body.data).toHaveLength(5);
      expect(first.body.nextCursor).toEqual(expect.any(String));
      const second = await call(
        "GET",
        `/${sourceId}/tables?limit=5&cursor=${first.body.nextCursor}`
      );
      expect(second.body.data.map((t: { name: string }) => t.name)).toEqual([
        "ledger",
        "moods",
        "order_lines",
        "orders",
        "paid_orders",
      ]);
      const last = await call(
        "GET",
        `/${sourceId}/tables?limit=5&cursor=${second.body.nextCursor}`
      );
      expect(last.body.data).toHaveLength(3);
      expect(last.body.nextCursor).toBeNull();
      const garbage = await call("GET", `/${sourceId}/tables?cursor=garbage`);
      expect(garbage.status).toBe(400);
      expect(garbage.body.error).toBe("invalid_cursor");
      // Back to the page before, and a total on request.
      const back = await call(
        "GET",
        `/${sourceId}/tables?limit=5&cursor=${last.body.prevCursor}`
      );
      expect(back.body.data.map((t: { name: string }) => t.name)).toEqual(
        second.body.data.map((t: { name: string }) => t.name)
      );
      const counted = await call(
        "GET",
        `/${sourceId}/tables?limit=5&includeTotal=true`
      );
      expect(counted.body).toMatchObject({ hasMore: true, total: 13 });
    });

    it("filters and sorts tables", async () => {
      const names = async (query: string) =>
        (await call("GET", `/${sourceId}/tables?${query}`)).body.data.map(
          (t: { name: string }) => t.name
        );
      expect(
        await names("filter[name]=order&filter[name_op]=startsWith")
      ).toEqual(["order_lines", "orders"]);
      expect(await names("filter[kind]=view")).toContain("paid_orders");
      expect(await names("sort=name&sortDir=desc&limit=2")).toEqual([
        "typed_values",
        "slow_orders",
      ]);
      const bad = await call("GET", `/${sourceId}/tables?filter[nope]=1`);
      expect(bad.status).toBe(400);
    });

    it("leaves out missing tables unless includeMissing=true", async () => {
      const id = await newSource();
      const blobs = await tableId(id, "blobs");
      await prisma.sourceTable.update({
        where: { id: blobs },
        data: { missingSince: new Date() },
      });
      const names = async (query: string) =>
        (await call("GET", `/${id}/tables${query}`)).body.data.map(
          (t: { name: string }) => t.name
        );
      expect(await names("")).not.toContain("blobs");
      expect(await names("?includeMissing=true")).toContain("blobs");
      expect(await names("?includeMissing=false")).not.toContain("blobs");
      expect(
        (await call("GET", `/${id}/tables?includeMissing=yes`)).status
      ).toBe(400);
    });

    it("answers 404 for an unknown source and 400 for a malformed id", async () => {
      expect((await call("GET", `/${randomUUID()}/tables`)).status).toBe(404);
      expect((await call("GET", "/nope/tables")).status).toBe(400);
    });
  });

  describe("GET /:tableId", () => {
    it("returns the table with its columns and its relations", async () => {
      const id = await tableId(sourceId, "orders");
      const res = await call(
        "GET",
        `/${sourceId}/tables/${id}`,
        await readToken()
      );
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        id,
        sourceId: sourceId,
        schemaName: "sales",
        name: "orders",
        kind: "table",
        description: null,
      });
      expect(res.body.columns.map((c: { name: string }) => c.name)).toEqual([
        "id",
        "customer_id",
        "status",
        "total",
        "created_at",
        "notes",
        "external_ref",
      ]);
      expect(res.body.columns[0]).toEqual({
        id: expect.any(String),
        name: "id",
        type: "number",
        nativeType: "integer",
        nullable: false,
        position: 1,
        isPrimaryKey: true,
        description: null,
        originalName: null,
        missingSince: null,
        managed: null,
      });
      expect(
        res.body.columns.find((c: { name: string }) => c.name === "created_at")
          .type
      ).toBe("timestamp");
      const names = res.body.relations
        .map((r: { name: string }) => r.name)
        .sort();
      expect(names).toEqual(["customers", "order_lines"]);
      expect(res.body.relations[0]).toEqual({
        id: expect.any(String),
        name: expect.any(String),
        fromTableId: id,
        fromColumns: expect.any(Array),
        toTableId: expect.any(String),
        toColumns: expect.any(Array),
        toMany: expect.any(Boolean),
        origin: "discovered",
        missingSince: null,
        enforced: false,
      });
    });

    it("answers 404 for a table of another source and for an unknown one", async () => {
      const foreign = await tableId(otherId, "orders");
      expect((await call("GET", `/${sourceId}/tables/${foreign}`)).status).toBe(
        404
      );
      expect(
        (await call("GET", `/${sourceId}/tables/${randomUUID()}`)).status
      ).toBe(404);
      expect((await call("GET", `/${sourceId}/tables/nope`)).status).toBe(400);
    });
  });

  describe("PATCH /:tableId", () => {
    it("sets the table's and its columns' descriptions and records an audit entry", async () => {
      const id = await tableId(sourceId, "customers");
      const res = await call(
        "PATCH",
        `/${sourceId}/tables/${id}`,
        await writeToken(),
        {
          description: "Who buys",
          columns: [
            { name: "region", description: "Sales region" },
            { name: "email", description: "Contact address" },
          ],
        }
      );
      expect(res.status).toBe(200);
      expect(res.body.description).toBe("Who buys");
      const byName = (n: string) =>
        res.body.columns.find((c: { name: string }) => c.name === n);
      expect(byName("region").description).toBe("Sales region");
      expect(byName("email").description).toBe("Contact address");
      expect(byName("name").description).toBeNull();

      const entries = await auditRows(sourceId);
      expect(entries.at(-1)?.payload).toMatchObject({
        action: "UPDATE",
        metadata: {
          event: "zeteo.source.updated",
          tableId: id,
          table: "sales.customers",
          changed: ["description", "columns"],
        },
      });
    });

    it("changes only what the body names, and null clears a description", async () => {
      const id = await tableId(sourceId, "order_lines");
      await call("PATCH", `/${sourceId}/tables/${id}`, await writeToken(), {
        description: "Lines",
      });
      const res = await call(
        "PATCH",
        `/${sourceId}/tables/${id}`,
        await writeToken(),
        {
          columns: [{ name: "sku", description: "Item code" }],
        }
      );
      expect(res.body.description).toBe("Lines");
      const cleared = await call(
        "PATCH",
        `/${sourceId}/tables/${id}`,
        await writeToken(),
        {
          description: null,
        }
      );
      expect(cleared.body.description).toBeNull();
      expect(
        cleared.body.columns.find((c: { name: string }) => c.name === "sku")
          .description
      ).toBe("Item code");
    });

    it("answers 400 for a description over 2000 characters, an unknown column or an empty body", async () => {
      const id = await tableId(sourceId, "blobs");
      const patch = async (body: unknown) =>
        call("PATCH", `/${sourceId}/tables/${id}`, await writeToken(), body);
      expect((await patch({ description: "x".repeat(2001) })).status).toBe(400);
      expect((await patch({ description: "x".repeat(2000) })).status).toBe(200);
      expect(
        (await patch({ columns: [{ name: "x".repeat(2), description: "d" }] }))
          .status
      ).toBe(400);
      expect((await patch({})).status).toBe(400);
      expect((await patch({ unknown: 1 })).status).toBe(400);
      expect(
        (
          await patch({
            columns: [
              { name: "id", description: "a" },
              { name: "id", description: "b" },
            ],
          })
        ).status
      ).toBe(400);
    });

    it("answers 404 for a table of another source and 403 for a read-only caller", async () => {
      const foreign = await tableId(otherId, "orders");
      const own = await tableId(sourceId, "orders");
      expect(
        (
          await call(
            "PATCH",
            `/${sourceId}/tables/${foreign}`,
            await writeToken(),
            {
              description: "x",
            }
          )
        ).status
      ).toBe(404);
      expect(
        (await prisma.sourceTable.findUniqueOrThrow({ where: { id: foreign } }))
          .description
      ).toBeNull();
      expect(
        (
          await call("PATCH", `/${sourceId}/tables/${own}`, await readToken(), {
            description: "x",
          })
        ).status
      ).toBe(403);
    });

    it("answers 409 source_archived for an archived source", async () => {
      const id = await newSource();
      const table = await tableId(id, "blobs");
      await call("POST", `/${id}/archive`);
      const res = await call(
        "PATCH",
        `/${id}/tables/${table}`,
        await writeToken(),
        {
          description: "late",
        }
      );
      expect(res.status).toBe(409);
      expect(res.body.error).toBe("source_archived");
      expect((await call("GET", `/${id}/tables/${table}`)).status).toBe(200);
    });
  });

  describe("rowCount on a database source", () => {
    let fixture: ThrowawayDb;
    afterAll(async () => {
      await fixture?.drop();
    });

    it("is the database's estimate at the last refresh, in the list and the detail; null where it has none", async () => {
      fixture = await createThrowawayDb();
      await fixture.run("ANALYZE sales.orders");
      const res = await call(
        "POST",
        "",
        await writeToken(),
        sourceBody(sourceSettings("ro", { database: fixture.name }), {
          schemas: ["sales"],
        })
      );
      expect(res.status).toBe(201);
      created.push(res.body.id);
      const list = await call(
        "GET",
        `/${res.body.id}/tables`,
        await readToken()
      );
      const byName = new Map(
        (list.body.data as { name: string; rowCount: number | null }[]).map(
          (t) => [t.name, t.rowCount]
        )
      );
      expect(byName.get("orders")).toBe(12);
      // Never analyzed: its live-row count instead of the planner's estimate.
      expect(byName.get("accounts")).toBe(2);
      expect(byName.get("paid_orders")).toBeNull();
      const orders = await tableId(res.body.id, "orders");
      const one = await call(
        "GET",
        `/${res.body.id}/tables/${orders}`,
        await readToken()
      );
      expect(one.status).toBe(200);
      expect(one.body.rowCount).toBe(12);
    });
  });
});

const managedBody = (name: string) => ({
  kind: "managed",
  name,
  columns: [{ name: "title", type: "text", nullable: false, unique: false }],
});

describe("POST /v1/sources/:sourceId/tables (managed)", () => {
  let app: Awaited<ReturnType<typeof startV1Routes>>;
  let ownerId: string;
  let owner: string;
  let outsider: string;
  let sourceId: string;

  const post = (token: string, payload: unknown, headers = {}) =>
    fetch(`${app.url}/v1/sources/${sourceId}/tables`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        ...headers,
      },
      body: JSON.stringify(payload),
    });

  beforeAll(async () => {
    app = await startV1Routes();
    const o = await serviceCaller([DATA_READ, UPLOADS_WRITE]);
    ownerId = o.userId;
    owner = o.token;
    outsider = (await serviceCaller([DATA_READ, UPLOADS_WRITE])).token;
    sourceId = (
      await createUploadSource(app.url, owner, ownerId, csvOf(["a"], [["1"]]))
    ).id;
  });
  afterAll(async () => {
    await removeUploadSourcesOf([ownerId]);
    await prisma.source.deleteMany({ where: { createdBy: ownerId } });
    await app.close();
  });

  it("creates the table for the owner: 201 with the table", async () => {
    const res = await fetchJson(
      "POST",
      `${app.url}/v1/sources/${sourceId}/tables`,
      owner,
      managedBody("deals")
    );
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      name: "deals",
      origin: { kind: "managed" },
    });
    expect(res.body.columns.map((c: { name: string }) => c.name)).toEqual([
      "id",
      "version",
      "created_at",
      "updated_at",
      "title",
    ]);
  });

  it("is 403 for a caller who is neither owner nor holds zeteo.sources.write", async () => {
    const res = await post(outsider, managedBody("other"));
    expect(res.status).toBe(403);
  });

  it("is 400 for an invalid definition", async () => {
    const res = await post(owner, {
      ...managedBody("bad"),
      primaryKey: "nope",
    });
    expect(res.status).toBe(400);
  });

  it("replays with the same Idempotency-Key", async () => {
    const key = randomUUID();
    const first = await post(owner, managedBody("keyed"), {
      "Idempotency-Key": key,
    });
    expect(first.status).toBe(201);
    const second = await post(owner, managedBody("keyed"), {
      "Idempotency-Key": key,
    });
    expect(second.status).toBe(201);
    expect(second.headers.get("Idempotent-Replayed")).toBe("true");
  });
});
