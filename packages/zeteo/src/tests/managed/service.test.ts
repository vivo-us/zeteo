// @module-tag int
// @module-tag platform
import { insertRows, newManagedTable, selectAll } from "../support/managed.js";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { isUniqueConstraintError } from "../../utils/prismaErrors.js";
import type { ManagedTableDef } from "../../managed/types.js";
import { auditRows, uniqueSlug } from "../support/sources.js";
import { writerRoleName } from "../../managed/writerRole.js";
import { withTransaction } from "../../utils/transaction.js";
import { saveMergedTable } from "../../uploads/merged.js";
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
  addManagedColumn,
  changeManagedColumn,
  changeManagedTable,
  createManagedTable,
  dropManagedColumn,
} from "../../managed/service.js";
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
    // Written row by row, never loaded.
    expect(table.lastSyncedAt).toBeNull();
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
    // The previous owner keeps read access only.
    expect(
      await prisma.grant.findFirstOrThrow({
        where: { tableId: table.id, principalId: ownerId },
      })
    ).toMatchObject({ ownerGrant: false, canWrite: false, allColumns: true });
    // Owned by someone else now, so afterEach no longer finds it.
    await removeUploadSources([id]);
  });
});

const dealsDef = (name = "deals"): ManagedTableDef => ({
  name,
  columns: [
    { name: "title", type: "text", nullable: false, unique: true },
    {
      name: "status",
      type: "text",
      nullable: true,
      unique: false,
      enum: ["open", "won", "lost"],
    },
    { name: "amount", type: "number", nullable: true, unique: false },
  ],
});

const columnOf = async (tableId: string, name: string) =>
  prisma.sourceColumn.findFirstOrThrow({ where: { tableId, name } });

const constraintNames = async (sourceId: string, table: string) =>
  (
    await prisma.$queryRawUnsafe<Array<{ conname: string }>>(
      `SELECT conname FROM pg_constraint WHERE contype IN ('p', 'u', 'c') AND conrelid = '"${schemaFor(sourceId)}"."${table}"'::regclass ORDER BY 1`
    )
  ).map((r) => r.conname);

describe("changeManagedTable", () => {
  it("renames the table and its named constraints, and a later enum change still works", async () => {
    const { sourceId, tableId } = await newManagedTable(owner, dealsDef());
    await insertRows(sourceId, "deals", [{ title: "a", status: "open" }]);
    const renamed = await changeManagedTable(actor, sourceId, tableId, {
      name: "opportunities",
      description: "All of them",
    });
    expect(renamed).toMatchObject({
      name: "opportunities",
      description: "All of them",
    });
    expect(await constraintNames(sourceId, "opportunities")).toEqual([
      "opportunities_pkey",
      "opportunities_status_enum",
      "opportunities_title_key",
    ]);
    const status = await columnOf(tableId, "status");
    await changeManagedColumn(actor, sourceId, tableId, status.id, {
      enum: ["open", "won", "lost", "stalled"],
    });
    expect(
      (await selectAll(sourceId, "opportunities")).map((r) => r.title)
    ).toEqual(["a"]);
  });

  it("is name_taken for a table of the source", async () => {
    const { sourceId, tableId } = await newManagedTable(owner, dealsDef());
    await expect(
      changeManagedTable(actor, sourceId, tableId, { name: "seed" })
    ).rejects.toMatchObject({ statusCode: 409, code: "name_taken" });
  });

  it("chooses another column as the primary key, and back to id", async () => {
    const { sourceId, tableId } = await newManagedTable(owner, dealsDef());
    await insertRows(sourceId, "deals", [{ title: "a" }, { title: "b" }]);
    const table = await changeManagedTable(actor, sourceId, tableId, {
      primaryKey: "title",
    });
    const title = table.columns.find((c) => c.name === "title")!;
    const id = table.columns.find((c) => c.name === "id")!;
    expect(table.origin).toMatchObject({
      kind: "managed",
      primaryKeyColumnId: title.id,
      keyStrategy: "supplied",
    });
    expect(title).toMatchObject({ isPrimaryKey: true, nullable: false });
    expect(id.isPrimaryKey).toBe(false);
    expect(id.managed).toMatchObject({ unique: true });
    const back = await changeManagedTable(actor, sourceId, tableId, {
      primaryKey: "id",
    });
    expect(back.origin).toMatchObject({
      primaryKeyColumnId: id.id,
      keyStrategy: "identity",
    });
  });

  it("a non-unique column leaving the key for id stays unique in the database", async () => {
    const { sourceId, tableId } = await newManagedTable(owner, {
      name: "deals",
      primaryKey: "code",
      columns: [{ name: "code", type: "text", nullable: false, unique: false }],
    });
    await insertRows(sourceId, "deals", [{ code: "a" }]);
    const back = await changeManagedTable(actor, sourceId, tableId, {
      primaryKey: "id",
    });
    expect(back.columns.find((c) => c.name === "code")!.managed).toMatchObject({
      unique: true,
    });
    const dup: unknown = await insertRows(sourceId, "deals", [
      { code: "a" },
    ]).catch((err: unknown) => err);
    expect(isUniqueConstraintError(dup)).toBe(true);
  });

  it("an identity key column leaving the key becomes a plain unique number column, values kept", async () => {
    const { sourceId, tableId } = await newManagedTable(owner, {
      name: "tickets",
      primaryKey: "n",
      keyStrategy: "identity",
      columns: [
        { name: "n", type: "number", nullable: false, unique: false },
        { name: "title", type: "text", nullable: true, unique: true },
      ],
    });
    await insertRows(sourceId, "tickets", [{ title: "a" }, { title: "b" }]);
    const moved = await changeManagedTable(actor, sourceId, tableId, {
      primaryKey: "title",
    });
    const n = moved.columns.find((c) => c.name === "n")!;
    expect(n).toMatchObject({ isPrimaryKey: false, nativeType: "numeric" });
    expect(n.managed).toMatchObject({ type: "number", unique: true });
    const [physical] = await prisma.$queryRawUnsafe<
      { is_identity: string; data_type: string }[]
    >(
      `SELECT is_identity, data_type FROM information_schema.columns WHERE table_schema = '${schemaFor(sourceId)}' AND table_name = 'tickets' AND column_name = 'n'`
    );
    expect(physical).toEqual({ is_identity: "NO", data_type: "numeric" });
    expect(
      (await selectAll(sourceId, "tickets")).map((r) => [Number(r.n), r.title])
    ).toEqual([
      [1, "a"],
      [2, "b"],
    ]);
    // The writer now supplies it, as any number column.
    await withWriter((client) =>
      client.query(
        `INSERT INTO "${schemaFor(sourceId)}"."tickets" (n, title) VALUES (7, 'c')`
      )
    );
    const dup: unknown = await insertRows(sourceId, "tickets", [
      { n: 7, title: "d" },
    ]).catch((err: unknown) => err);
    expect(isUniqueConstraintError(dup)).toBe(true);
  });
});

