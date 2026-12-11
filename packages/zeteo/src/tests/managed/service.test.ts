// @module-tag int
// @module-tag platform
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createManagedTable } from "../../managed/service.js";
import type { ManagedTableDef } from "../../managed/types.js";
import { auditRows, uniqueSlug } from "../support/sources.js";
import { writerRoleName } from "../../managed/writerRole.js";
import { withTransaction } from "../../utils/transaction.js";
import { withWriter } from "../../managed/writerPool.js";
import type { Caller } from "../../middleware/auth.js";
import { schemaFor } from "../../uploads/storage.js";
import { startV1Routes } from "../support/v1App.js";
import { prisma } from "../../utils/db/prisma.js";
import { randomUUID } from "crypto";
import env from "../../env.js";
import {
  DATA_READ,
  UPLOADS_WRITE,
} from "../../definitions/tereoDeclaration.js";
import {
  createUploadSource,
  transferUploadSource,
} from "../../uploads/service.js";
import {
  stageFile,
  csvOf,
  removeUploadSources,
  removeUploadSourcesOf,
} from "../support/uploads.js";

const ownerId = randomUUID();
const owner: Caller = {
  userId: ownerId,
  organizationId: null,
  permissions: [DATA_READ, UPLOADS_WRITE],
  isServiceAccount: false,
};
const actor = { actorId: ownerId, caller: owner };

const def = (name: string): ManagedTableDef => ({
  name,
  description: "Deals",
  columns: [
    { name: "title", type: "text", nullable: false, unique: true },
    {
      name: "status",
      type: "text",
      nullable: false,
      unique: false,
      default: { value: "open" },
      enum: ["open", "won"],
    },
  ],
});

let app: Awaited<ReturnType<typeof startV1Routes>>;

const newSource = async (): Promise<string> => {
  const staged = await stageFile(ownerId, csvOf(["a"], [["1"]]));
  const view = await createUploadSource(owner, {
    type: "upload",
    stagingId: staged.stagingId,
    name: "Managed host",
    tables: [{ key: "csv", name: "seed" }],
  });
  return view.id;
};

beforeAll(async () => {
  app = await startV1Routes();
});
afterEach(() => removeUploadSourcesOf([ownerId]));
afterAll(async () => {
  await prisma.source.deleteMany({ where: { createdBy: ownerId } });
  await app.close();
});

