// @module-tag int
// @module-tag platform
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { DATA_READ, DATA_WRITE } from "../../definitions/tereoDeclaration.js";
import { clearTestReports, failTestReports } from "../support/hierarchy.js";
import { addMembers, createGroup, createUser } from "../support/tereo.js";
import { effectiveAccess } from "../../row-rules/effective.js";
import { createManagedTable } from "../../managed/service.js";
import { removeUploadSourcesOf } from "../support/uploads.js";
import { schemaFor } from "../../uploads/storage.js";
import { startV1Routes } from "../support/v1App.js";
import { prisma } from "../../utils/db/prisma.js";
import { AppError } from "../../utils/errors.js";
import { randomUUID } from "crypto";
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
  insertRows as seedRows,
  newUploadSource,
  selectAll,
  writerCaller,
} from "../support/managed.js";

// Review focus 2: row rules limit which rows a write reaches and the row a
// write leaves; a rule that keeps no row or cannot be applied never lets an
// unfiltered write through.

const ownerId = randomUUID();
const owner = callerOf(ownerId);
const keyName = `rr_${randomUUID().slice(0, 8)}`;
let keyId: string;
let sourceId: string;
let tableId: string;
let regionId: string;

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
  tableId = (
    await createManagedTable({ actorId: ownerId, caller: owner }, sourceId, {
      name: "deals",
      primaryKey: "code",
      columns: [
        { name: "code", type: "text", nullable: false, unique: false },
        { name: "region", type: "text", nullable: true, unique: false },
        { name: "qty", type: "number", nullable: true, unique: false },
      ],
    })
  ).id;
  regionId = await columnIdOf(tableId, "region");
  keyId = (
    await prisma.identityKey.create({
      data: {
        name: keyName,
        label: "Region",
        createdBy: ownerId,
        updatedBy: ownerId,
      },
    })
  ).id;
});
afterEach(async () => {
  await prisma.grant.deleteMany({ where: { ownerGrant: false, tableId } });
  await prisma.$executeRawUnsafe(
    `DELETE FROM "${schemaFor(sourceId)}"."deals"`
  );
});
afterAll(async () => {
  await prisma.identityValue.deleteMany({ where: { keyId } });
  await prisma.identityKey.deleteMany({ where: { id: keyId } });
  await removeUploadSourcesOf([ownerId]);
  await app.close();
});

const seed = () =>
  seedRows(sourceId, "deals", [
    { code: "e1", region: "east", qty: 1 },
    { code: "w1", region: "west", qty: 1 },
  ]);

const rows = () => selectAll(sourceId, "deals", "code");

/** A writer whose write grant reaches the east rows only. */
const eastWriter = async () => {
  const caller = writerCaller();
  await grantOn(tableId, caller.userId, ownerId, {
    canWrite: true,
    rowAccess: "rule",
    rule: { [regionId]: { eq: "east" } },
  });
  return caller;
};

