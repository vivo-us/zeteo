// @module-tag int
// @module-tag platform
import { serviceCaller } from "../../../../../../../support/callers.js";
import { startV1Routes } from "../../../../../../../support/v1App.js";
import { prisma } from "../../../../../../../../utils/db/prisma.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fetchJson } from "../../../../../../../support/http.js";
import { randomUUID } from "crypto";
import {
  DATA_READ,
  UPLOADS_WRITE,
} from "../../../../../../../../definitions/tereoDeclaration.js";
import {
  createUploadSource,
  csvOf,
  removeUploadSourcesOf,
} from "../../../../../../../support/uploads.js";

describe("POST /v1/sources/:sourceId/tables/:tableId/columns", () => {
  let app: Awaited<ReturnType<typeof startV1Routes>>;
  let ownerId: string;
  let owner: string;
  let outsider: string;
  let sourceId: string;
  let tableId: string;
  let fileTableId: string;

  const url = (id: string) =>
    `${app.url}/v1/sources/${sourceId}/tables/${id}/columns`;
  const column = (name: string) => ({
    name,
    type: "number",
    nullable: true,
    unique: false,
  });

  beforeAll(async () => {
    app = await startV1Routes();
    ({ userId: ownerId, token: owner } = await serviceCaller([
      DATA_READ,
      UPLOADS_WRITE,
    ]));
    outsider = (await serviceCaller([DATA_READ, UPLOADS_WRITE])).token;
    const source = await createUploadSource(
      app.url,
      owner,
      ownerId,
      csvOf(["a"], [["1"]])
    );
    sourceId = source.id;
    fileTableId = source.tables[0]!.id;
    tableId = (
      await fetchJson(
        "POST",
        `${app.url}/v1/sources/${sourceId}/tables`,
        owner,
        {
          kind: "managed",
          name: "deals",
          columns: [],
        }
      )
    ).body.id;
  });
  afterAll(async () => {
    await removeUploadSourcesOf([ownerId]);
    await prisma.source.deleteMany({ where: { createdBy: ownerId } });
    await app.close();
  });

  it("adds a column: 201 with the column", async () => {
    const res = await fetchJson("POST", url(tableId), owner, column("amount"));
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ name: "amount", type: "number" });
  });

  it("is 400 for an invalid column, 403 for a stranger, 409 for a name in use and for a file's table", async () => {
    expect(
      (await fetchJson("POST", url(tableId), owner, { name: "x" })).status
    ).toBe(400);
    expect(
      (await fetchJson("POST", url(tableId), outsider, column("y"))).status
    ).toBe(403);
    const taken = await fetchJson(
      "POST",
      url(tableId),
      owner,
      column("amount")
    );
    expect(taken.status).toBe(409);
    expect(taken.body.error).toBe("name_taken");
    const file = await fetchJson("POST", url(fileTableId), owner, column("z"));
    expect(file.status).toBe(409);
    expect(file.body.error).toBe("not_a_managed_table");
  });

  it("replays with the same Idempotency-Key", async () => {
    const key = randomUUID();
    const send = () =>
      fetch(url(tableId), {
        method: "POST",
        headers: {
          Authorization: `Bearer ${owner}`,
          "Content-Type": "application/json",
          "Idempotency-Key": key,
        },
        body: JSON.stringify(column("keyed")),
      });
    expect((await send()).status).toBe(201);
    const second = await send();
    expect(second.status).toBe(201);
    expect(second.headers.get("Idempotent-Replayed")).toBe("true");
  });
});
