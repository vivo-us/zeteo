import { useStubbedClient } from "../support/callContext.js";
import { describe, expect, it } from "vitest";

const SRC = "11111111-1111-4111-8111-111111111111";
const TBL = "22222222-2222-4222-8222-222222222222";
const COL = "33333333-3333-4333-8333-333333333333";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const rowsPath = `/v1/sources/${SRC}/tables/${TBL}/rows`;

describe("managed table schema calls", () => {
  const t = useStubbedClient();

  it("sources.createManagedTable posts kind managed to the tables path, keyed", async () => {
    t.stub.respond(() => ({ status: 201, body: { id: TBL, columns: [] } }));
    const def = {
      name: "orders",
      primaryKey: "sku",
      keyStrategy: "supplied" as const,
      columns: [
        { name: "sku", type: "text" as const, nullable: false, unique: true },
      ],
    };
    const out = await t.client.sources.createManagedTable(SRC, def);
    expect(out.id).toBe(TBL);
    const req = t.stub.requests.at(-1);
    expect(req).toMatchObject({
      method: "POST",
      path: `/v1/sources/${SRC}/tables`,
      body: { kind: "managed", ...def },
    });
    expect(req?.headers["idempotency-key"]).toMatch(UUID);
  });

  it("sources.changeManagedTable patches name and key with If-Match and returns the version", async () => {
    t.stub.respond(() => ({
      headers: { etag: '"n"' },
      body: { id: TBL, columns: [] },
    }));
    const out = await t.client.sources.changeManagedTable(
      SRC,
      TBL,
      { name: "renamed", primaryKey: "id" },
      { ifMatch: '"o"' }
    );
    expect(out.version).toBe('"n"');
    expect(t.stub.requests.at(-1)).toMatchObject({
      method: "PATCH",
      path: `/v1/sources/${SRC}/tables/${TBL}`,
      body: { name: "renamed", primaryKey: "id" },
    });
    expect(t.stub.requests.at(-1)?.headers["if-match"]).toBe('"o"');
  });

  it("sources.addColumn posts the definition, keyed", async () => {
    t.stub.respond(() => ({
      status: 201,
      headers: { etag: '"c"' },
      body: { id: COL, name: "qty" },
    }));
    const def = {
      name: "qty",
      type: "number" as const,
      nullable: false,
      unique: false,
      default: { value: 0 },
    };
    const out = await t.client.sources.addColumn(SRC, TBL, def, {
      ifMatch: '"t"',
    });
    expect(out.version).toBe('"c"');
    const req = t.stub.requests.at(-1);
    expect(req).toMatchObject({
      method: "POST",
      path: `/v1/sources/${SRC}/tables/${TBL}/columns`,
      body: def,
    });
    expect(req?.headers["idempotency-key"]).toMatch(UUID);
    expect(req?.headers["if-match"]).toBe('"t"');
  });

  it("sources.changeColumn patches the managed fields", async () => {
    t.stub.respond(() => ({ headers: { etag: '"c2"' }, body: { id: COL } }));
    const change = {
      nullable: true,
      unique: false,
      default: null,
      enum: ["a", "b"],
      enumRenames: { a: "b" },
    };
    const out = await t.client.sources.changeColumn(SRC, TBL, COL, change, {
      ifMatch: '"c"',
    });
    expect(out.version).toBe('"c2"');
    expect(t.stub.requests.at(-1)).toMatchObject({
      method: "PATCH",
      path: `/v1/sources/${SRC}/tables/${TBL}/columns/${COL}`,
      body: change,
    });
    expect(t.stub.requests.at(-1)?.headers["if-match"]).toBe('"c"');
  });

  it("sources.dropColumn deletes the column and answers nothing", async () => {
    t.stub.respond(() => ({ status: 204 }));
    await expect(
      t.client.sources.dropColumn(SRC, TBL, COL, { ifMatch: '"c"' })
    ).resolves.toBeUndefined();
    expect(t.stub.requests.at(-1)).toMatchObject({
      method: "DELETE",
      path: `/v1/sources/${SRC}/tables/${TBL}/columns/${COL}`,
    });
    expect(t.stub.requests.at(-1)?.headers["if-match"]).toBe('"c"');
  });
});

