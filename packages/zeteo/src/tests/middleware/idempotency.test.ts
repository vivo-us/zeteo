// @module-tag int
// @module-tag platform
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { newExportUser, postExport } from "../support/exports.js";
import { BASE_URL, fetchWithHeaders } from "../support/http.js";
import { STAGING_SCHEMA } from "../../uploads/storage.js";
import { grantsWriteToken } from "../support/grants.js";
import { removeSources } from "../support/sources.js";
import { serviceCaller } from "../support/callers.js";
import { startV1Routes } from "../support/v1App.js";
import { prisma } from "../../utils/db/prisma.js";
import { createUser } from "../support/tereo.js";
import { ENGINES } from "../support/engines.js";
import { randomUUID } from "crypto";
import {
  DATA_READ,
  GRANTS_WRITE,
  UPLOADS_WRITE,
} from "../../definitions/tereoDeclaration.js";
import {
  grantTo,
  removeRunsOf,
  runsOf,
  seedQuerySource,
  type SeededSource,
} from "../support/queries.js";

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

// Reads, streams and uploads take a key too (standards 5.13): a repeat gets
// what the first answered, and nothing runs again.
describe("idempotency keys on reads, streams and uploads", () => {
  let source: SeededSource;
  let user: Awaited<ReturnType<typeof newExportUser>>;
  const orders = () => ({
    source: source.slug,
    from: "orders",
    select: ["id", "status"],
    orderBy: [{ id: "asc" }],
  });

  beforeAll(async () => {
    user = await newExportUser();
    source = await seedQuerySource(
      ENGINES[0]!,
      { exportEnabled: true, exportRowCap: 1_000_000 },
      "idem"
    );
    await grantTo(user.principal, source.tables.orders!, "all");
  });
  afterAll(async () => {
    await removeRunsOf([user.id]);
    await removeSources([source.id]);
  });

  it("answers a repeated query with the first answer, running it once", async () => {
    const key = randomUUID();
    const send = () =>
      fetchWithHeaders("POST", `${BASE_URL}/v1/query`, user.token, orders(), {
        "Idempotency-Key": key,
      });
    const first = await send();
    expect(first.status).toBe(200);
    const runs = (await runsOf([user.id])).length;
    const again = await send();
    expect(again.status).toBe(200);
    expect(again.headers.get("idempotent-replayed")).toBe("true");
    expect(again.body).toEqual(first.body);
    expect(await runsOf([user.id])).toHaveLength(runs);
  });

  it("answers a repeated export with the stream it sent, unzipped for a client that takes no gzip", async () => {
    const key = randomUUID();
    const headers = { "Idempotency-Key": key };
    const first = await postExport({
      token: user.token,
      body: orders(),
      acceptEncoding: "gzip",
      headers,
    });
    expect(first.status).toBe(200);
    expect(first.headers["content-encoding"]).toBe("gzip");
    const runs = (await runsOf([user.id])).length;

    const again = await postExport({
      token: user.token,
      body: orders(),
      headers,
    });
    expect(again.status).toBe(200);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect(again.headers["content-encoding"]).toBeUndefined();
    expect(again.headers["x-zeteo-run-id"]).toBe(
      first.headers["x-zeteo-run-id"]
    );
    expect(again.text).toBe(first.text);
    expect(await runsOf([user.id])).toHaveLength(runs);
  });

  it("sends a repeated CSV export's trailers again", async () => {
    const headers = { "Idempotency-Key": randomUUID() };
    const request = {
      token: user.token,
      body: orders(),
      search: "format=csv",
      headers,
    };
    const first = await postExport(request);
    const again = await postExport(request);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect(again.text).toBe(first.text);
    expect(again.trailers["x-zeteo-export-status"]).toBe("complete");
    expect(again.trailers).toEqual(first.trailers);
  });

  it("refuses the key with another export body", async () => {
    const headers = { "Idempotency-Key": randomUUID() };
    await postExport({ token: user.token, body: orders(), headers });
    const other = await postExport({
      token: user.token,
      body: { ...orders(), select: ["id"] },
      headers,
    });
    expect(other.status).toBe(409);
    expect(JSON.parse(other.text).error).toBe("idempotency_key_reused");
  });

  describe("an upload", () => {
    let uploader: { userId: string; token: string };
    const upload = async (content: string, key: string) => {
      // A new form each time, so a new multipart boundary, as a retry would send.
      const form = new FormData();
      form.append("file", new Blob([content]), "data.csv");
      const res = await fetch(`${BASE_URL}/v1/uploads`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${uploader.token}`,
          "Idempotency-Key": key,
        },
        body: form,
      });
      return {
        status: res.status,
        replayed: res.headers.get("idempotent-replayed"),
        body: (await res.json()) as { stagingId?: string; error?: string },
      };
    };

    beforeAll(async () => {
      uploader = await serviceCaller([DATA_READ, UPLOADS_WRITE]);
    });
    afterAll(async () => {
      const rows = await prisma.uploadStaging.findMany({
        where: { ownerId: uploader.userId },
      });
      for (const row of rows) {
        for (const t of row.tables as { stagingTable: string }[]) {
          await prisma.$executeRawUnsafe(
            `DROP TABLE IF EXISTS "${STAGING_SCHEMA}"."${t.stagingTable}"`
          );
        }
      }
      await prisma.uploadStaging.deleteMany({
        where: { ownerId: uploader.userId },
      });
    });

    it("answers a repeat of the same file with the first staging, and refuses another file", async () => {
      const key = randomUUID();
      const first = await upload("item,amount\nrent,1200\n", key);
      expect(first.status).toBe(201);

      const again = await upload("item,amount\nrent,1200\n", key);
      expect(again.status).toBe(201);
      expect(again.replayed).toBe("true");
      expect(again.body.stagingId).toBe(first.body.stagingId);
      expect(
        await prisma.uploadStaging.count({
          where: { ownerId: uploader.userId },
        })
      ).toBe(1);

      const other = await upload("item,amount\nrent,1300\n", key);
      expect(other.status).toBe(409);
      expect(other.body.error).toBe("idempotency_key_reused");
    });
  });
});
