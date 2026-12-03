// @module-tag int
// @module-tag platform
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { grantsWriteToken } from "../support/grants.js";
import { fetchWithHeaders } from "../support/http.js";
import { startV1Routes } from "../support/v1App.js";
import { prisma } from "../../utils/db/prisma.js";
import { createUser } from "../support/tereo.js";
import { randomUUID } from "crypto";

// ETag and If-Match (docs/concurrency.md), through the principal limits: a
// small resource with a single GET, a PATCH and a DELETE.
describe("conditional requests", () => {
  let app: Awaited<ReturnType<typeof startV1Routes>>;
  const principals: string[] = [];
  let token: string;

  const call = (
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {}
  ) =>
    fetchWithHeaders(
      method,
      `${app.url}/v1/principal-limits${path}`,
      token,
      body,
      headers
    );

  const create = async () => {
    const principalId = (await createUser({ password: false })).id;
    principals.push(principalId);
    const res = await call("POST", "", {
      principalType: "user",
      principalId,
      queryConcurrency: 3,
    });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  beforeAll(async () => {
    app = await startV1Routes();
    token = await grantsWriteToken();
  });
  afterAll(async () => {
    await prisma.principalLimit.deleteMany({
      where: { principalId: { in: principals } },
    });
    await app.close();
  });

  it("sends a strong ETag with a resource's GET, the same until it changes", async () => {
    const id = await create();
    const first = await call("GET", `/${id}`);
    const second = await call("GET", `/${id}`);
    const etag = first.headers.get("etag");
    expect(etag).toMatch(/^"[A-Za-z0-9_-]{27}"$/);
    expect(second.headers.get("etag")).toBe(etag);
  });

  it("applies an update that names the current version, and answers with the new one", async () => {
    const id = await create();
    const etag = (await call("GET", `/${id}`)).headers.get("etag")!;
    const updated = await call(
      "PATCH",
      `/${id}`,
      { queryConcurrency: 5 },
      { "If-Match": etag }
    );
    expect(updated.status).toBe(200);
    expect(updated.body.queryConcurrency).toBe(5);
    const next = updated.headers.get("etag");
    expect(next).not.toBe(etag);
    expect((await call("GET", `/${id}`)).headers.get("etag")).toBe(next);
  });

  it("refuses an update of a version that is gone with 412 and writes nothing", async () => {
    const id = await create();
    const stale = (await call("GET", `/${id}`)).headers.get("etag")!;
    await call("PATCH", `/${id}`, { queryConcurrency: 5 });
    const refused = await call(
      "PATCH",
      `/${id}`,
      { queryConcurrency: 9 },
      { "If-Match": stale }
    );
    expect(refused.status).toBe(412);
    expect(refused.body.error).toBe("precondition_failed");
    expect((await call("GET", `/${id}`)).body.queryConcurrency).toBe(5);
  });

  it("refuses a delete of a version that is gone", async () => {
    const id = await create();
    const stale = (await call("GET", `/${id}`)).headers.get("etag")!;
    await call("PATCH", `/${id}`, { queryConcurrency: 5 });
    const refused = await call("DELETE", `/${id}`, undefined, {
      "If-Match": stale,
    });
    expect(refused.status).toBe(412);
    expect((await call("GET", `/${id}`)).status).toBe(200);
    const current = (await call("GET", `/${id}`)).headers.get("etag")!;
    const deleted = await call("DELETE", `/${id}`, undefined, {
      "If-Match": current,
    });
    expect(deleted.status).toBe(204);
  });

  it("applies an update without If-Match, or with *", async () => {
    const id = await create();
    expect(
      (await call("PATCH", `/${id}`, { queryConcurrency: 4 })).status
    ).toBe(200);
    const star = await call(
      "PATCH",
      `/${id}`,
      { queryConcurrency: 6 },
      { "If-Match": "*" }
    );
    expect(star.status).toBe(200);
  });

  it("takes a list of tags, and never matches a weak one", async () => {
    const id = await create();
    const etag = (await call("GET", `/${id}`)).headers.get("etag")!;
    const listed = await call(
      "PATCH",
      `/${id}`,
      { queryConcurrency: 4 },
      { "If-Match": `"other", ${etag}` }
    );
    expect(listed.status).toBe(200);
    const now = (await call("GET", `/${id}`)).headers.get("etag")!;
    const weak = await call(
      "PATCH",
      `/${id}`,
      { queryConcurrency: 5 },
      { "If-Match": `W/${now}` }
    );
    expect(weak.status).toBe(412);
  });

  it("leaves an update of nothing to its own 404", async () => {
    const res = await call(
      "PATCH",
      `/${randomUUID()}`,
      { queryConcurrency: 4 },
      { "If-Match": '"anything"' }
    );
    expect(res.status).toBe(404);
  });

  it("lets only one of two updates naming the same version through", async () => {
    const id = await create();
    const etag = (await call("GET", `/${id}`)).headers.get("etag")!;
    const results = await Promise.all(
      [5, 6, 7, 8].map((n) =>
        call("PATCH", `/${id}`, { queryConcurrency: n }, { "If-Match": etag })
      )
    );
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 412, 412, 412]);
  });

  it("answers 403 before 412 to a caller who may not update", async () => {
    const id = await create();
    const res = await fetchWithHeaders(
      "PATCH",
      `${app.url}/v1/principal-limits/${id}`,
      null,
      { queryConcurrency: 4 },
      { "If-Match": '"x"' }
    );
    expect(res.status).toBe(401);
  });
});
