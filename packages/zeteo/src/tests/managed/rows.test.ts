// @module-tag int
// @module-tag platform
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createRelation } from "../../managed/foreignKeys.js";
import { removeUploadSourcesOf } from "../support/uploads.js";
import type { ManagedTableDef } from "../../managed/types.js";
import { schemaFor } from "../../uploads/storage.js";
import { startV1Routes } from "../support/v1App.js";
import { prisma } from "../../utils/db/prisma.js";
import { AppError } from "../../utils/errors.js";
import { randomUUID } from "crypto";
import {
  createManagedTable,
  dropManagedColumn,
} from "../../managed/service.js";
import {
  deleteRow,
  getRow,
  insertRows,
  updateRow,
} from "../../managed/rows.js";
import {
  callerOf,
  columnIdOf,
  grantOn,
  newUploadSource,
  selectAll,
  writerCaller,
} from "../support/managed.js";

const ownerId = randomUUID();
const owner = callerOf(ownerId);
const actor = { actorId: ownerId, caller: owner };

const items: ManagedTableDef = {
  name: "items",
  primaryKey: "code",
  columns: [
    { name: "code", type: "text", nullable: false, unique: false },
    { name: "label", type: "text", nullable: false, unique: false },
    { name: "qty", type: "number", nullable: true, unique: false },
    {
      name: "status",
      type: "text",
      nullable: false,
      unique: false,
      enum: ["open", "closed"],
      default: { value: "open" },
    },
    { name: "due", type: "date", nullable: true, unique: false },
    { name: "gone", type: "text", nullable: true, unique: false },
  ],
};
const nums: ManagedTableDef = {
  name: "nums",
  primaryKey: "n",
  columns: [
    { name: "n", type: "number", nullable: false, unique: false },
    { name: "v", type: "text", nullable: true, unique: false },
  ],
};
const uids: ManagedTableDef = {
  name: "uids",
  primaryKey: "u",
  columns: [
    { name: "u", type: "uuid", nullable: false, unique: false },
    { name: "v", type: "text", nullable: true, unique: false },
  ],
};
const plain: ManagedTableDef = {
  name: "plain",
  columns: [{ name: "v", type: "text", nullable: true, unique: false }],
};
const children: ManagedTableDef = {
  name: "children",
  columns: [{ name: "item", type: "text", nullable: true, unique: false }],
};

let sourceId: string;
const ids: Record<string, string> = {};
const writer = writerCaller();

/** What a call threw, as status, code and details; fails when it did not throw an AppError. */
const failure = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    if (err instanceof AppError) {
      return { status: err.statusCode, code: err.code, ...err.details };
    }
    throw err;
  }
  throw new Error("expected a failure");
};

let app: Awaited<ReturnType<typeof startV1Routes>>;
beforeAll(async () => {
  app = await startV1Routes();
  sourceId = await newUploadSource(owner);
  for (const def of [items, nums, uids, plain, children]) {
    ids[def.name] = (await createManagedTable(actor, sourceId, def)).id;
    await grantOn(ids[def.name]!, writer.userId, ownerId, { canWrite: true });
  }
  await dropManagedColumn(
    actor,
    sourceId,
    ids.items!,
    await columnIdOf(ids.items!, "gone")
  );
  await createRelation(
    sourceId,
    {
      name: "item",
      fromTableId: ids.children!,
      fromColumns: ["item"],
      toTableId: ids.items!,
      toColumns: ["code"],
      toMany: false,
    },
    ownerId
  );
});
afterEach(async () => {
  for (const t of ["children", "items", "nums", "uids", "plain"]) {
    await prisma.$executeRawUnsafe(
      `DELETE FROM "${schemaFor(sourceId)}"."${t}"`
    );
  }
});
afterAll(async () => {
  await removeUploadSourcesOf([ownerId]);
  await app.close();
});

const rowsOf = (table: string) => selectAll(sourceId, table, "id");

