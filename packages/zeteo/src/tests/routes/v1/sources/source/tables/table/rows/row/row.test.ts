// @module-tag int
// @module-tag platform
import { serviceCaller } from "../../../../../../../../support/callers.js";
import { startV1Routes } from "../../../../../../../../support/v1App.js";
import { prisma } from "../../../../../../../../../utils/db/prisma.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  DATA_READ,
  DATA_WRITE,
  UPLOADS_WRITE,
} from "../../../../../../../../../definitions/tereoDeclaration.js";
import {
  createUploadSource,
  csvOf,
  removeUploadSourcesOf,
} from "../../../../../../../../support/uploads.js";
import {
  fetchJson,
  fetchWithHeaders,
} from "../../../../../../../../support/http.js";

describe("/v1/sources/:sourceId/tables/:tableId/rows/:key", () => {
  let app: Awaited<ReturnType<typeof startV1Routes>>;
  let ownerId: string;
  let owner: string;
  let noData: string;
  let sourceId: string;
  let tableId: string;

  const rowsUrl = () =>
    `${app.url}/v1/sources/${sourceId}/tables/${tableId}/rows`;
  /** The row's URL, its key encoded once as a client would. */
  const url = (key: string) => `${rowsUrl()}/${encodeURIComponent(key)}`;

  beforeAll(async () => {
    app = await startV1Routes();
    ({ userId: ownerId, token: owner } = await serviceCaller([
      DATA_READ,
      DATA_WRITE,
      UPLOADS_WRITE,
    ]));
    noData = (await serviceCaller([UPLOADS_WRITE])).token;
    const source = await createUploadSource(
      app.url,
      owner,
      ownerId,
      csvOf(["a"], [["1"]])
    );
    sourceId = source.id;
    tableId = (
      await fetchJson(
        "POST",
        `${app.url}/v1/sources/${sourceId}/tables`,
        owner,
        {
          kind: "managed",
          name: "notes",
          primaryKey: "slug",
          columns: [
            { name: "slug", type: "text", nullable: false, unique: false },
            { name: "body", type: "text", nullable: true, unique: false },
          ],
        }
      )
    ).body.id;
  });
  afterAll(async () => {
    await removeUploadSourcesOf([ownerId]);
    await prisma.source.deleteMany({ where: { createdBy: ownerId } });
    await app.close();
  });

  const insert = async (slug: string) => {
    const res = await fetchJson("POST", rowsUrl(), owner, {
      row: { slug, body: "x" },
    });
    expect(res.status).toBe(201);
  };

  it("reads, updates under If-Match and deletes a row, with ETags of its version", async () => {
    await insert("etag");
    const got = await fetchWithHeaders("GET", url("etag"), owner);
    expect(got.status).toBe(200);
    expect(got.headers.get("etag")).toBe('"v1"');
    expect(got.body).toMatchObject({ slug: "etag", body: "x", version: 1 });

    const patched = await fetchWithHeaders(
      "PATCH",
      url("etag"),
      owner,
      { body: "y" },
      { "If-Match": '"v1"' }
    );
    expect(patched.status).toBe(200);
    expect(patched.headers.get("etag")).toBe('"v2"');
    expect(patched.body).toMatchObject({ body: "y", version: 2 });

    const stale = await fetchJson(
      "PATCH",
      url("etag"),
      owner,
      { body: "z" },
      { "If-Match": '"v1"' }
    );
    expect(stale.status).toBe(412);
    expect(stale.body.error).toBe("precondition_failed");
    expect(
      (
        await fetchJson(
          "PATCH",
          url("etag"),
          owner,
          { body: "z" },
          {
            "If-Match": 'W/"v2"',
          }
        )
      ).status
    ).toBe(412);
    expect(
      (
        await fetchJson(
          "PATCH",
          url("etag"),
          owner,
          { body: "z" },
          {
            "If-Match": "*",
          }
        )
      ).status
    ).toBe(200);

    expect(
      (
        await fetchJson("DELETE", url("etag"), owner, undefined, {
          "If-Match": '"v2"',
        })
      ).status
    ).toBe(412);
    expect(
      (
        await fetchJson("DELETE", url("etag"), owner, undefined, {
          "If-Match": '"v3"',
        })
      ).status
    ).toBe(204);
    expect((await fetchJson("GET", url("etag"), owner)).status).toBe(404);
  });

  it("is 403 without the route's permission", async () => {
    await insert("guarded");
    expect((await fetchJson("GET", url("guarded"), noData)).status).toBe(403);
    const readOnly = (await serviceCaller([DATA_READ])).token;
    expect(
      (await fetchJson("PATCH", url("guarded"), readOnly, { body: "q" })).status
    ).toBe(403);
    expect((await fetchJson("DELETE", url("guarded"), readOnly)).status).toBe(
      403
    );
  });

  // Review focus 1: the key is decoded once, by Express, and never again.
  it("finds keys holding /, %, spaces and Unicode, encoded once", async () => {
    for (const key of ["a/b", "100%", "%41", "with space", "ünï 😀", "a?b#c"]) {
      await insert(key);
      const res = await fetchJson("GET", url(key), owner);
      expect(res.status, key).toBe(200);
      expect(res.body.slug).toBe(key);
    }
    // "%41" encoded once is "%2541"; sent raw it would be "A", another key.
    expect((await fetchJson("GET", `${rowsUrl()}/%41`, owner)).status).toBe(
      404
    );
  });

  it("is 400, never 500, for a key that cannot be decoded", async () => {
    const res = await fetchJson("GET", `${rowsUrl()}/%E0%A4%A`, owner);
    expect(res.status).toBe(400);
  });

  it("is 400 for an empty PATCH body", async () => {
    await insert("empty");
    expect((await fetchJson("PATCH", url("empty"), owner, {})).status).toBe(
      400
    );
  });
});
