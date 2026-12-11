// @module-tag int
// @module-tag platform
import { auditRows, removeSources } from "../../../support/sources.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startV1Routes } from "../../../support/v1App.js";
import { prisma } from "../../../../utils/db/prisma.js";
import { fetchJson } from "../../../support/http.js";
import { randomUUID } from "crypto";
import {
  columnsOf,
  grantsWriteToken,
  registerSource,
  tableOf,
} from "../../../support/grants.js";

let grantsWriteTok: string;
beforeAll(async () => {
  grantsWriteTok = await grantsWriteToken();
});

describe("grant audit entries", () => {
  let app: Awaited<ReturnType<typeof startV1Routes>>;
  let sourceId: string;
  let table: Awaited<ReturnType<typeof tableOf>>;
  let columns: Awaited<ReturnType<typeof columnsOf>>;

  const call = (method: string, path: string, body?: unknown) =>
    fetchJson(method, `${app.url}/v1/grants${path}`, grantsWriteTok, body);

  beforeAll(async () => {
    app = await startV1Routes();
    sourceId = await registerSource(app.url);
    table = await tableOf(sourceId, "customers");
    columns = await columnsOf(table.id);
  });
  afterAll(async () => {
    await removeSources([sourceId]);
    await app.close();
  });

  it("records one entry for each create, replace and delete", async () => {
    const principalId = randomUUID();
    const base = {
      sourceId: sourceId,
      tableId: table.id,
      principalType: "group",
      principalId: principalId,
    };
    const made = await call("POST", "", {
      principalType: "group",
      principalId: principalId,
      tableId: table.id,
      allColumns: true,
    });
    expect(made.status).toBe(201);
    const id = made.body.id as string;
    expect((await auditRows(id)).map((r) => r.payload)).toEqual([
      expect.objectContaining({
        action: "CREATE",
        entityType: "grant",
        metadata: {
          ...base,
          allColumns: true,
          canWrite: false,
          columnIds: [],
          rowAccess: "unlimited_default",
          rowRule: null,
          rowRuleDescription: null,
          event: "zeteo.grant.created",
        },
      }),
    ]);

    const ids = [columns[1]!.id, columns[0]!.id];
    const replaced = await call("PUT", `/${id}`, {
      rowAccess: "unlimited_default",
      allColumns: false,
      columnIds: ids,
    });
    expect(replaced.status).toBe(200);
    const afterReplace = await auditRows(id);
    expect(afterReplace).toHaveLength(2);
    expect(afterReplace[1]!.payload).toMatchObject({
      action: "UPDATE",
      entityType: "grant",
      metadata: {
        ...base,
        allColumns: false,
        canWrite: false,
        event: "zeteo.grant.updated",
      },
    });
    expect([...afterReplace[1]!.payload.metadata.columnIds].sort()).toEqual(
      [...ids].sort()
    );
    // The grant names who created it and who last changed it.
    expect(made.body.updatedBy).toBe(made.body.createdBy);
    expect(replaced.body.updatedBy).toBe(afterReplace[1]!.payload.userId);

    expect((await call("DELETE", `/${id}`)).status).toBe(204);
    const afterDelete = await auditRows(id);
    expect(afterDelete).toHaveLength(3);
    expect(afterDelete[2]!.payload).toMatchObject({
      action: "DELETE",
      entityType: "grant",
      metadata: {
        ...base,
        allColumns: false,
        canWrite: false,
        event: "zeteo.grant.removed",
      },
    });
    expect([...afterDelete[2]!.payload.metadata.columnIds].sort()).toEqual(
      [...ids].sort()
    );
  });

  it("records nothing for a refused create, replace or delete", async () => {
    const principalId = randomUUID();
    const count = () =>
      prisma.$queryRaw<Array<{ n: bigint }>>`
        SELECT count(*) AS n FROM "core"."core_outbox"
        WHERE payload->'metadata'->>'principalId' = ${principalId}`.then(
        (rows) => Number(rows[0]!.n)
      );

    const refused = await call("POST", "", {
      principalType: "user",
      principalId: principalId,
      tableId: table.id,
      allColumns: false,
      columnIds: [randomUUID()],
    });
    expect(refused.status).toBe(422);
    expect(await count()).toBe(0);

    const made = await call("POST", "", {
      principalType: "user",
      principalId: principalId,
      tableId: table.id,
      allColumns: true,
    });
    expect(made.status).toBe(201);
    expect(await count()).toBe(1);

    const duplicate = await call("POST", "", {
      principalType: "user",
      principalId: principalId,
      tableId: table.id,
      allColumns: true,
    });
    expect(duplicate.status).toBe(409);
    const badReplace = await call("PUT", `/${made.body.id}`, {
      rowAccess: "unlimited_default",
      allColumns: false,
      columnIds: [randomUUID()],
    });
    expect(badReplace.status).toBe(422);
    expect((await call("DELETE", `/${randomUUID()}`)).status).toBe(404);
    expect(await count()).toBe(1);
  });
});
