import { OPERATIONS, NOT_KEYED, type OperationId } from "../operations.js";
import { useStubbedClient } from "./support/callContext.js";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const SPEC = readFileSync(
  new URL("../../../zeteo/openapi/bundled-openapi.yaml", import.meta.url),
  "utf8"
);

const ID = "11111111-1111-4111-8111-111111111111";
const ID2 = "22222222-2222-4222-8222-222222222222";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The spec's operations by id, with whether each names a header parameter. */
const specOperations = () => {
  const out = new Map<
    string,
    { method: string; idempotencyKey: boolean; ifMatch: boolean }
  >();
  let current:
    { method: string; idempotencyKey: boolean; ifMatch: boolean } | undefined;
  let inPaths = false;
  for (const line of SPEC.split("\n")) {
    if (/^\S/.test(line)) inPaths = line === "paths:";
    if (!inPaths) continue;
    if (/^ {2}\/\S*:$/.test(line)) current = undefined;
    const m = /^ {4}(get|post|put|patch|delete):$/.exec(line);
    if (m) {
      current = { method: m[1], idempotencyKey: false, ifMatch: false };
      continue;
    }
    const id = /^ {6}operationId: (\w+)$/.exec(line);
    if (id && current) out.set(id[1], current);
    if (current && line.includes("IdempotencyKeyParam")) {
      current.idempotencyKey = true;
    }
    if (current && line.includes("IfMatchParam")) current.ifMatch = true;
  }
  return out;
};

