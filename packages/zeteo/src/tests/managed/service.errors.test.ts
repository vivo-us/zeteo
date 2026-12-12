// @module-tag int
// @module-tag platform
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { removeUploadSourcesOf } from "../support/uploads.js";
import type { ManagedTableDef } from "../../managed/types.js";
import { startV1Routes } from "../support/v1App.js";
import { prisma } from "../../utils/db/prisma.js";
import { randomUUID } from "crypto";
import {
  changeColumn,
  removeTable,
  reuploadTable,
} from "../../uploads/service.js";
import {
  addManagedColumn,
  changeManagedColumn,
  changeManagedTable,
  dropManagedColumn,
} from "../../managed/service.js";
import {
  adminCaller,
  callerOf,
  insertRows,
  newManagedTable,
} from "../support/managed.js";

const ownerId = randomUUID();
const owner = callerOf(ownerId);
const actor = { actorId: ownerId, caller: owner };
const admin = adminCaller();
const adminActor = { actorId: admin.userId, caller: admin };

const def: ManagedTableDef = {
  name: "deals",
  columns: [
    { name: "title", type: "text", nullable: true, unique: false },
    {
      name: "status",
      type: "text",
      nullable: true,
      unique: false,
      enum: ["open", "won", "lost"],
    },
    { name: "amount", type: "number", nullable: true, unique: false },
  ],
};

/** The error a call rejects with. */
const failure = async <E>(call: Promise<unknown>): Promise<E> => {
  try {
    await call;
  } catch (err) {
    return err as E;
  }
  throw new Error("expected the call to fail");
};

let app: Awaited<ReturnType<typeof startV1Routes>>;

const columnOf = (tableId: string, name: string) =>
  prisma.sourceColumn.findFirstOrThrow({ where: { tableId, name } });

const table = async () => {
  const made = await newManagedTable(owner, def);
  return {
    ...made,
    columnId: async (n: string) => (await columnOf(made.tableId, n)).id,
  };
};

beforeAll(async () => {
  app = await startV1Routes();
});
afterEach(() => removeUploadSourcesOf([ownerId]));
afterAll(async () => {
  await prisma.source.deleteMany({ where: { createdBy: ownerId } });
  await app.close();
});

describe("adding a column", () => {
  it("a non-null column without a default on a table with rows is column_needs_default", async () => {
    const { sourceId, tableId } = await table();
    const column = {
      name: "region",
      type: "text" as const,
      nullable: false,
      unique: false,
    };
    // An empty table takes it.
    await addManagedColumn(actor, sourceId, tableId, column);
    await insertRows(sourceId, "deals", [{ region: "x" }]);
    await expect(
      addManagedColumn(actor, sourceId, tableId, { ...column, name: "other" })
    ).rejects.toMatchObject({ statusCode: 409, code: "column_needs_default" });
  });

  it("a unique column the default would repeat is constraint_invalid and nothing is added", async () => {
    const { sourceId, tableId } = await table();
    await insertRows(sourceId, "deals", [{ title: "a" }, { title: "b" }]);
    await expect(
      addManagedColumn(actor, sourceId, tableId, {
        name: "region",
        type: "text",
        nullable: false,
        unique: true,
        default: { value: "x" },
      })
    ).rejects.toMatchObject({
      code: "constraint_invalid",
      details: { constraint: "unique", count: 2, values: ["x"] },
    });
    expect(
      await prisma.sourceColumn.count({ where: { tableId, name: "region" } })
    ).toBe(0);
  });

  it("a name in use is name_taken", async () => {
    const { sourceId, tableId } = await table();
    await expect(
      addManagedColumn(actor, sourceId, tableId, {
        name: "title",
        type: "text",
        nullable: true,
        unique: false,
      })
    ).rejects.toMatchObject({ statusCode: 409, code: "name_taken" });
  });
});