describe("addManagedColumn", () => {
  it("adds a column; a default fills the existing rows", async () => {
    const { sourceId, tableId } = await newManagedTable(owner, dealsDef());
    await insertRows(sourceId, "deals", [{ title: "a" }, { title: "b" }]);
    const column = await addManagedColumn(actor, sourceId, tableId, {
      name: "region",
      type: "text",
      nullable: false,
      unique: false,
      default: { value: "emea" },
    });
    expect(column).toMatchObject({
      name: "region",
      type: "text",
      nullable: false,
      position: 8,
    });
    expect(column.managed).toMatchObject({ default: { value: "emea" } });
    expect((await selectAll(sourceId, "deals")).map((r) => r.region)).toEqual([
      "emea",
      "emea",
    ]);
  });

  it("a dropped column's name can be used again, as a new column", async () => {
    const { sourceId, tableId } = await newManagedTable(owner, dealsDef());
    const amount = await columnOf(tableId, "amount");
    await dropManagedColumn(actor, sourceId, tableId, amount.id);
    const again = await addManagedColumn(actor, sourceId, tableId, {
      name: "amount",
      type: "text",
      nullable: true,
      unique: false,
    });
    expect(again.id).not.toBe(amount.id);
    const old = await prisma.sourceColumn.findUniqueOrThrow({
      where: { id: amount.id },
    });
    expect(old.missingSince).not.toBeNull();
    expect(old.name).not.toBe("amount");
  });
});