describe("createManagedTable", () => {
  it("creates the table, its catalogue rows and the owner's write grant", async () => {
    const id = await newSource();
    const table = await createManagedTable(actor, id, def("deals"));
    expect(table.origin).toMatchObject({
      kind: "managed",
      keyStrategy: "identity",
    });
    expect(Number(table.rowCount)).toBe(0);
    expect(table.columns.map((c) => c.name)).toEqual([
      "id",
      "version",
      "created_at",
      "updated_at",
      "title",
      "status",
    ]);
    const idCol = table.columns.find((c) => c.name === "id")!;
    expect(idCol.isPrimaryKey).toBe(true);
    expect(idCol.managed).toMatchObject({ system: true });
    expect(
      (table.origin as { primaryKeyColumnId: string }).primaryKeyColumnId
    ).toBe(idCol.id);
    const status = table.columns.find((c) => c.name === "status")!;
    expect(status.managed).toMatchObject({
      type: "text",
      enumValues: ["open", "won"],
      default: { value: "open" },
      system: false,
    });
    const grant = await prisma.grant.findFirstOrThrow({
      where: { tableId: table.id, principalId: ownerId },
    });
    expect(grant).toMatchObject({
      ownerGrant: true,
      canWrite: true,
      allColumns: true,
    });
  });

  it("records a chosen key with its strategy", async () => {
    const id = await newSource();
    const table = await createManagedTable(actor, id, {
      name: "people",
      primaryKey: "email",
      columns: [
        { name: "email", type: "text", nullable: false, unique: false },
      ],
    });
    const key = table.columns.find((c) => c.name === "email")!;
    expect(key.isPrimaryKey).toBe(true);
    expect(table.origin).toMatchObject({
      kind: "managed",
      keyStrategy: "supplied",
      primaryKeyColumnId: key.id,
    });
  });

  it("the reader can SELECT it and the writer can INSERT but not ALTER it", async () => {
    const id = await newSource();
    await createManagedTable(actor, id, def("deals"));
    const schema = schemaFor(id);
    await withWriter(async (client) => {
      await client.query(
        `INSERT INTO "${schema}"."deals" ("title") VALUES ('a')`
      );
    });
    await expect(
      withWriter((client) =>
        client.query(`ALTER TABLE "${schema}"."deals" ADD COLUMN x int`)
      )
    ).rejects.toThrow();
    const rows = await prisma.$queryRawUnsafe<
      Array<{ status: string; id: bigint }>
    >(`SELECT * FROM "${schema}"."deals"`);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe("open");
    const reader = await prisma.$queryRawUnsafe<Array<{ ok: boolean }>>(
      `SELECT has_table_privilege(${`'${(await import("../../uploads/readerRole.js")).readerRoleName()}'`}, '"${schema}"."deals"', 'SELECT') AS ok`
    );
    expect(reader[0]!.ok).toBe(true);
    expect(writerRoleName()).not.toBe("");
  });

  it("a name taken in the source is 409", async () => {
    const id = await newSource();
    await createManagedTable(actor, id, def("deals"));
    await expect(
      createManagedTable(actor, id, def("deals"))
    ).rejects.toMatchObject({ statusCode: 409 });
    await expect(
      createManagedTable(actor, id, def("seed"))
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it("is 404 managed_tables_not_configured without MANAGED_WRITER_URL", async () => {
    const id = await newSource();
    const url = env.MANAGED_WRITER_URL;
    (env as { MANAGED_WRITER_URL?: string }).MANAGED_WRITER_URL = undefined;
    try {
      await expect(
        createManagedTable(actor, id, def("deals"))
      ).rejects.toMatchObject({
        statusCode: 404,
        code: "managed_tables_not_configured",
      });
    } finally {
      (env as { MANAGED_WRITER_URL?: string }).MANAGED_WRITER_URL = url;
    }
  });

  it("a database source is 409 not_an_upload_source", async () => {
    const row = await prisma.source.create({
      data: {
        slug: uniqueSlug("pg"),
        name: "pg",
        type: "postgres",
        sealedSettings: {},
        schemas: [],
        createdBy: ownerId,
        updatedBy: ownerId,
      },
    });
    await expect(
      createManagedTable(actor, row.id, def("deals"))
    ).rejects.toMatchObject({ statusCode: 409, code: "not_an_upload_source" });
  });

  it("writes an audit entry", async () => {
    const id = await newSource();
    const table = await createManagedTable(actor, id, def("deals"));
    const entries = (await auditRows(id)).filter(
      (e) => e.payload.metadata?.event === "zeteo.managed_table.created"
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]!.payload.metadata).toMatchObject({
      sourceId: id,
      tableId: table.id,
      name: "deals",
    });
  });

  it("transferring the source keeps the owner grant a write grant on managed tables only", async () => {
    const id = await newSource();
    const table = await createManagedTable(actor, id, def("deals"));
    const file = await prisma.sourceTable.findFirstOrThrow({
      where: { sourceId: id, name: "seed" },
    });
    const newOwner = randomUUID();
    await withTransaction((tx) =>
      transferUploadSource(tx, owner, id, {
        userId: newOwner,
        keepAccess: true,
      })
    );
    const grantOn = (tableId: string) =>
      prisma.grant.findFirstOrThrow({
        where: { tableId, principalId: newOwner },
      });
    expect(await grantOn(table.id)).toMatchObject({
      ownerGrant: true,
      canWrite: true,
    });
    expect(await grantOn(file.id)).toMatchObject({
      ownerGrant: true,
      canWrite: false,
    });
    // Owned by someone else now, so afterEach no longer finds it.
    await removeUploadSources([id]);
  });
});