describe("writes under a row rule", () => {
  it("updates and deletes only rows in reach: outside is 404, and the row is unchanged", async () => {
    await seed();
    const caller = await eastWriter();
    expect(
      await failure(updateRow(caller, sourceId, tableId, "w1", { qty: 9 }))
    ).toMatchObject({ status: 404, code: "not_found_or_not_accessible" });
    expect(
      await failure(updateRow(caller, sourceId, tableId, "w1", { qty: 9 }, 1))
    ).toMatchObject({ status: 404 });
    expect(
      await failure(deleteRow(caller, sourceId, tableId, "w1"))
    ).toMatchObject({ status: 404 });
    expect(
      (await updateRow(caller, sourceId, tableId, "e1", { qty: 2 })).row.qty
    ).toBe("2");
    expect(
      (await rows()).map((r) => [r.code, String(r.qty), r.version])
    ).toEqual([
      ["e1", "2", 2],
      ["w1", "1", 1],
    ]);
  });

  it("refuses an update moving a row out of reach with 403, leaving it unchanged", async () => {
    await seed();
    const caller = await eastWriter();
    expect(
      await failure(
        updateRow(caller, sourceId, tableId, "e1", { region: "west" })
      )
    ).toMatchObject({ status: 403, code: "row_rule_violation" });
    expect(
      await failure(
        updateRow(caller, sourceId, tableId, "e1", { region: null })
      )
    ).toMatchObject({ status: 403, code: "row_rule_violation" });
    expect((await rows())[0]).toMatchObject({ region: "east", version: 1 });
  });

  it("refuses an insert outside reach with 403 and writes nothing of the batch", async () => {
    const caller = await eastWriter();
    expect(
      await failure(
        insertRows(caller, sourceId, tableId, [
          { code: "e2", region: "east" },
          { code: "w2", region: "west" },
        ])
      )
    ).toMatchObject({ status: 403, code: "row_rule_violation", index: 1 });
    expect(await rows()).toHaveLength(0);
    await insertRows(caller, sourceId, tableId, [
      { code: "e2", region: "east" },
    ]);
    expect(await rows()).toHaveLength(1);
  });

  it("reads a row only within the read reach", async () => {
    await seed();
    const caller = await eastWriter();
    expect(
      await failure(getRow(caller, sourceId, tableId, "w1"))
    ).toMatchObject({ status: 404, code: "not_found_or_not_accessible" });
    expect((await getRow(caller, sourceId, tableId, "e1")).row.code).toBe("e1");
  });

  it("gives a caller with a read grant only no write: 404", async () => {
    await seed();
    const caller = writerCaller();
    await grantOn(tableId, caller.userId, ownerId);
    expect((await getRow(caller, sourceId, tableId, "e1")).version).toBe(1);
    expect(
      await failure(insertRows(caller, sourceId, tableId, [{ code: "x" }]))
    ).toMatchObject({ status: 404, code: "not_found_or_not_accessible" });
    expect(
      await failure(updateRow(caller, sourceId, tableId, "e1", { qty: 5 }))
    ).toMatchObject({ status: 404 });
    expect(
      await failure(deleteRow(caller, sourceId, tableId, "e1"))
    ).toMatchObject({ status: 404 });
    expect(await rows()).toHaveLength(2);
  });

  it("treats a rule that keeps no row as never: insert 403, update and delete 404", async () => {
    await seed();
    const caller = writerCaller();
    await grantOn(tableId, caller.userId, ownerId, {
      canWrite: true,
      rowAccess: "rule",
      rule: { [regionId]: { in: { identity: keyId } } },
      identityKeyIds: [keyId],
    });
    expect(
      await failure(
        insertRows(caller, sourceId, tableId, [{ code: "n", region: "east" }])
      )
    ).toMatchObject({ status: 403, code: "row_rule_violation" });
    expect(
      await failure(updateRow(caller, sourceId, tableId, "e1", { qty: 9 }))
    ).toMatchObject({ status: 404 });
    expect(
      await failure(deleteRow(caller, sourceId, tableId, "e1"))
    ).toMatchObject({ status: 404 });
    expect(
      await failure(getRow(caller, sourceId, tableId, "e1"))
    ).toMatchObject({ status: 404 });
    expect(await rows()).toHaveLength(2);
  });

  it("refuses every write with 503 when Tereo cannot say who is below", async () => {
    await seed();
    const user = await createUser({ password: false });
    const caller = callerOf(user.id, { permissions: [DATA_READ, DATA_WRITE] });
    await grantOn(tableId, user.id, ownerId, {
      canWrite: true,
      rowAccess: "rule",
      rule: { [regionId]: { in: { identity: keyId, below: true } } },
      identityKeyIds: [keyId],
    });
    await failTestReports(user.id, "unavailable");
    try {
      // One at a time: a call started early could fail before it is awaited.
      for (const call of [
        () =>
          insertRows(caller, sourceId, tableId, [
            { code: "u", region: "east" },
          ]),
        () => updateRow(caller, sourceId, tableId, "e1", { qty: 9 }),
        () => deleteRow(caller, sourceId, tableId, "e1"),
        () => getRow(caller, sourceId, tableId, "e1"),
      ]) {
        expect(await failure(call())).toMatchObject({
          status: 503,
          code: "row_rule_unavailable",
        });
      }
    } finally {
      await clearTestReports(user.id);
    }
    expect(await rows()).toMatchObject([
      { code: "e1", version: 1 },
      { code: "w1", version: 1 },
    ]);
  });

  it("keeps a write within the read reach: a rule-limited read grant narrows an unlimited write grant", async () => {
    await seed();
    const user = await createUser({ password: false });
    const group = await createGroup({});
    await addMembers(group.id, [user.id]);
    const caller = callerOf(user.id, { permissions: [DATA_READ, DATA_WRITE] });
    await grantOn(tableId, user.id, ownerId, { canWrite: true });
    await prisma.grant.create({
      data: {
        principalType: "group",
        principalId: group.id,
        tableId,
        allColumns: true,
        rowAccess: "rule",
        rowRule: { [regionId]: { eq: "east" } },
        identityKeyIds: [],
        createdBy: ownerId,
        updatedBy: ownerId,
      },
    });

    expect(
      await failure(getRow(caller, sourceId, tableId, "w1"))
    ).toMatchObject({ status: 404 });
    const patched = await failure(
      updateRow(caller, sourceId, tableId, "w1", { qty: 9 })
    );
    expect(patched).toEqual({
      status: 404,
      code: "not_found_or_not_accessible",
    });
    expect(
      await failure(updateRow(caller, sourceId, tableId, "w1", { qty: 9 }, 1))
    ).toMatchObject({ status: 404 });
    expect(
      await failure(deleteRow(caller, sourceId, tableId, "w1"))
    ).toMatchObject({ status: 404 });
    expect(
      await failure(
        insertRows(caller, sourceId, tableId, [{ code: "w2", region: "west" }])
      )
    ).toMatchObject({ status: 403, code: "row_rule_violation" });
    expect(
      await failure(
        updateRow(caller, sourceId, tableId, "e1", { region: "west" })
      )
    ).toMatchObject({ status: 403, code: "row_rule_violation" });

    expect(
      (await updateRow(caller, sourceId, tableId, "e1", { qty: 4 })).row.qty
    ).toBe("4");
    await insertRows(caller, sourceId, tableId, [
      { code: "e2", region: "east" },
    ]);
    await deleteRow(caller, sourceId, tableId, "e2");
    expect(
      (await rows()).map((r) => [r.code, r.region, String(r.qty), r.version])
    ).toEqual([
      ["e1", "east", "4", 2],
      ["w1", "west", "1", 1],
    ]);
    expect(await effectiveAccess(user.id, tableId, null)).toMatchObject({
      rows: "limited",
      canWrite: true,
      writeReach: "limited",
    });
  });
});