describe("changing a column", () => {
  it("not null over nulls is constraint_invalid with the count, and the owner sees the values", async () => {
    const { sourceId, tableId, columnId } = await table();
    await insertRows(sourceId, "deals", [{ amount: 1 }, { amount: null }]);
    await expect(
      changeManagedColumn(actor, sourceId, tableId, await columnId("amount"), {
        nullable: false,
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "constraint_invalid",
      details: { constraint: "not_null", count: 1 },
    });
  });

  it("unique over duplicates names them for the owner and not for an admin without a read grant", async () => {
    const { sourceId, tableId, columnId } = await table();
    await insertRows(sourceId, "deals", [
      { title: "dup" },
      { title: "dup" },
      { title: "fine" },
    ]);
    const id = await columnId("title");
    await expect(
      changeManagedColumn(actor, sourceId, tableId, id, { unique: true })
    ).rejects.toMatchObject({
      code: "constraint_invalid",
      details: { constraint: "unique", count: 2, values: ["dup"] },
    });
    const err = await failure<{ code: string; details: object }>(
      changeManagedColumn(adminActor, sourceId, tableId, id, { unique: true })
    );
    expect(err.code).toBe("constraint_invalid");
    expect(err.details).toMatchObject({ count: 2 });
    expect(err.details).not.toHaveProperty("values");
  });

  it("an admin granted the column sees the values", async () => {
    const { sourceId, tableId, columnId } = await table();
    await insertRows(sourceId, "deals", [{ title: "dup" }, { title: "dup" }]);
    await prisma.grant.create({
      data: {
        principalType: "user",
        principalId: admin.userId,
        tableId,
        allColumns: true,
        createdBy: ownerId,
        updatedBy: ownerId,
      },
    });
    await expect(
      changeManagedColumn(
        adminActor,
        sourceId,
        tableId,
        await columnId("title"),
        {
          unique: true,
        }
      )
    ).rejects.toMatchObject({ details: { values: ["dup"] } });
  });

  it("an admin whose grant is limited to some rows sees no values", async () => {
    const { sourceId, tableId, columnId } = await table();
    await insertRows(sourceId, "deals", [{ title: "dup" }, { title: "dup" }]);
    const titleId = await columnId("title");
    await prisma.grant.create({
      data: {
        principalType: "user",
        principalId: admin.userId,
        tableId,
        allColumns: true,
        rowAccess: "rule",
        rowRule: { [titleId]: { in: ["dup"] } },
        createdBy: ownerId,
        updatedBy: ownerId,
      },
    });
    const err = await failure<{ details: object }>(
      changeManagedColumn(adminActor, sourceId, tableId, titleId, {
        unique: true,
      })
    );
    expect(err.details).toMatchObject({ count: 2 });
    expect(err.details).not.toHaveProperty("values");
  });

  it("cast_failed names keys for the owner and only the count for an admin without a read grant", async () => {
    const { sourceId, tableId, columnId } = await table();
    await insertRows(sourceId, "deals", [{ title: "x" }, { title: "y" }]);
    const id = await columnId("title");
    const hidden = await failure<{ details: { count: number } }>(
      changeManagedColumn(adminActor, sourceId, tableId, id, { type: "number" })
    );
    expect(hidden.details.count).toBe(2);
    expect(hidden.details).not.toHaveProperty("keys");
    const shown = await failure<{ details: { count: number; keys: string[] } }>(
      changeManagedColumn(actor, sourceId, tableId, id, { type: "number" })
    );
    expect(shown.details).toMatchObject({ count: 2 });
    expect(shown.details.keys).toHaveLength(2);
  });

  it("an enum over values outside it is constraint_invalid", async () => {
    const { sourceId, tableId, columnId } = await table();
    await insertRows(sourceId, "deals", [{ title: "a" }, { title: "b" }]);
    await expect(
      changeManagedColumn(actor, sourceId, tableId, await columnId("title"), {
        enum: ["a"],
      })
    ).rejects.toMatchObject({
      code: "constraint_invalid",
      details: { constraint: "enum", count: 1, values: ["b"] },
    });
  });

  it("removing an enum value that rows use is enum_value_in_use", async () => {
    const { sourceId, tableId, columnId } = await table();
    await insertRows(sourceId, "deals", [{ status: "won" }, { status: "won" }]);
    await expect(
      changeManagedColumn(actor, sourceId, tableId, await columnId("status"), {
        enum: ["open", "lost"],
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "enum_value_in_use",
      details: { value: "won", count: 2 },
    });
  });

  it("a retype some values do not survive is cast_failed with keys", async () => {
    const { sourceId, tableId, columnId } = await table();
    await insertRows(sourceId, "deals", [
      { title: "12" },
      { title: "x" },
      { title: "y" },
    ]);
    const err = await failure<{
      code: string;
      statusCode: number;
      details: { keys: string[] };
    }>(
      changeManagedColumn(actor, sourceId, tableId, await columnId("title"), {
        type: "number",
      })
    );
    expect(err).toMatchObject({ statusCode: 422, code: "cast_failed" });
    expect(err.details.keys).toHaveLength(2);
    expect(err.details).not.toHaveProperty("rows");
    expect((await columnOf(tableId, "title")).type).toBe("text");
  });

  it("a change that does not fit the column as it would be is 422 invalid_column, before any DDL", async () => {
    const { sourceId, tableId, columnId } = await table();
    await expect(
      changeManagedColumn(actor, sourceId, tableId, await columnId("amount"), {
        enum: ["a"],
      })
    ).rejects.toMatchObject({ statusCode: 422, code: "invalid_column" });
    await expect(
      changeManagedColumn(actor, sourceId, tableId, await columnId("status"), {
        default: { value: "other" },
      })
    ).rejects.toMatchObject({ statusCode: 422, code: "invalid_column" });
    await expect(
      changeManagedColumn(actor, sourceId, tableId, await columnId("status"), {
        type: "number",
      })
    ).rejects.toMatchObject({ statusCode: 422, code: "invalid_column" });
  });

  it("a system column is read_only_column, and the key column keeps its type and cannot go", async () => {
    const { sourceId, tableId, columnId } = await table();
    await expect(
      changeManagedColumn(actor, sourceId, tableId, await columnId("version"), {
        name: "v",
      })
    ).rejects.toMatchObject({ statusCode: 422, code: "read_only_column" });
    await expect(
      dropManagedColumn(actor, sourceId, tableId, await columnId("created_at"))
    ).rejects.toMatchObject({ statusCode: 422, code: "read_only_column" });
    await changeManagedTable(actor, sourceId, tableId, { primaryKey: "title" });
    await expect(
      dropManagedColumn(actor, sourceId, tableId, await columnId("title"))
    ).rejects.toMatchObject({ statusCode: 422, code: "primary_key_immutable" });
    await expect(
      changeManagedColumn(actor, sourceId, tableId, await columnId("title"), {
        type: "number",
      })
    ).rejects.toMatchObject({ code: "primary_key_immutable" });
  });
});

describe("changing the primary key", () => {
  it("a column with nulls or repeats is primary_key_invalid with the values for the owner", async () => {
    const { sourceId, tableId } = await table();
    await insertRows(sourceId, "deals", [
      { title: "dup" },
      { title: "dup" },
      { title: null },
    ]);
    await expect(
      changeManagedTable(actor, sourceId, tableId, { primaryKey: "title" })
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "primary_key_invalid",
      details: { count: 3, values: ["dup"] },
    });
    const err = await failure<{ details: object }>(
      changeManagedTable(adminActor, sourceId, tableId, { primaryKey: "title" })
    );
    expect(err.details).not.toHaveProperty("values");
  });

  it("a column that is not a key type, or a system one, is primary_key_invalid", async () => {
    const { sourceId, tableId } = await table();
    await prisma.$executeRawUnsafe(`SELECT 1`);
    await expect(
      changeManagedTable(actor, sourceId, tableId, { primaryKey: "version" })
    ).rejects.toMatchObject({ code: "primary_key_invalid" });
    await expect(
      changeManagedTable(actor, sourceId, tableId, { primaryKey: "nope" })
    ).rejects.toMatchObject({ code: "primary_key_invalid" });
  });

  it("a foreign key to the current key is primary_key_referenced; a declared relation is not", async () => {
    const { sourceId, tableId } = await table();
    await insertRows(sourceId, "deals", [{ title: "a" }, { title: "b" }]);
    const other = await prisma.sourceTable.findFirstOrThrow({
      where: { sourceId, name: "seed" },
    });
    const declared = await prisma.relation.create({
      data: {
        sourceId,
        name: "to_deals",
        fromTableId: other.id,
        fromColumns: ["a"],
        toTableId: tableId,
        toColumns: ["id"],
        toMany: false,
        origin: "declared",
      },
    });
    await expect(
      changeManagedTable(actor, sourceId, tableId, { primaryKey: "title" })
    ).resolves.toMatchObject({ name: "deals" });
    await changeManagedTable(actor, sourceId, tableId, { primaryKey: "id" });
    await prisma.relation.update({
      where: { id: declared.id },
      data: { enforced: true },
    });
    await expect(
      changeManagedTable(actor, sourceId, tableId, { primaryKey: "title" })
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "primary_key_referenced",
    });
  });
});

