// @module-tag int
// @module-tag platform
import { removeSources, writeToken } from "../../../support/sources.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startV1Routes } from "../../../support/v1App.js";
import { sharedToken } from "../../../support/callers.js";
import { prisma } from "../../../../utils/db/prisma.js";
import { createUser } from "../../../support/tereo.js";
import { fetchJson } from "../../../support/http.js";
import { randomUUID } from "crypto";
import {
  columnsOf,
  grantsReadToken,
  grantsWriteToken,
  registerSource,
  tableOf,
} from "../../../support/grants.js";

const tokenOf = () => sharedToken([]);

let grantsReadTok: string;
let grantsWriteTok: string;
let sourcesWriteTok: string;
beforeAll(async () => {
  grantsReadTok = await grantsReadToken();
  grantsWriteTok = await grantsWriteToken();
  sourcesWriteTok = await writeToken();
});

describe("/v1/grants", () => {
  let app: Awaited<ReturnType<typeof startV1Routes>>;
  const sources: string[] = [];
  let sourceId: string;
  let otherSourceId: string;
  let customers: Awaited<ReturnType<typeof tableOf>>;
  let orders: Awaited<ReturnType<typeof tableOf>>;
  let customerColumns: Awaited<ReturnType<typeof columnsOf>>;
  let orderColumns: Awaited<ReturnType<typeof columnsOf>>;

  const call = (
    method: string,
    path: string,
    token: string | null = grantsWriteTok,
    body?: unknown
  ) => fetchJson(method, `${app.url}/v1/grants${path}`, token, body);

  /** A grant of all columns of `table` to a fresh principal unless overridden. */
  const create = (overrides: Record<string, unknown> = {}, table = customers) =>
    call("POST", "", grantsWriteTok, {
      principalType: "user",
      principalId: randomUUID(),
      tableId: table.id,
      allColumns: true,
      ...overrides,
    });

  beforeAll(async () => {
    app = await startV1Routes();
    sourceId = await registerSource(app.url);
    otherSourceId = await registerSource(app.url);
    sources.push(sourceId, otherSourceId);
    customers = await tableOf(sourceId, "customers");
    orders = await tableOf(sourceId, "orders");
    customerColumns = await columnsOf(customers.id);
    orderColumns = await columnsOf(orders.id);
  });
  afterAll(async () => {
    await removeSources(sources);
    await app.close();
  });

  describe("POST /", () => {
    it("creates an all-columns grant and answers 201 with the view", async () => {
      const principalId = (await createUser({ password: false })).id;
      const res = await create({ principalId: principalId });
      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        id: expect.any(String),
        principalType: "user",
        principalId: principalId,
        principalStatus: "active",
        source: { id: sourceId, slug: expect.any(String) },
        table: {
          id: customers.id,
          schemaName: "sales",
          name: "customers",
          missing: false,
        },
        allColumns: true,
        canWrite: false,
        ownerGrant: false,
        columns: [],
        rowAccess: "unlimited_default",
        rowRule: null,
        rowRuleDescription: null,
        rowRuleProblems: [],
        createdBy: expect.any(String),
        createdAt: expect.any(String),
        updatedBy: res.body.createdBy,
        updatedAt: expect.any(String),
      });
    });

    it("creates a column grant listing the columns in table order", async () => {
      const [first, second] = customerColumns;
      const res = await create(
        {
          principalType: "group",
          // given in reverse of the table's order
          columnIds: [second!.id, first!.id],
          allColumns: false,
        },
        customers
      );
      expect(res.status).toBe(201);
      expect(res.body.principalType).toBe("group");
      expect(res.body.allColumns).toBe(false);
      expect(res.body.columns).toEqual([
        { id: first!.id, name: first!.name, missing: false },
        { id: second!.id, name: second!.name, missing: false },
      ]);
    });

    it("does not require the principal to exist", async () => {
      const res = await create({ principalId: randomUUID() }, orders);
      expect(res.status).toBe(201);
      expect(res.body.principalStatus).toBe("orphaned");
    });

    it("answers 404 not_found for an unknown table", async () => {
      const res = await create({ tableId: randomUUID() });
      expect(res.status).toBe(404);
      expect(res.body.error).toBe("not_found");
    });

    it("answers 409 source_archived for a table of an archived source", async () => {
      const archivedId = await registerSource(app.url);
      sources.push(archivedId);
      const table = await tableOf(archivedId, "customers");
      const archive = await fetchJson(
        "POST",
        `${app.url}/v1/sources/${archivedId}/archive`,
        sourcesWriteTok
      );
      expect(archive.status).toBe(204);
      const res = await create({}, table);
      expect(res.status).toBe(409);
      expect(res.body.error).toBe("source_archived");
    });

    it("answers 422 invalid_grant for a column of another table", async () => {
      const principalId = randomUUID();
      const res = await create({
        principalId: principalId,
        allColumns: false,
        columnIds: [customerColumns[0]!.id, orderColumns[0]!.id],
      });
      expect(res.status).toBe(422);
      expect(res.body.error).toBe("invalid_grant");
      expect(await prisma.grant.count({ where: { principalId } })).toBe(0);
    });

    it("answers 422 invalid_grant for a column id that does not exist", async () => {
      const res = await create({
        allColumns: false,
        columnIds: [randomUUID()],
      });
      expect(res.status).toBe(422);
      expect(res.body.error).toBe("invalid_grant");
    });

    it("answers 409 grant_exists for the same principal and table", async () => {
      const principalId = randomUUID();
      expect((await create({ principalId: principalId })).status).toBe(201);
      const again = await create({
        principalId: principalId,
        allColumns: false,
        columnIds: [customerColumns[0]!.id],
      });
      expect(again.status).toBe(409);
      expect(again.body.error).toBe("grant_exists");
      // The same id as a group is another principal.
      const asGroup = await create({
        principalId: principalId,
        principalType: "group",
      });
      expect(asGroup.status).toBe(201);
    });

    it("answers 403 to a read-only caller and 401 without a token", async () => {
      expect((await call("POST", "", grantsReadTok, {})).status).toBe(403);
      expect((await call("POST", "", null, {})).status).toBe(401);
    });
  });

  describe("GET /:id", () => {
    it("returns the grant to a read-only caller", async () => {
      const made = await create();
      const res = await call("GET", `/${made.body.id}`, grantsReadTok);
      expect(res.status).toBe(200);
      expect(res.body).toEqual(made.body);
    });

    it("answers 404 for an unknown grant and 400 for a malformed id", async () => {
      expect(
        (await call("GET", `/${randomUUID()}`, grantsReadTok)).status
      ).toBe(404);
      expect((await call("GET", "/nope", grantsReadTok)).status).toBe(400);
    });

    it("answers 403 to a caller without the permission", async () => {
      const made = await create();
      const res = await call("GET", `/${made.body.id}`, await tokenOf());
      expect(res.status).toBe(403);
    });

    it("reports a principal Tereo no longer knows as orphaned", async () => {
      // An id Tereo has no record of: the grant outlives its principal.
      const made = await create({ principalId: randomUUID() });
      const res = await call("GET", `/${made.body.id}`, grantsReadTok);
      expect(res.body.principalStatus).toBe("orphaned");
    });

    it("keeps a grant's columns when one goes missing from the source", async () => {
      const [first, second] = customerColumns;
      const made = await create({
        principalType: "group",
        allColumns: false,
        columnIds: [first!.id, second!.id],
      });
      await prisma.sourceColumn.update({
        where: { id: second!.id },
        data: { missingSince: new Date() },
      });
      try {
        const res = await call("GET", `/${made.body.id}`, grantsReadTok);
        expect(res.body.columns).toEqual([
          { id: first!.id, name: first!.name, missing: false },
          { id: second!.id, name: second!.name, missing: true },
        ]);
      } finally {
        await prisma.sourceColumn.update({
          where: { id: second!.id },
          data: { missingSince: null },
        });
      }
    });

    it("shows a missing table as missing", async () => {
      const made = await create({}, orders);
      await prisma.sourceTable.update({
        where: { id: orders.id },
        data: { missingSince: new Date() },
      });
      try {
        const res = await call("GET", `/${made.body.id}`, grantsReadTok);
        expect(res.body.table.missing).toBe(true);
      } finally {
        await prisma.sourceTable.update({
          where: { id: orders.id },
          data: { missingSince: null },
        });
      }
    });
  });

  describe("PUT /:id", () => {
    it("replaces all columns with a list and back", async () => {
      const made = await create();
      const first = customerColumns[0]!;
      const toList = await call("PUT", `/${made.body.id}`, grantsWriteTok, {
        rowAccess: "unlimited_default",
        allColumns: false,
        columnIds: [first.id],
      });
      expect(toList.status).toBe(200);
      expect(toList.body.allColumns).toBe(false);
      expect(toList.body.columns).toEqual([
        { id: first.id, name: first.name, missing: false },
      ]);
      expect(toList.body.id).toBe(made.body.id);

      const toAll = await call("PUT", `/${made.body.id}`, grantsWriteTok, {
        rowAccess: "unlimited_default",
        allColumns: true,
      });
      expect(toAll.status).toBe(200);
      expect(toAll.body.allColumns).toBe(true);
      expect(toAll.body.columns).toEqual([]);
      expect(
        await prisma.grantColumn.count({ where: { grantId: made.body.id } })
      ).toBe(0);
    });

    it("answers 422 invalid_grant for a column of another table and keeps the grant", async () => {
      const made = await create();
      const res = await call("PUT", `/${made.body.id}`, grantsWriteTok, {
        rowAccess: "unlimited_default",
        allColumns: false,
        columnIds: [orderColumns[0]!.id],
      });
      expect(res.status).toBe(422);
      expect(res.body.error).toBe("invalid_grant");
      const kept = await call("GET", `/${made.body.id}`, grantsReadTok);
      expect(kept.body.allColumns).toBe(true);
    });

    it("answers 404 for an unknown grant, 403 to a read-only caller", async () => {
      const body = { rowAccess: "unlimited_default", allColumns: true };
      expect(
        (await call("PUT", `/${randomUUID()}`, grantsWriteTok, body)).status
      ).toBe(404);
      const made = await create();
      expect(
        (await call("PUT", `/${made.body.id}`, grantsReadTok, body)).status
      ).toBe(403);
    });

    it("answers 409 source_archived once the source is archived", async () => {
      const archivedId = await registerSource(app.url);
      sources.push(archivedId);
      const table = await tableOf(archivedId, "customers");
      const made = await create({}, table);
      await fetchJson(
        "POST",
        `${app.url}/v1/sources/${archivedId}/archive`,
        sourcesWriteTok
      );
      const res = await call("PUT", `/${made.body.id}`, grantsWriteTok, {
        rowAccess: "unlimited_default",
        allColumns: false,
        columnIds: [(await columnsOf(table.id))[0]!.id],
      });
      expect(res.status).toBe(409);
      expect(res.body.error).toBe("source_archived");
      // A grant on an archived source can still be removed.
      expect((await call("DELETE", `/${made.body.id}`)).status).toBe(204);
    });
  });

  describe("DELETE /:id", () => {
    it("removes the grant with its columns and answers 204", async () => {
      const made = await create({
        allColumns: false,
        columnIds: [customerColumns[0]!.id],
      });
      const res = await call("DELETE", `/${made.body.id}`);
      expect(res.status).toBe(204);
      expect(res.body).toBeNull();
      expect(
        (await call("GET", `/${made.body.id}`, grantsReadTok)).status
      ).toBe(404);
      expect(
        await prisma.grantColumn.count({ where: { grantId: made.body.id } })
      ).toBe(0);
    });

    it("answers 404 for an unknown grant, 403 to a read-only caller", async () => {
      expect((await call("DELETE", `/${randomUUID()}`)).status).toBe(404);
      const made = await create();
      expect(
        (await call("DELETE", `/${made.body.id}`, grantsReadTok)).status
      ).toBe(403);
    });
  });

  describe("GET /", () => {
    const principalId = randomUUID();
    const ids: string[] = [];

    beforeAll(async () => {
      // Three grants to one principal: two tables of one source, one of another.
      const otherCustomers = await tableOf(otherSourceId, "customers");
      for (const table of [customers, orders, otherCustomers]) {
        const res = await create({ principalId: principalId }, table);
        expect(res.status).toBe(201);
        ids.push(res.body.id);
      }
    });

    const list = (query: string) => call("GET", `?${query}`, grantsReadTok);
    const idsOf = (body: { data: Array<{ id: string }> }) =>
      body.data.map((g) => g.id);

    it("filters by principal", async () => {
      const res = await list(
        `filter[principalType]=user&filter[principalId]=${principalId}`
      );
      expect(res.status).toBe(200);
      expect(idsOf(res.body)).toEqual(ids);
      expect(res.body.nextCursor).toBeNull();
      const asGroup = await list(
        `filter[principalType]=group&filter[principalId]=${principalId}`
      );
      expect(asGroup.body.data).toEqual([]);
    });

    it("filters by source and by table", async () => {
      const bySource = await list(
        `filter[principalId]=${principalId}&filter[sourceId]=${sourceId}`
      );
      expect(idsOf(bySource.body)).toEqual(ids.slice(0, 2));
      expect(
        bySource.body.data.every(
          (g: { source: { id: string } }) => g.source.id === sourceId
        )
      ).toBe(true);
      const byTable = await list(
        `filter[principalId]=${principalId}&filter[tableId]=${orders.id}`
      );
      expect(idsOf(byTable.body)).toEqual([ids[1]]);
    });

    it("pages in creation order with a cursor", async () => {
      const first = await list(`filter[principalId]=${principalId}&limit=2`);
      expect(idsOf(first.body)).toEqual(ids.slice(0, 2));
      expect(first.body.nextCursor).toEqual(expect.any(String));
      const second = await list(
        `filter[principalId]=${principalId}&limit=2&cursor=${first.body.nextCursor}`
      );
      expect(idsOf(second.body)).toEqual([ids[2]]);
      expect(second.body.nextCursor).toBeNull();
    });

    it("marks an orphaned principal's grants", async () => {
      const res = await list(`filter[principalId]=${principalId}`);
      expect(
        res.body.data.map((g: { principalStatus: string }) => g.principalStatus)
      ).toEqual(["orphaned", "orphaned", "orphaned"]);
    });

    it("does not mark a known principal's grants orphaned", async () => {
      const known = (await createUser({ password: false })).id;
      const made = await create({ principalId: known });
      expect(made.status).toBe(201);
      const res = await list(`filter[principalId]=${known}`);
      expect(
        res.body.data.map((g: { principalStatus: string }) => g.principalStatus)
      ).toEqual(["active"]);
    });

    it("answers 400 for a bad filter, limit or cursor, 403 without permission", async () => {
      for (const query of [
        "filter[principalType]=robot",
        "filter[principalId]=nope",
        "filter[tableId]=nope",
        "filter[sourceId]=nope",
        "filter[principalType]=user&filter[principalType_op]=contains",
        "filter[createdBy]=x",
        "sort=principalType",
        "sortDir=up",
        "limit=0",
        "limit=201",
        "includeTotal=maybe",
        "extra=1",
        "principalType=user",
      ]) {
        expect((await list(query)).status, query).toBe(400);
      }
      for (const cursor of ["!!", "W10", "a.b", "e30.AAAA"]) {
        const res = await list(`cursor=${cursor}`);
        expect(res.status, cursor).toBe(400);
        expect(res.body.error, cursor).toBe("invalid_cursor");
      }
      expect((await call("GET", "", await tokenOf())).status).toBe(403);
    });

    it("pages in both directions, and sorts and counts on request", async () => {
      const forward = await list(
        `filter[principalId]=${principalId}&limit=2&includeTotal=true`
      );
      expect(forward.body).toMatchObject({
        hasMore: true,
        limit: 2,
        total: 3,
        prevCursor: null,
      });
      const second = await list(
        `filter[principalId]=${principalId}&limit=2&cursor=${forward.body.nextCursor}`
      );
      expect(idsOf(second.body)).toEqual([ids[2]]);
      expect(second.body).toMatchObject({ hasMore: false, nextCursor: null });
      expect(second.body).not.toHaveProperty("total");
      const back = await list(
        `filter[principalId]=${principalId}&limit=2&cursor=${second.body.prevCursor}`
      );
      expect(idsOf(back.body)).toEqual(ids.slice(0, 2));
      expect(back.body.prevCursor).toBeNull();
      const newestFirst = await list(
        `filter[principalId]=${principalId}&sortDir=desc`
      );
      expect(idsOf(newestFirst.body)).toEqual([...ids].reverse());
    });

    it("refuses a cursor on another list, sort, direction or filters", async () => {
      const first = await list(`filter[principalId]=${principalId}&limit=1`);
      const cursor = first.body.nextCursor as string;
      const refused = [
        `filter[principalId]=${principalId}&limit=1&cursor=${cursor}&sortDir=desc`,
        `filter[principalId]=${principalId}&limit=1&cursor=${cursor}&sort=updatedAt`,
        `filter[principalType]=user&filter[principalId]=${principalId}&limit=1&cursor=${cursor}`,
        `limit=1&cursor=${cursor}`,
      ];
      for (const query of refused) {
        const res = await list(query);
        expect(res.status, query).toBe(400);
        expect(res.body.error, query).toBe("invalid_cursor");
      }
      // The same cursor on another list.
      const other = await fetchJson(
        "GET",
        `${app.url}/v1/principal-limits?cursor=${cursor}`,
        grantsReadTok
      );
      expect(other.status).toBe(400);
      expect(other.body.error).toBe("invalid_cursor");
      // A cursor with its signature changed.
      const [payload, tag] = cursor.split(".");
      const forged = `${payload}.${tag!.slice(0, -2)}AA`;
      expect(
        (
          await list(
            `filter[principalId]=${principalId}&limit=1&cursor=${forged}`
          )
        ).body.error
      ).toBe("invalid_cursor");
    });
  });
});
