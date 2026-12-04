// @module-tag int
// @module-tag platform
import { grantsReadToken, grantsWriteToken } from "../../../support/grants.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startV1Routes } from "../../../support/v1App.js";
import { sharedToken } from "../../../support/callers.js";
import { prisma } from "../../../../utils/db/prisma.js";
import { createUser } from "../../../support/tereo.js";
import { fetchJson } from "../../../support/http.js";
import { randomUUID } from "crypto";

const noPermissions = () => sharedToken([]);

let grantsReadTok: string;
let grantsWriteTok: string;
beforeAll(async () => {
  grantsReadTok = await grantsReadToken();
  grantsWriteTok = await grantsWriteToken();
});

describe("/v1/principal-limits", () => {
  let app: Awaited<ReturnType<typeof startV1Routes>>;
  const principals: string[] = [];

  const call = (
    method: string,
    path: string,
    token: string | null = grantsWriteTok,
    body?: unknown
  ) => fetchJson(method, `${app.url}/v1/principal-limits${path}`, token, body);

  /** Limits for a fresh user unless overridden. */
  const create = (overrides: Record<string, unknown> = {}) => {
    const body = {
      principalType: "user",
      principalId: randomUUID(),
      queryConcurrency: 3,
      ...overrides,
    };
    principals.push(body.principalId as string);
    return call("POST", "", grantsWriteTok, body);
  };

  beforeAll(async () => {
    app = await startV1Routes();
  });
  afterAll(async () => {
    await prisma.principalLimit.deleteMany({
      where: { principalId: { in: principals } },
    });
    await app.close();
  });

  describe("POST /", () => {
    it("creates limits and answers 201 with the view", async () => {
      const principalId = (await createUser({ password: false })).id;
      const res = await create({
        principalId: principalId,
        queryConcurrency: 7,
        exportConcurrency: 2,
      });
      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        id: expect.any(String),
        principalType: "user",
        principalId: principalId,
        principalStatus: "active",
        queryConcurrency: 7,
        exportConcurrency: 2,
        createdBy: expect.any(String),
        createdAt: expect.any(String),
        updatedBy: res.body.createdBy,
        updatedAt: expect.any(String),
      });
    });

    it("takes either limit alone, the other shown as null", async () => {
      const queries = await create({ principalType: "group" });
      expect(queries.status).toBe(201);
      expect(queries.body).toMatchObject({
        principalType: "group",
        queryConcurrency: 3,
        exportConcurrency: null,
      });
      const exports = await create({
        queryConcurrency: undefined,
        exportConcurrency: 10,
      });
      expect(exports.status).toBe(201);
      expect(exports.body).toMatchObject({
        queryConcurrency: null,
        exportConcurrency: 10,
      });
    });

    it("answers 400 invalid_request when neither limit is given or one is out of range", async () => {
      for (const limits of [
        { queryConcurrency: undefined },
        { queryConcurrency: 0 },
        { queryConcurrency: 101 },
        { exportConcurrency: 11 },
        { queryConcurrency: 2.5 },
      ]) {
        const res = await create(limits);
        expect(res.status, JSON.stringify(limits)).toBe(400);
        expect(res.body.error).toBe("invalid_request");
      }
    });

    it("answers 409 conflict when the principal already has limits", async () => {
      const principalId = randomUUID();
      expect((await create({ principalId: principalId })).status).toBe(201);
      const again = await create({ principalId: principalId });
      expect(again.status).toBe(409);
      expect(again.body.error).toBe("conflict");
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
    it("returns the limits to a read-only caller", async () => {
      const made = await create();
      const res = await call("GET", `/${made.body.id}`, grantsReadTok);
      expect(res.status).toBe(200);
      expect(res.body).toEqual(made.body);
    });

    it("answers 404 for unknown limits, 400 for a malformed id, 403 without permission", async () => {
      expect(
        (await call("GET", `/${randomUUID()}`, grantsReadTok)).status
      ).toBe(404);
      expect((await call("GET", "/nope", grantsReadTok)).status).toBe(400);
      const made = await create();
      expect(
        (await call("GET", `/${made.body.id}`, await noPermissions())).status
      ).toBe(403);
    });

    it("reports a user Tereo no longer knows as orphaned", async () => {
      // An id Tereo has no record of: the limits outlive their principal.
      const made = await create({ principalId: randomUUID() });
      const res = await call("GET", `/${made.body.id}`, grantsReadTok);
      expect(res.body.principalStatus).toBe("orphaned");
    });
  });

  describe("PATCH /:id", () => {
    it("changes either limit, keeps the other, and clears one with null", async () => {
      const made = await create({
        queryConcurrency: 3,
        exportConcurrency: 1,
      });
      const path = `/${made.body.id}`;
      const raised = await call("PATCH", path, grantsWriteTok, {
        exportConcurrency: 4,
      });
      expect(raised.status).toBe(200);
      expect(raised.body).toMatchObject({
        id: made.body.id,
        queryConcurrency: 3,
        exportConcurrency: 4,
      });
      const cleared = await call("PATCH", path, grantsWriteTok, {
        queryConcurrency: null,
      });
      expect(cleared.status).toBe(200);
      expect(cleared.body).toMatchObject({
        queryConcurrency: null,
        exportConcurrency: 4,
      });
    });

    it("answers 400 for a change that would clear both limits, and keeps the row", async () => {
      const made = await create({ queryConcurrency: 3 });
      const path = `/${made.body.id}`;
      for (const body of [
        { queryConcurrency: null },
        { queryConcurrency: null, exportConcurrency: null },
      ]) {
        const res = await call("PATCH", path, grantsWriteTok, body);
        expect(res.status, JSON.stringify(body)).toBe(400);
        expect(res.body.error).toBe("invalid_request");
      }
      const kept = await call("GET", path, grantsReadTok);
      expect(kept.body.queryConcurrency).toBe(3);
    });

    it("answers 400 for an empty or out-of-range change", async () => {
      const made = await create();
      for (const body of [
        {},
        { exportConcurrency: 0 },
        { principalId: randomUUID() },
      ]) {
        const res = await call(
          "PATCH",
          `/${made.body.id}`,
          grantsWriteTok,
          body
        );
        expect(res.status, JSON.stringify(body)).toBe(400);
      }
    });

    it("answers 404 for unknown limits, 403 to a read-only caller", async () => {
      const body = { queryConcurrency: 2 };
      expect(
        (await call("PATCH", `/${randomUUID()}`, grantsWriteTok, body)).status
      ).toBe(404);
      const made = await create();
      expect(
        (await call("PATCH", `/${made.body.id}`, grantsReadTok, body)).status
      ).toBe(403);
    });
  });

  describe("DELETE /:id", () => {
    it("removes the limits and answers 204", async () => {
      const made = await create();
      const res = await call("DELETE", `/${made.body.id}`);
      expect(res.status).toBe(204);
      expect(res.body).toBeNull();
      expect(
        (await call("GET", `/${made.body.id}`, grantsReadTok)).status
      ).toBe(404);
    });

    it("answers 404 for unknown limits, 403 to a read-only caller", async () => {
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
      // One id as a user and as a group, then another user.
      for (const body of [
        { principalId: principalId },
        { principalId: principalId, principalType: "group" },
        {},
      ]) {
        const res = await create(body);
        expect(res.status).toBe(201);
        ids.push(res.body.id);
      }
    });

    const list = (query: string) => call("GET", `?${query}`, grantsReadTok);
    const idsOf = (body: { data: Array<{ id: string }> }) =>
      body.data.map((l) => l.id);

    it("filters by principal id and type", async () => {
      const byId = await list(`filter[principalId]=${principalId}`);
      expect(byId.status).toBe(200);
      expect(idsOf(byId.body)).toEqual(ids.slice(0, 2));
      expect(byId.body.nextCursor).toBeNull();
      const asGroup = await list(
        `filter[principalType]=group&filter[principalId]=${principalId}`
      );
      expect(idsOf(asGroup.body)).toEqual([ids[1]]);
    });

    it("pages in creation order with a cursor", async () => {
      const first = await list(`filter[principalId]=${principalId}&limit=1`);
      expect(idsOf(first.body)).toEqual([ids[0]]);
      expect(first.body.nextCursor).toEqual(expect.any(String));
      const second = await list(
        `filter[principalId]=${principalId}&limit=1&cursor=${first.body.nextCursor}`
      );
      expect(idsOf(second.body)).toEqual([ids[1]]);
      expect(second.body.nextCursor).toBeNull();
    });

    it("answers hasMore, limit and prevCursor, and a total when asked", async () => {
      const first = await list(
        `filter[principalId]=${principalId}&limit=1&includeTotal=true`
      );
      expect(first.body).toMatchObject({
        hasMore: true,
        limit: 1,
        prevCursor: null,
        total: 2,
      });
      const second = await list(
        `filter[principalId]=${principalId}&limit=1&cursor=${first.body.nextCursor}`
      );
      expect(second.body).toMatchObject({ hasMore: false, nextCursor: null });
      expect(second.body.prevCursor).toEqual(expect.any(String));
      const back = await list(
        `filter[principalId]=${principalId}&limit=1&cursor=${second.body.prevCursor}`
      );
      expect(idsOf(back.body)).toEqual([ids[0]]);
      const desc = await list(
        `filter[principalId]=${principalId}&sortDir=desc`
      );
      expect(idsOf(desc.body)).toEqual([ids[1], ids[0]]);
    });

    it("marks an orphaned principal's limits", async () => {
      const res = await list(
        `filter[principalType]=user&filter[principalId]=${principalId}`
      );
      expect(
        res.body.data.map((l: { principalStatus: string }) => l.principalStatus)
      ).toEqual(["orphaned"]);
    });

    it("answers 400 for a bad filter, limit or cursor, 403 without permission", async () => {
      for (const query of [
        "filter[principalType]=robot",
        "filter[principalId]=nope",
        "filter[principalId]=a&filter[principalId_op]=contains",
        "sort=queryConcurrency",
        "limit=0",
        "limit=201",
        "extra=1",
        "principalType=user",
      ]) {
        expect((await list(query)).status, query).toBe(400);
      }
      for (const cursor of ["!!", "W10", "e30.AAAA"]) {
        const res = await list(`cursor=${cursor}`);
        expect(res.status, cursor).toBe(400);
        expect(res.body.error, cursor).toBe("invalid_cursor");
      }
      expect((await call("GET", "", await noPermissions())).status).toBe(403);
    });
  });
});
