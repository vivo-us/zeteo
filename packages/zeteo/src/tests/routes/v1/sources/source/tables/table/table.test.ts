// @module-tag int
// @module-tag platform
import { serviceCaller } from "../../../../../../support/callers.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startV1Routes } from "../../../../../../support/v1App.js";
import { insertRows } from "../../../../../../support/managed.js";
import { auditRows } from "../../../../../../support/sources.js";
import { prisma } from "../../../../../../../utils/db/prisma.js";
import { fetchJson } from "../../../../../../support/http.js";
import {
  DATA_READ,
  UPLOADS_WRITE,
} from "../../../../../../../definitions/tereoDeclaration.js";
import {
  createUploadSource,
  csvOf,
  removeUploadSourcesOf,
} from "../../../../../../support/uploads.js";

describe("PATCH /v1/sources/:sourceId/tables/:tableId (managed)", () => {
  let app: Awaited<ReturnType<typeof startV1Routes>>;
  let ownerId: string;
  let owner: string;
  let sourceId: string;
  let tableId: string;
  let fileTableId: string;

  const path = (id: string) => `${app.url}/v1/sources/${sourceId}/tables/${id}`;

  beforeAll(async () => {
    app = await startV1Routes();
    ({ userId: ownerId, token: owner } = await serviceCaller([
      DATA_READ,
      UPLOADS_WRITE,
    ]));
    const source = await createUploadSource(
      app.url,
      owner,
      ownerId,
      csvOf(["a"], [["1"]])
    );
    sourceId = source.id;
    fileTableId = source.tables[0]!.id;
    const made = await fetchJson(
      "POST",
      `${app.url}/v1/sources/${sourceId}/tables`,
      owner,
      {
        kind: "managed",
        name: "deals",
        columns: [
          { name: "title", type: "text", nullable: true, unique: false },
        ],
      }
    );
    tableId = made.body.id;
  });
  afterAll(async () => {
    await removeUploadSourcesOf([ownerId]);
    await prisma.source.deleteMany({ where: { createdBy: ownerId } });
    await app.close();
  });

  it("changes the primary key, refusing one that is not unique with 409 primary_key_invalid", async () => {
    await insertRows(sourceId, "deals", [{ title: "a" }, { title: "a" }]);
    const refused = await fetchJson("PATCH", path(tableId), owner, {
      primaryKey: "title",
    });
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({
      error: "primary_key_invalid",
      count: 2,
      values: ["a"],
    });
    await prisma.$executeRawUnsafe(
      `UPDATE "zu_${sourceId.replace(/-/g, "")}"."deals" SET "title" = "id"::text`
    );
    const res = await fetchJson("PATCH", path(tableId), owner, {
      primaryKey: "title",
    });
    expect(res.status).toBe(200);
    expect(
      res.body.columns.find((c: { name: string }) => c.name === "title")
    ).toMatchObject({ isPrimaryKey: true });
  });

  it("renames the table, with an If-Match from the ETag it read", async () => {
    const got = await fetch(path(tableId), {
      headers: { Authorization: `Bearer ${owner}` },
    });
    const etag = got.headers.get("ETag")!;
    const stale = await fetchJson(
      "PATCH",
      path(tableId),
      owner,
      { name: "opportunities" },
      { "If-Match": '"stale"' }
    );
    expect(stale.status).toBe(412);
    const res = await fetchJson(
      "PATCH",
      path(tableId),
      owner,
      { name: "opportunities" },
      { "If-Match": etag }
    );
    expect(res.status).toBe(200);
    expect(res.body.name).toBe("opportunities");
    const taken = await fetchJson("PATCH", path(tableId), owner, {
      name: "data",
    });
    expect(taken.status).toBe(409);
    expect(taken.body.error).toBe("name_taken");
  });

  it("a columns-only body sets descriptions without a schema change entry", async () => {
    const res = await fetchJson("PATCH", path(tableId), owner, {
      columns: [{ name: "title", description: "Only this" }],
    });
    expect(res.status).toBe(200);
    expect(
      res.body.columns.find((c: { name: string }) => c.name === "title")
        .description
    ).toBe("Only this");
    const entries = (await auditRows(sourceId)).filter(
      (e) => e.payload.metadata?.event === "zeteo.managed_table.updated"
    );
    expect(
      entries.every(
        (e) =>
          (e.payload.metadata as { changed?: string[] }).changed?.length !== 0
      )
    ).toBe(true);
  });

  it("answers 409 not_a_managed_table for a name or key on a file's table", async () => {
    const res = await fetchJson("PATCH", path(fileTableId), owner, {
      name: "other",
    });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("not_a_managed_table");
    const described = await fetchJson("PATCH", path(fileTableId), owner, {
      description: "still works",
    });
    expect(described.status).toBe(200);
  });
});