describe("insertRows", () => {
  it("inserts one row with its defaults, system columns and key filled", async () => {
    const [row] = await insertRows(writer, sourceId, ids.items!, [
      { code: "a", label: "A", qty: "1.50", due: "2026-02-01" },
    ]);
    expect(row).toMatchObject({
      code: "a",
      label: "A",
      qty: "1.50",
      status: "open",
      due: "2026-02-01",
      version: 1,
    });
    expect(row).toHaveProperty("id");
    expect(row).toHaveProperty("created_at");
    expect(row).not.toHaveProperty("gone");
  });

  it("inserts a batch, rows of different columns, in order", async () => {
    const rows = await insertRows(writer, sourceId, ids.items!, [
      { code: "a", label: "A" },
      { code: "b", label: "B", qty: 2 },
      { code: "c", label: "C", status: "closed" },
    ]);
    expect(rows.map((r) => r.code)).toEqual(["a", "b", "c"]);
    expect(rows.map((r) => r.status)).toEqual(["open", "open", "closed"]);
    expect(await rowsOf("items")).toHaveLength(3);
  });

  it("fills an identity key and a uuid key", async () => {
    const [p] = await insertRows(writer, sourceId, ids.plain!, [{ v: "x" }]);
    expect(typeof p!.id).toBe("string");
    const [u] = await insertRows(writer, sourceId, ids.uids!, [{ v: "x" }]);
    expect(u!.u).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("is all or nothing: a bad row names its index and nothing is written", async () => {
    expect(
      await failure(
        insertRows(writer, sourceId, ids.items!, [
          { code: "a", label: "A" },
          { code: "b", label: "B", qty: "abc" },
        ])
      )
    ).toMatchObject({
      status: 422,
      code: "invalid_value",
      column: "qty",
      index: 1,
    });
    expect(
      await failure(
        insertRows(writer, sourceId, ids.items!, [
          { code: "a", label: "A" },
          { code: "a", label: "again" },
        ])
      )
    ).toMatchObject({ status: 409, code: "unique_violation", column: "code" });
    expect(
      await failure(
        insertRows(writer, sourceId, ids.items!, [
          { code: "a", label: "A", status: "lost" },
        ])
      )
    ).toMatchObject({ status: 422, code: "enum_violation", column: "status" });
    expect(await rowsOf("items")).toHaveLength(0);
  });

  // Review focus 4.
  it("refuses unknown, dropped, system and missing required columns", async () => {
    const insert = (row: Record<string, unknown>) =>
      failure(insertRows(writer, sourceId, ids.items!, [row]));
    expect(await insert({ code: "a", label: "A", nope: 1 })).toMatchObject({
      status: 422,
      code: "unknown_column",
      column: "nope",
      index: 0,
    });
    expect(await insert({ code: "a", label: "A", gone: "x" })).toMatchObject({
      status: 422,
      code: "unknown_column",
      column: "gone",
    });
    for (const column of ["id", "version", "created_at", "updated_at"]) {
      expect(
        await insert({ code: "a", label: "A", [column]: 1 })
      ).toMatchObject({ status: 422, code: "read_only_column", column });
    }
    expect(await insert({ code: "a" })).toMatchObject({
      status: 422,
      code: "required_column",
      column: "label",
    });
    expect(await insert({ code: "a", label: null })).toMatchObject({
      status: 422,
      code: "required_column",
      column: "label",
    });
    expect(await insert({ label: "no key" })).toMatchObject({
      status: 422,
      code: "required_column",
      column: "code",
    });
    expect(await rowsOf("items")).toHaveLength(0);
  });
});

describe("getRow, updateRow and deleteRow", () => {
  it("reads a row with its version", async () => {
    await insertRows(writer, sourceId, ids.items!, [{ code: "a", label: "A" }]);
    const got = await getRow(writer, sourceId, ids.items!, "a");
    expect(got.version).toBe(1);
    expect(got.row).toMatchObject({ code: "a", label: "A", version: 1 });
  });

  it("updates a row, bumping version and updated_at", async () => {
    const [before] = await insertRows(writer, sourceId, ids.items!, [
      { code: "a", label: "A" },
    ]);
    const after = await updateRow(writer, sourceId, ids.items!, "a", {
      label: "B",
      qty: 3,
    });
    expect(after.version).toBe(2);
    expect(after.row).toMatchObject({ label: "B", qty: "3", version: 2 });
    expect(after.row.updated_at).not.toBe(before!.updated_at);
    expect(after.row.created_at).toBe(before!.created_at);
  });

  it("is 412 for a stale version and 404 for a missing row, whatever the version", async () => {
    await insertRows(writer, sourceId, ids.items!, [{ code: "a", label: "A" }]);
    await updateRow(writer, sourceId, ids.items!, "a", { label: "B" }, 1);
    expect(
      await failure(
        updateRow(writer, sourceId, ids.items!, "a", { label: "C" }, 1)
      )
    ).toMatchObject({ status: 412, code: "precondition_failed" });
    expect(
      await failure(deleteRow(writer, sourceId, ids.items!, "a", 1))
    ).toMatchObject({ status: 412 });
    expect(
      await failure(
        updateRow(writer, sourceId, ids.items!, "zz", { label: "C" }, 1)
      )
    ).toMatchObject({ status: 404, code: "not_found_or_not_accessible" });
    expect(
      await failure(
        updateRow(writer, sourceId, ids.items!, "zz", { label: "C" })
      )
    ).toMatchObject({ status: 404, code: "not_found_or_not_accessible" });
    await deleteRow(writer, sourceId, ids.items!, "a", 2);
    expect(await rowsOf("items")).toHaveLength(0);
    expect(
      await failure(deleteRow(writer, sourceId, ids.items!, "a"))
    ).toMatchObject({ status: 404, code: "not_found_or_not_accessible" });
  });

  it("refuses to delete a row another row refers to", async () => {
    await insertRows(writer, sourceId, ids.items!, [{ code: "a", label: "A" }]);
    await insertRows(writer, sourceId, ids.children!, [{ item: "a" }]);
    expect(
      await failure(deleteRow(writer, sourceId, ids.items!, "a"))
    ).toMatchObject({ status: 409, code: "row_referenced" });
    expect(await rowsOf("items")).toHaveLength(1);
  });

  // Review focus 4.
  it("refuses a PATCH naming unknown, dropped, system or key columns, or null for a required one", async () => {
    await insertRows(writer, sourceId, ids.items!, [{ code: "a", label: "A" }]);
    const patch = (p: Record<string, unknown>) =>
      failure(updateRow(writer, sourceId, ids.items!, "a", p));
    expect(await patch({ nope: 1 })).toMatchObject({
      status: 422,
      code: "unknown_column",
      column: "nope",
    });
    expect(await patch({ gone: "x" })).toMatchObject({
      code: "unknown_column",
      column: "gone",
    });
    expect(await patch({ version: 9 })).toMatchObject({
      code: "read_only_column",
      column: "version",
    });
    expect(await patch({ updated_at: "2026-01-01T00:00:00Z" })).toMatchObject({
      code: "read_only_column",
    });
    expect(await patch({ label: null })).toMatchObject({
      status: 422,
      code: "required_column",
      column: "label",
    });
    expect(await patch({ status: null })).toMatchObject({
      code: "required_column",
      column: "status",
    });
    expect(await patch({ code: "b" })).toMatchObject({
      status: 422,
      code: "primary_key_immutable",
    });
    const [row] = await rowsOf("items");
    expect(row).toMatchObject({ label: "A", version: 1 });
  });
});

describe("what a caller's grants let them name", () => {
  /** A read grant of `tableId`'s columns `names` only. */
  const columnGrant = async (
    tableId: string,
    userId: string,
    names: string[]
  ) =>
    prisma.grant.create({
      data: {
        principalType: "user",
        principalId: userId,
        tableId,
        allColumns: false,
        canWrite: false,
        rowAccess: "unlimited_default",
        identityKeyIds: [],
        createdBy: ownerId,
        updatedBy: ownerId,
        columns: {
          create: await Promise.all(
            names.map(async (n) => ({ columnId: await columnIdOf(tableId, n) }))
          ),
        },
      },
    });

  it("a reader not granted the key column cannot read rows by key: the table is not found", async () => {
    await insertRows(writer, sourceId, ids.items!, [{ code: "a", label: "A" }]);
    const reader = callerOf(randomUUID(), { isServiceAccount: true });
    await columnGrant(ids.items!, reader.userId, ["label"]);
    const present = await failure(getRow(reader, sourceId, ids.items!, "a"));
    const absent = await failure(getRow(reader, sourceId, ids.items!, "zz"));
    expect(present).toMatchObject({ status: 404 });
    expect(present).toEqual(absent);
    expect(present).toEqual(
      await failure(getRow(reader, sourceId, randomUUID(), "a"))
    );
  });

  it("changing a unique value other rows refer to is row_referenced", async () => {
    const parents = await createManagedTable(actor, sourceId, {
      name: "parents",
      columns: [{ name: "ref", type: "text", nullable: true, unique: true }],
    });
    const kids = await createManagedTable(actor, sourceId, {
      name: "kids",
      columns: [{ name: "ref", type: "text", nullable: true, unique: false }],
    });
    await grantOn(parents.id, writer.userId, ownerId, { canWrite: true });
    await grantOn(kids.id, writer.userId, ownerId, { canWrite: true });
    await createRelation(
      sourceId,
      {
        name: "kid_parent",
        fromTableId: kids.id,
        fromColumns: ["ref"],
        toTableId: parents.id,
        toColumns: ["ref"],
        toMany: false,
      },
      ownerId
    );
    const [parent] = await insertRows(writer, sourceId, parents.id, [
      { ref: "a" },
    ]);
    await insertRows(writer, sourceId, kids.id, [{ ref: "a" }]);
    expect(
      await failure(
        updateRow(writer, sourceId, parents.id, String(parent!.id), {
          ref: "b",
        })
      )
    ).toMatchObject({ status: 409, code: "row_referenced" });
    expect((await selectAll(sourceId, "parents"))[0]).toMatchObject({
      ref: "a",
    });
  });
});

// Review focus 1: the key arrives decoded once (Express decodes the path
// segment) and is read by the key column's type.
describe("row keys", () => {
  it("takes text keys with /, %, spaces and Unicode as they are", async () => {
    const keys = ["a/b", "100%", "%2F", "with space", "ünïcødé", "😀", "a+b"];
    await insertRows(
      writer,
      sourceId,
      ids.items!,
      keys.map((code) => ({ code, label: code }))
    );
    for (const key of keys) {
      expect((await getRow(writer, sourceId, ids.items!, key)).row.label).toBe(
        key
      );
    }
  });

  it("reads number keys as numbers: 01 and -0 parse, 1e3 does not", async () => {
    await insertRows(writer, sourceId, ids.nums!, [
      { n: 1, v: "one" },
      { n: 0, v: "zero" },
    ]);
    expect((await getRow(writer, sourceId, ids.nums!, "01")).row.v).toBe("one");
    expect((await getRow(writer, sourceId, ids.nums!, "-0")).row.v).toBe(
      "zero"
    );
    for (const key of ["1e3", "0x1", " 1", "1,0", "NaN", "Infinity", ""]) {
      expect(
        await failure(getRow(writer, sourceId, ids.nums!, key))
      ).toMatchObject({ status: 400, code: "invalid_key" });
    }
  });

  it("refuses a non-integer or out-of-range key on an identity key", async () => {
    for (const key of ["1.5", "99999999999999999999", "-"]) {
      expect(
        await failure(getRow(writer, sourceId, ids.plain!, key))
      ).toMatchObject({ status: 400, code: "invalid_key" });
    }
    expect(
      await failure(getRow(writer, sourceId, ids.plain!, "12345"))
    ).toMatchObject({ status: 404 });
  });

  it("reads an upper-case uuid key as the lower-case one", async () => {
    const [row] = await insertRows(writer, sourceId, ids.uids!, [{ v: "x" }]);
    const upper = String(row!.u).toUpperCase();
    expect((await getRow(writer, sourceId, ids.uids!, upper)).row.u).toBe(
      row!.u
    );
    expect(
      await failure(getRow(writer, sourceId, ids.uids!, "not-a-uuid"))
    ).toMatchObject({ status: 400, code: "invalid_key" });
  });
});

// Review focus 5.
describe("tables that went away", () => {
  it("is 404 once the write grant is removed", async () => {
    const caller = writerCaller();
    const grant = await grantOn(ids.items!, caller.userId, ownerId, {
      canWrite: true,
    });
    await insertRows(caller, sourceId, ids.items!, [{ code: "a", label: "A" }]);
    await prisma.grant.delete({ where: { id: grant.id } });
    expect(
      await failure(
        insertRows(caller, sourceId, ids.items!, [{ code: "b", label: "B" }])
      )
    ).toMatchObject({ status: 404, code: "not_found_or_not_accessible" });
    expect(
      await failure(updateRow(caller, sourceId, ids.items!, "a", { qty: 1 }))
    ).toMatchObject({ status: 404 });
    expect(
      await failure(getRow(caller, sourceId, ids.items!, "a"))
    ).toMatchObject({ status: 404 });
  });

  it("is 404 for a table of another source, an unknown table and a missing one", async () => {
    const other = await newUploadSource(owner);
    expect(await failure(getRow(writer, other, ids.items!, "a"))).toMatchObject(
      { status: 404 }
    );
    expect(
      await failure(getRow(writer, sourceId, randomUUID(), "a"))
    ).toMatchObject({ status: 404 });
    const t = await createManagedTable(actor, sourceId, {
      name: "doomed",
      columns: [],
    });
    await grantOn(t.id, writer.userId, ownerId, { canWrite: true });
    await prisma.sourceTable.update({
      where: { id: t.id },
      data: { missingSince: new Date() },
    });
    expect(
      await failure(insertRows(writer, sourceId, t.id, [{}]))
    ).toMatchObject({ status: 404, code: "not_found_or_not_accessible" });
  });

  it("is 409 table_not_writable for a file's table the caller may read", async () => {
    const seed = await prisma.sourceTable.findFirstOrThrow({
      where: { sourceId, name: "seed" },
    });
    await grantOn(seed.id, writer.userId, ownerId);
    expect(
      await failure(insertRows(writer, sourceId, seed.id, [{ a: "1" }]))
    ).toMatchObject({ status: 409, code: "table_not_writable" });
  });

  it("is 404 for an archived source", async () => {
    const other = await newUploadSource(owner);
    const t = await createManagedTable(actor, other, {
      name: "t",
      columns: [{ name: "v", type: "text", nullable: true, unique: false }],
    });
    await grantOn(t.id, writer.userId, ownerId, { canWrite: true });
    await insertRows(writer, other, t.id, [{ v: "x" }]);
    await prisma.source.update({
      where: { id: other },
      data: { archivedAt: new Date(), archivedBy: ownerId },
    });
    expect(
      await failure(insertRows(writer, other, t.id, [{ v: "y" }]))
    ).toMatchObject({ status: 404 });
    expect(await failure(getRow(writer, other, t.id, "1"))).toMatchObject({
      status: 404,
    });
  });
});