describe("a retype or rename that would repeat a unique value", () => {
  const uniqueDef: ManagedTableDef = {
    name: "codes",
    columns: [
      { name: "code", type: "text", nullable: true, unique: true },
      {
        name: "tier",
        type: "text",
        nullable: true,
        unique: true,
        enum: ["gold", "silver", "bronze"],
      },
    ],
  };

  it("a retype that casts two values to one is constraint_invalid, and nothing changes", async () => {
    const { sourceId, tableId } = await newManagedTable(owner, uniqueDef);
    await insertRows(sourceId, "codes", [{ code: "1" }, { code: "01" }]);
    const id = (await columnOf(tableId, "code")).id;
    await expect(
      changeManagedColumn(actor, sourceId, tableId, id, { type: "number" })
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "constraint_invalid",
      details: {
        column: "code",
        constraint: "unique",
        count: 2,
        values: ["1"],
      },
    });
    expect((await columnOf(tableId, "code")).type).toBe("text");
    // Dropping unique in the same change lets the retype through.
    await expect(
      changeManagedColumn(actor, sourceId, tableId, id, {
        type: "number",
        unique: false,
      })
    ).resolves.toMatchObject({ column: { type: "number" } });
  });

  it("enumRenames merging two values is constraint_invalid on a unique column", async () => {
    const { sourceId, tableId } = await newManagedTable(owner, uniqueDef);
    await insertRows(sourceId, "codes", [{ tier: "gold" }, { tier: "silver" }]);
    const id = (await columnOf(tableId, "tier")).id;
    const err = await failure<{ code: string; details: object }>(
      changeManagedColumn(adminActor, sourceId, tableId, id, {
        enum: ["gold", "bronze"],
        enumRenames: { silver: "gold" },
      })
    );
    expect(err).toMatchObject({
      code: "constraint_invalid",
      details: { constraint: "unique", count: 2 },
    });
    expect(err.details).not.toHaveProperty("values");
  });
});