describe("rows", () => {
  const t = useStubbedClient();

  it("rows.insert with an array posts { rows }, keyed, and returns the rows", async () => {
    t.stub.respond(() => ({
      status: 201,
      body: {
        rows: [
          { id: 1, sku: "a" },
          { id: 2, sku: "b" },
        ],
      },
    }));
    const out = await t.client.rows.insert(SRC, TBL, [
      { sku: "a" },
      { sku: "b" },
    ]);
    expect(out).toEqual([
      { id: 1, sku: "a" },
      { id: 2, sku: "b" },
    ]);
    const req = t.stub.requests.at(-1);
    expect(req).toMatchObject({
      method: "POST",
      path: rowsPath,
      body: { rows: [{ sku: "a" }, { sku: "b" }] },
    });
    expect(req?.headers["idempotency-key"]).toMatch(UUID);
  });

  it("rows.insert with one row posts { row } and keeps the given idempotency key", async () => {
    t.stub.respond(() => ({ status: 201, body: { row: { id: 1, sku: "a" } } }));
    const out = await t.client.rows.insert(
      SRC,
      TBL,
      { sku: "a" },
      { idempotencyKey: "my-key" }
    );
    expect(out).toEqual({ id: 1, sku: "a" });
    const req = t.stub.requests.at(-1);
    expect(req?.body).toEqual({ row: { sku: "a" } });
    expect(req?.headers["idempotency-key"]).toBe("my-key");
  });

  it("rows.get reads the key from the path and returns the row with its version", async () => {
    t.stub.respond(() => ({
      headers: { etag: '"v3"' },
      body: { id: 7, version: 3, sku: "a" },
    }));
    const out = await t.client.rows.get(SRC, TBL, 7);
    // The row's own `version` column stays; the ETag is beside it.
    expect(out).toEqual({
      row: { id: 7, version: 3, sku: "a" },
      version: '"v3"',
    });
    expect(t.stub.requests.at(-1)).toMatchObject({
      method: "GET",
      path: `${rowsPath}/7`,
    });
  });

  it("rows.get answers null for a missing row", async () => {
    t.stub.respond(() => ({
      status: 404,
      body: { error: "not_found_or_not_accessible" },
    }));
    expect(await t.client.rows.get(SRC, TBL, "x y")).toBeNull();
    expect(t.stub.requests.at(-1)?.path).toBe(`${rowsPath}/x%20y`);
  });

  it("rows.update patches with If-Match and returns the new version", async () => {
    t.stub.respond(() => ({
      headers: { etag: '"v4"' },
      body: { id: 7, version: 4, qty: 2 },
    }));
    const out = await t.client.rows.update(
      SRC,
      TBL,
      7,
      { qty: 2 },
      { ifMatch: '"v3"' }
    );
    expect(out).toEqual({
      row: { id: 7, version: 4, qty: 2 },
      version: '"v4"',
    });
    const req = t.stub.requests.at(-1);
    expect(req).toMatchObject({
      method: "PATCH",
      path: `${rowsPath}/7`,
      body: { qty: 2 },
    });
    expect(req?.headers["if-match"]).toBe('"v3"');
    expect(req?.headers["idempotency-key"]).toBeUndefined();
  });

  it("rows.delete sends If-Match and answers nothing", async () => {
    t.stub.respond(() => ({ status: 204 }));
    await expect(
      t.client.rows.delete(SRC, TBL, "abc", { ifMatch: '"v3"' })
    ).resolves.toBeUndefined();
    const req = t.stub.requests.at(-1);
    expect(req).toMatchObject({ method: "DELETE", path: `${rowsPath}/abc` });
    expect(req?.headers["if-match"]).toBe('"v3"');
  });

  it.each([
    ["a/b", "a%2Fb"],
    ["100%", "100%25"],
    ["a?b#c", "a%3Fb%23c"],
    ["a\\b", "a%5Cb"],
  ])("rows keys are encoded, not refused: %s", async (key, encoded) => {
    t.stub.respond(() => ({ status: 204 }));
    await t.client.rows.delete(SRC, TBL, key);
    expect(t.stub.requests.at(-1)?.rawUrl).toBe(`${rowsPath}/${encoded}`);
  });

  it.each([".", ".."])(
    "rows key %s cannot be sent, as a client would resolve it",
    async (key) => {
      await expect(t.client.rows.get(SRC, TBL, key)).rejects.toMatchObject({
        code: "invalid_id",
      });
      expect(t.stub.requests).toHaveLength(0);
    }
  );

  it("still refuses a bad id", async () => {
    await expect(t.client.rows.get("a/b", TBL, 1)).rejects.toMatchObject({
      code: "invalid_id",
    });
  });

  it("rows.get rethrows a 404 that is not a missing row", async () => {
    t.stub.respond(() => ({
      status: 404,
      body: { error: "managed_tables_not_configured" },
    }));
    await expect(t.client.rows.get(SRC, TBL, 1)).rejects.toMatchObject({
      status: 404,
      code: "managed_tables_not_configured",
    });
  });
});