describe("idempotency keys and If-Match in the SDK", () => {
  it("keys every POST the API description gives a key, and no other", () => {
    const keyedInSpec = [...specOperations()]
      .filter(([, op]) => op.method === "post" && op.idempotencyKey)
      .map(([id]) => id)
      .sort();
    const keyedHere = (Object.keys(OPERATIONS) as OperationId[])
      .filter((id) => OPERATIONS[id].method === "POST" && !NOT_KEYED.has(id))
      .sort();
    expect(keyedHere).toEqual(keyedInSpec);
  });

  describe("on the wire", () => {
    const t = useStubbedClient();

    it("sends a fresh Idempotency-Key with each POST that changes something", async () => {
      t.stub.respond(() => ({ status: 201, body: { id: ID } }));
      await t.client.dashboards.create({ name: "a" });
      await t.client.dashboards.create({ name: "a" });
      const [a, b] = t.stub.requests.map((r) => r.headers["idempotency-key"]);
      expect(a).toMatch(UUID);
      expect(b).toMatch(UUID);
      expect(a).not.toBe(b);
    });

    it("sends one with a POST that only reads, so a repeat is answered as the first", async () => {
      t.stub.respond(() => ({ body: { columns: [], rows: [] } }));
      await t.client.query.run({ source: "s", from: "t", select: ["id"] });
      await t.client.savedQueries.run(ID);
      for (const request of t.stub.requests) {
        expect(request.headers["idempotency-key"]).toMatch(UUID);
      }
    });

    it("sends none with a GET, PATCH or DELETE", async () => {
      t.stub.respond(() => ({ body: { id: ID } }));
      await t.client.dashboards.get(ID);
      await t.client.dashboards.update(ID, { name: "n" });
      await t.client.dashboards.delete(ID);
      expect(t.stub.requests.map((r) => r.headers["idempotency-key"])).toEqual([
        undefined,
        undefined,
        undefined,
      ]);
    });

    it("repeats a create after a 5xx with the same key, so it runs once", async () => {
      let calls = 0;
      t.stub.respond(() => {
        calls += 1;
        return calls === 1
          ? { status: 500, body: { error: "boom" } }
          : { status: 201, body: { id: ID } };
      });
      await t.client.dashboards.create({ name: "a" });
      expect(t.stub.requests).toHaveLength(2);
      expect(t.stub.requests[0].headers["idempotency-key"]).toMatch(UUID);
      expect(t.stub.requests[1].headers["idempotency-key"]).toBe(
        t.stub.requests[0].headers["idempotency-key"]
      );
    });

    it("returns a resource with its ETag as version", async () => {
      t.stub.respond(() => ({
        headers: { etag: '"abc"' },
        body: { id: ID, name: "n" },
      }));
      expect(await t.client.dashboards.get(ID)).toEqual({
        id: ID,
        name: "n",
        version: '"abc"',
      });
    });

    it("sends the version it is given as If-Match, and none otherwise", async () => {
      t.stub.respond(() => ({
        headers: { etag: '"next"' },
        body: { id: ID, name: "n" },
      }));
      const updated = await t.client.dashboards.update(
        ID,
        { name: "n" },
        { ifMatch: '"abc"' }
      );
      await t.client.dashboards.update(ID, { name: "n" });
      await t.client.dashboards.delete(ID, { ifMatch: '"abc"' });
      await t.client.dashboards.updatePanel(
        ID,
        ID2,
        { title: "t" },
        { ifMatch: '"abc"' }
      );
      expect(updated.version).toBe('"next"');
      expect(t.stub.requests.map((r) => r.headers["if-match"])).toEqual([
        '"abc"',
        undefined,
        '"abc"',
        '"abc"',
      ]);
    });
  });

  describe("modify", () => {
    const t = useStubbedClient();
    const stale = {
      status: 412,
      body: { error: "precondition_failed", error_description: "changed" },
    };

    it("reads, changes under the version read and returns the result", async () => {
      t.stub.respond((req) =>
        req.method === "GET"
          ? { headers: { etag: '"v1"' }, body: { id: ID, name: "old" } }
          : { headers: { etag: '"v2"' }, body: { id: ID, name: "new" } }
      );
      const result = await t.client.dashboards.modify(ID, (d) => ({
        name: `${d.name}!`,
      }));
      expect(result).toEqual({ id: ID, name: "new", version: '"v2"' });
      expect(t.stub.requests[1]).toMatchObject({
        method: "PATCH",
        body: { name: "old!" },
      });
      expect(t.stub.requests[1].headers["if-match"]).toBe('"v1"');
    });

    it("reads again and changes again after a 412", async () => {
      let writes = 0;
      let reads = 0;
      t.stub.respond((req) => {
        if (req.method === "GET") {
          reads += 1;
          return {
            headers: { etag: `"v${reads}"` },
            body: { id: ID, name: `n${reads}` },
          };
        }
        writes += 1;
        return writes === 1
          ? stale
          : { headers: { etag: '"done"' }, body: { id: ID, name: "x" } };
      });
      const seen: string[] = [];
      await t.client.dashboards.modify(ID, (d) => {
        seen.push(d.name);
        return { name: `${d.name}!` };
      });
      expect(seen).toEqual(["n1", "n2"]);
      const patches = t.stub.requests.filter((r) => r.method === "PATCH");
      expect(patches.map((r) => r.headers["if-match"])).toEqual([
        '"v1"',
        '"v2"',
      ]);
    });

    it("throws the 412 once its attempts are used", async () => {
      t.stub.respond((req) =>
        req.method === "GET"
          ? { headers: { etag: '"v"' }, body: { id: ID, name: "n" } }
          : stale
      );
      await expect(
        t.client.dashboards.modify(ID, () => ({ name: "x" }), { attempts: 2 })
      ).rejects.toMatchObject({ status: 412, code: "precondition_failed" });
      expect(t.stub.requests.filter((r) => r.method === "PATCH")).toHaveLength(
        2
      );
    });

    it("writes nothing when the change is none", async () => {
      t.stub.respond(() => ({
        headers: { etag: '"v"' },
        body: { id: ID, name: "n" },
      }));
      const result = await t.client.dashboards.modify(ID, () => null);
      expect(result.version).toBe('"v"');
      expect(t.stub.requests).toHaveLength(1);
    });

    it("throws not_found for a resource that is not there, and other errors at once", async () => {
      t.stub.respond(() => ({ status: 404, body: { error: "not_found" } }));
      await expect(
        t.client.dashboards.modify(ID, () => ({ name: "x" }))
      ).rejects.toMatchObject({ status: 404, code: "not_found" });
      t.stub.respond((req) =>
        req.method === "GET"
          ? { headers: { etag: '"v"' }, body: { id: ID } }
          : { status: 400, body: { error: "invalid_request" } }
      );
      await expect(
        t.client.dashboards.modify(ID, () => ({ name: "x" }))
      ).rejects.toMatchObject({ status: 400 });
    });

    it("is there for each resource whose GET sends an ETag", () => {
      const c = t.client;
      for (const fn of [
        c.sources.modify,
        c.sources.tables.modify,
        c.grants.modify,
        c.principalLimits.modify,
        c.savedQueries.modify,
        c.savedPanels.modify,
        c.dashboards.modify,
        c.measures.modify,
        c.metrics.modify,
        c.calendar.modify,
      ]) {
        expect(typeof fn).toBe("function");
      }
    });
  });
});