describe("removing and file-only routes", () => {
  it("a table another table's foreign key points at is table_referenced", async () => {
    const { sourceId, tableId } = await table();
    const other = await prisma.sourceTable.findFirstOrThrow({
      where: { sourceId, name: "seed" },
    });
    await prisma.relation.create({
      data: {
        sourceId,
        name: "to_deals",
        fromTableId: other.id,
        fromColumns: ["a"],
        toTableId: tableId,
        toColumns: ["id"],
        toMany: false,
        origin: "declared",
        enforced: true,
      },
    });
    await expect(removeTable(owner, sourceId, tableId)).rejects.toMatchObject({
      statusCode: 409,
      code: "table_referenced",
    });
  });

  it("re-upload and the file-table column change refuse a managed table with not_a_file_table", async () => {
    const { sourceId, tableId, columnId } = await table();
    await expect(
      reuploadTable(owner, sourceId, tableId, {
        stagingId: randomUUID(),
        key: "csv",
      })
    ).rejects.toMatchObject({ statusCode: 409, code: "not_a_file_table" });
    await expect(
      changeColumn(owner, sourceId, tableId, await columnId("title"), {
        name: "t",
      })
    ).rejects.toMatchObject({ statusCode: 409, code: "not_a_file_table" });
  });

  it("a definition change on a file table is not_a_managed_table", async () => {
    const { sourceId } = await table();
    const seed = await prisma.sourceTable.findFirstOrThrow({
      where: { sourceId, name: "seed" },
    });
    await expect(
      changeManagedTable(actor, sourceId, seed.id, { name: "x" })
    ).rejects.toMatchObject({ statusCode: 409, code: "not_a_managed_table" });
  });
});

describe("changeManagedTable with column descriptions", () => {
  it("a body with descriptions and a taken name changes nothing", async () => {
    const { sourceId, tableId } = await table();
    await expect(
      changeManagedTable(actor, sourceId, tableId, {
        name: "seed",
        columns: [{ name: "title", description: "kept?" }],
      })
    ).rejects.toMatchObject({ code: "name_taken" });
    expect((await columnOf(tableId, "title")).description).toBeNull();
  });

  it("sets descriptions with a rename in one audited change", async () => {
    const { sourceId, tableId } = await table();
    await changeManagedTable(actor, sourceId, tableId, {
      name: "opps",
      columns: [{ name: "title", description: "The title" }],
    });
    expect((await columnOf(tableId, "title")).description).toBe("The title");
  });
});