describe("dropManagedColumn", () => {
  it("marks the catalogue row missing, keeps its grants and drops the physical column", async () => {
    const { sourceId, tableId } = await newManagedTable(owner, dealsDef());
    const amount = await columnOf(tableId, "amount");
    await dropManagedColumn(actor, sourceId, tableId, amount.id);
    const row = await prisma.sourceColumn.findUniqueOrThrow({
      where: { id: amount.id },
    });
    expect(row.missingSince).not.toBeNull();
    const physical = await prisma.$queryRawUnsafe<
      Array<{ column_name: string }>
    >(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = '${schemaFor(sourceId)}' AND table_name = 'deals'`
    );
    expect(physical.map((c) => c.column_name)).not.toContain("amount");
  });
});

describe("changeManagedColumn", () => {
  it("retypes keeping the column id and its grants, and text keeps empty strings", async () => {
    const { sourceId, tableId } = await newManagedTable(owner, dealsDef());
    await insertRows(sourceId, "deals", [
      { title: "a", amount: 10 },
      { title: "b", amount: 2.5 },
    ]);
    const amount = await columnOf(tableId, "amount");
    const { column } = await changeManagedColumn(
      actor,
      sourceId,
      tableId,
      amount.id,
      { type: "text" }
    );
    expect(column).toMatchObject({ id: amount.id, type: "text" });
    expect((await selectAll(sourceId, "deals")).map((r) => r.amount)).toEqual([
      "10",
      "2.5",
    ]);
    await prisma.$executeRawUnsafe(
      `UPDATE "${schemaFor(sourceId)}"."deals" SET "amount" = '' WHERE "title" = 'a'`
    );
    await changeManagedColumn(actor, sourceId, tableId, amount.id, {
      type: "text",
      description: "same type",
    });
    const title = await columnOf(tableId, "title");
    // a retype of the empty string to text through another type keeps it
    await changeManagedColumn(actor, sourceId, tableId, title.id, {
      description: "x",
    });
    expect((await selectAll(sourceId, "deals"))[0]!.amount).toBe("");
    const grant = await prisma.grant.findFirstOrThrow({ where: { tableId } });
    expect(grant.allColumns).toBe(true);
  });

  it("retypes a text column to uuid with its format check, and renames a column with its constraints", async () => {
    const { sourceId, tableId } = await newManagedTable(owner, dealsDef());
    await insertRows(sourceId, "deals", [
      { title: "11111111-1111-4111-8111-111111111111" },
    ]);
    const title = await columnOf(tableId, "title");
    await changeManagedColumn(actor, sourceId, tableId, title.id, {
      type: "uuid",
      name: "ref",
    });
    expect(await constraintNames(sourceId, "deals")).toEqual([
      "deals_pkey",
      "deals_ref_key",
      "deals_ref_uuid",
      "deals_status_enum",
    ]);
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO "${schemaFor(sourceId)}"."deals" ("ref") VALUES ('nope')`
      )
    ).rejects.toThrow();
  });

  it("enumRenames rewrites the rows in the same transaction", async () => {
    const { sourceId, tableId } = await newManagedTable(owner, dealsDef());
    await insertRows(sourceId, "deals", [
      { title: "a", status: "open" },
      { title: "b", status: "won" },
      { title: "c", status: "won" },
    ]);
    const status = await columnOf(tableId, "status");
    const { column } = await changeManagedColumn(
      actor,
      sourceId,
      tableId,
      status.id,
      {
        enum: ["new", "won", "lost"],
        enumRenames: { open: "new" },
      }
    );
    expect(column.managed).toMatchObject({
      enumValues: ["new", "won", "lost"],
    });
    const rows = await selectAll(sourceId, "deals", "title");
    expect(rows.map((r) => r.status)).toEqual(["new", "won", "won"]);
    expect(rows[0]!.version).toBe(2);
    expect(rows[1]!.version).toBe(1);
  });

  it("makes a column non-null and unique when the rows allow it, and writes audit entries", async () => {
    const { sourceId, tableId } = await newManagedTable(owner, dealsDef());
    await insertRows(sourceId, "deals", [
      { title: "a", amount: 1 },
      { title: "b", amount: 2 },
    ]);
    const amount = await columnOf(tableId, "amount");
    const { column } = await changeManagedColumn(
      actor,
      sourceId,
      tableId,
      amount.id,
      { nullable: false, unique: true, default: { value: 0 } }
    );
    expect(column).toMatchObject({ nullable: false });
    expect(column.managed).toMatchObject({
      unique: true,
      default: { value: 0 },
    });
    const events = (await auditRows(sourceId)).map(
      (e) => e.payload.metadata?.event
    );
    expect(events).toContain("zeteo.managed_column.updated");
  });

  it("a change inside a merged table's member keeps the merged view working", async () => {
    const a = await newManagedTable(owner, dealsDef("deals_a"));
    const sourceId = a.sourceId;
    const b = await createManagedTable(actor, sourceId, dealsDef("deals_b"));
    await insertRows(sourceId, "deals_a", [{ title: "a1" }]);
    await insertRows(sourceId, "deals_b", [{ title: "b1" }]);
    await saveMergedTable(owner, sourceId, {
      name: "all_deals",
      labelColumn: "which",
      members: [
        { tableId: a.tableId, label: "a" },
        { tableId: b.id, label: "b" },
      ],
      columns: [
        { name: "title", fromName: "title", include: true },
        { name: "amount", fromName: "amount", include: true },
      ],
    });
    const amount = await columnOf(a.tableId, "amount");
    await changeManagedColumn(actor, sourceId, a.tableId, amount.id, {
      name: "total",
    });
    await addManagedColumn(actor, sourceId, a.tableId, {
      name: "extra",
      type: "text",
      nullable: true,
      unique: false,
    });
    const rows = await selectAll(sourceId, "all_deals", "title");
    expect(rows.map((r) => r.title)).toEqual(["a1", "b1"]);
  });
});
