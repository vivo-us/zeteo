// @module-tag int
// @module-tag platform
import { serviceCaller } from "../../../../../../../support/callers.js";
import { startV1Routes } from "../../../../../../../support/v1App.js";
import { selectAll } from "../../../../../../../support/managed.js";
import { prisma } from "../../../../../../../../utils/db/prisma.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "crypto";
import {
  DATA_READ,
  DATA_WRITE,
  UPLOADS_WRITE,
} from "../../../../../../../../definitions/tereoDeclaration.js";
import {
  createUploadSource,
  csvOf,
  removeUploadSourcesOf,
} from "../../../../../../../support/uploads.js";
import {
  fetchJson,
  fetchWithHeaders,
} from "../../../../../../../support/http.js";

describe("POST /v1/sources/:sourceId/tables/:tableId/rows", () => {
  let app: Awaited<ReturnType<typeof startV1Routes>>;
  let ownerId: string;
  let owner: string;
  let readOnly: string;
  let sourceId: string;
  let tableId: string;
  let fileTableId: string;

  const url = (id = tableId, source = sourceId) =>
    `${app.url}/v1/sources/${source}/tables/${id}/rows`;

  beforeAll(async () => {
    app = await startV1Routes();
    ({ userId: ownerId, token: owner } = await serviceCaller([
      DATA_READ,
      DATA_WRITE,
      UPLOADS_WRITE,
    ]));
    readOnly = (await serviceCaller([DATA_READ, UPLOADS_WRITE])).token;
    const source = await createUploadSource(
      app.url,
      owner,
      ownerId,
      csvOf(["a"], [["1"]])
    );
    sourceId = source.id;
    fileTableId = source.tables[0]!.id;
    const created = await fetchJson(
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
    );
    expect(created.status).toBe(201);
    tableId = created.body.id;
  });
  afterAll(async () => {
    await removeUploadSourcesOf([ownerId]);
    await prisma.source.deleteMany({ where: { createdBy: ownerId } });
    await app.close();
  });

  it("inserts one row: 201 with { row }", async () => {
    const res = await fetchJson("POST", url(), owner, {
      row: { slug: "one", body: "x" },
    });
    expect(res.status).toBe(201);
    expect(res.body.row).toMatchObject({ slug: "one", body: "x", version: 1 });
  });

  it("inserts a batch: 201 with { rows }", async () => {
    const res = await fetchJson("POST", url(), owner, {
      rows: [{ slug: "b1" }, { slug: "b2" }],
    });
    expect(res.status).toBe(201);
    expect(res.body.rows.map((r: { slug: string }) => r.slug)).toEqual([
      "b1",
      "b2",
    ]);
  });

  it("is 400 for a body with neither, both, or an empty batch", async () => {
    for (const body of [{}, { row: {}, rows: [{}] }, { rows: [] }, []]) {
      expect((await fetchJson("POST", url(), owner, body)).status).toBe(400);
    }
  });

  it("is 403 without zeteo.data.write", async () => {
    const res = await fetchJson("POST", url(), readOnly, {
      row: { slug: "z" },
    });
    expect(res.status).toBe(403);
  });

  it("replays a request with the same Idempotency-Key, inserting once", async () => {
    const key = randomUUID();
    const send = () =>
      fetchWithHeaders(
        "POST",
        url(),
        owner,
        { row: { slug: "idem" } },
        { "Idempotency-Key": key }
      );
    const first = await send();
    const second = await send();
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.headers.get("idempotent-replayed")).toBe("true");
    expect(second.body).toEqual(first.body);
    const rows = await selectAll(sourceId, "notes");
    expect(rows.filter((r) => r.slug === "idem")).toHaveLength(1);
  });

  it("is 409 table_not_writable for a file's table", async () => {
    const res = await fetchJson("POST", url(fileTableId), owner, {
      row: { a: "2" },
    });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("table_not_writable");
  });

  it("is 404 for a table of no grant and for an unknown table", async () => {
    const stranger = (await serviceCaller([DATA_READ, DATA_WRITE])).token;
    for (const [token, id] of [
      [stranger, tableId],
      [owner, randomUUID()],
    ] as const) {
      const res = await fetchJson("POST", url(id), token, {
        row: { slug: "s" },
      });
      expect(res.status).toBe(404);
      expect(res.body.error).toBe("not_found_or_not_accessible");
    }
  });

  // Review focus 5.
  it("is 404 once the source is archived", async () => {
    const other = await createUploadSource(
      app.url,
      owner,
      ownerId,
      csvOf(["a"], [["1"]]),
      { name: "Archived" }
    );
    const t = await fetchJson(
      "POST",
      `${app.url}/v1/sources/${other.id}/tables`,
      owner,
      { kind: "managed", name: "t", columns: [] }
    );
    expect(
      (await fetchJson("POST", url(t.body.id, other.id), owner, { row: {} }))
        .status
    ).toBe(201);
    await prisma.source.update({
      where: { id: other.id },
      data: { archivedAt: new Date(), archivedBy: ownerId },
    });
    expect(
      (await fetchJson("POST", url(t.body.id, other.id), owner, { row: {} }))
        .status
    ).toBe(404);
  });
});
