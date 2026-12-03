// @module-tag int
// @module-tag platform
import { GRANTS_WRITE } from "../../definitions/tereoDeclaration.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { grantsWriteToken } from "../support/grants.js";
import { serviceCaller } from "../support/callers.js";
import { fetchWithHeaders } from "../support/http.js";
import { startV1Routes } from "../support/v1App.js";
import { prisma } from "../../utils/db/prisma.js";
import { createUser } from "../support/tereo.js";
import { randomUUID } from "crypto";

// Idempotency-Key (docs/concurrency.md), through POST /v1/principal-limits:
// a create that would be a 409 the second time without a key.
describe("idempotency keys", () => {
  let app: Awaited<ReturnType<typeof startV1Routes>>;
  const principals: string[] = [];
  let token: string;

  const post = (
    body: unknown,
    key: string | undefined,
    as: string | null | undefined = token
  ) =>
    fetchWithHeaders(
      "POST",
      `${app.url}/v1/principal-limits`,
      as,
      body,
      key === undefined ? {} : { "Idempotency-Key": key }
    );

  const limit = async () => {
    const principalId = (await createUser({ password: false })).id;
    principals.push(principalId);
    return { principalType: "user", principalId, queryConcurrency: 3 };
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

  it("runs a request without a key as usual", async () => {
    const body = await limit();
    expect((await post(body, undefined)).status).toBe(201);
    expect((await post(body, undefined)).status).toBe(409);
  });

  it("answers a repeat with the first response, marked as replayed, and runs once", async () => {
    const body = await limit();
    const key = randomUUID();
    const first = await post(body, key);
    const second = await post(body, key);
    expect(first.status).toBe(201);
    expect(first.headers.get("idempotent-replayed")).toBeNull();
    expect(second.status).toBe(201);
    expect(second.headers.get("idempotent-replayed")).toBe("true");
    expect(second.body).toEqual(first.body);
    expect(second.headers.get("content-type")).toBe(
      first.headers.get("content-type")
    );
    expect(
      await prisma.principalLimit.count({
        where: { principalId: body.principalId },
      })
    ).toBe(1);
  });

  it("replays a 4xx the first request earned", async () => {
    const body = { ...(await limit()), queryConcurrency: -1 };
    const key = randomUUID();
    const first = await post(body, key);
    const second = await post(body, key);
    expect(first.status).toBe(400);
    expect(second.status).toBe(400);
    expect(second.headers.get("idempotent-replayed")).toBe("true");
  });

  it("refuses the same key with another body with 409 idempotency_key_reused", async () => {
    const key = randomUUID();
    await post(await limit(), key);
    const other = await post(await limit(), key);
    expect(other.status).toBe(409);
    expect(other.body.error).toBe("idempotency_key_reused");
  });

  it("keeps keys apart per caller", async () => {
    const key = randomUUID();
    const a = await post(await limit(), key);
    const b = await post(
      await limit(),
      key,
      (await serviceCaller([GRANTS_WRITE])).token
    );
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.headers.get("idempotent-replayed")).toBeNull();
  });

  it("does not keep a conflict: a retry with the key runs again", async () => {
    const body = await limit();
    await post(body, undefined);
    const key = randomUUID();
    expect((await post(body, key)).status).toBe(409);
    await prisma.principalLimit.deleteMany({
      where: { principalId: body.principalId },
    });
    const retry = await post(body, key);
    expect(retry.status).toBe(201);
    expect(retry.headers.get("idempotent-replayed")).toBeNull();
  });

  it("answers 409 idempotency_key_in_progress to a repeat while the first runs", async () => {
    const body = await limit();
    const key = randomUUID();
    const results = await Promise.all([post(body, key), post(body, key)]);
    const statuses = results.map((r) => r.status).sort();
    // One runs; the other either met its claim or, once it was kept, its result.
    expect(statuses[0]).toBe(201);
    const second = results.find(
      (r) => r.status !== 201 || r.headers.get("idempotent-replayed")
    )!;
    expect(
      second.status === 409
        ? second.body.error
        : second.headers.get("idempotent-replayed")
    ).toMatch(/idempotency_key_in_progress|true/);
    expect(
      await prisma.principalLimit.count({
        where: { principalId: body.principalId },
      })
    ).toBe(1);
  });

  it("refuses a key that is not 1 to 255 visible characters", async () => {
    for (const key of ["", "a b", "é", "x".repeat(256)]) {
      const res = await post(await limit(), key);
      expect(res.status, JSON.stringify(key)).toBe(400);
      expect(res.body.error).toBe("invalid_idempotency_key");
    }
  });

  it("does not look at a key before the caller is known", async () => {
    const res = await post(await limit(), randomUUID(), null);
    expect(res.status).toBe(401);
  });
});
