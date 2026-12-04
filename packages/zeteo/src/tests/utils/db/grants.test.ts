// @module-tag int
// @module-tag platform
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { removeSources } from "../../support/sources.js";
import { prisma } from "../../../utils/db/prisma.js";
import { windowOf } from "../../support/windows.js";
import { db } from "../../../utils/db/index.js";
import { randomUUID } from "crypto";

const suffix = randomUUID().slice(0, 8);
const actor = randomUUID();
const userId = randomUUID();
const groupId = randomUUID();
const sourceIds: string[] = [];

let tableA: { id: string };
let tableB: { id: string };
let columnA: { id: string };
let columnB: { id: string };
let sourceId: string;

const newGrant = (
  principalType: "user" | "group",
  principalId: string,
  tableId: string,
  extra: Record<string, unknown> = {}
) =>
  prisma.grant.create({
    data: {
      principalType,
      principalId,
      tableId,
      allColumns: false,
      createdBy: actor,
      updatedBy: actor,
      ...extra,
    },
  });

describe("grants and query runs", () => {
  beforeAll(async () => {
    const source = await prisma.source.create({
      data: {
        slug: `grants-${suffix}`,
        name: "Grants test",
        type: "postgres",
        sealedSettings: {},
        schemas: ["public"],
        createdBy: actor,
        updatedBy: actor,
      },
    });
    sourceId = source.id;
    sourceIds.push(source.id);
    const table = (name: string) =>
      prisma.sourceTable.create({
        data: { sourceId, schemaName: "public", name, kind: "table" },
      });
    tableA = await table("a");
    tableB = await table("b");
    const column = (tableId: string, name: string) =>
      prisma.sourceColumn.create({
        data: {
          tableId,
          name,
          type: "text",
          nativeType: "text",
          nullable: false,
          position: 1,
          isPrimaryKey: false,
        },
      });
    columnA = await column(tableA.id, "x");
    columnB = await column(tableB.id, "y");
  });

  afterAll(async () => {
    await prisma.queryRun.deleteMany({ where: { sourceId } });
    await prisma.grant.deleteMany({
      where: { tableId: { in: [tableA.id, tableB.id] } },
    });
    await removeSources(sourceIds);
  });

  it("refuses to delete a table that has a grant", async () => {
    const tableC = await prisma.sourceTable.create({
      data: { sourceId, schemaName: "public", name: "c", kind: "table" },
    });
    await newGrant("user", randomUUID(), tableC.id);
    await expect(
      prisma.sourceTable.delete({ where: { id: tableC.id } })
    ).rejects.toThrow(/foreign key/i);
    await prisma.grant.deleteMany({ where: { tableId: tableC.id } });
    await prisma.sourceTable.delete({ where: { id: tableC.id } });
  });

  it("refuses to delete a column that a grant lists", async () => {
    const grant = await newGrant("user", randomUUID(), tableB.id, {
      columns: { create: [{ columnId: columnB.id }] },
    });
    await expect(
      prisma.sourceColumn.delete({ where: { id: columnB.id } })
    ).rejects.toThrow(/foreign key/i);
    await prisma.grant.delete({ where: { id: grant.id } });
  });

  it("refuses a second grant for the same principal and table", async () => {
    const principal = randomUUID();
    await newGrant("user", principal, tableA.id);
    await expect(newGrant("user", principal, tableA.id)).rejects.toThrow(
      /unique/i
    );
    // The same id as a group is a different principal.
    await newGrant("group", principal, tableA.id);
  });

  it("refuses rowRule without rowAccess rule", async () => {
    await expect(
      newGrant("user", randomUUID(), tableA.id, {
        rowAccess: "all",
        rowRule: { x: 1 },
      })
    ).rejects.toThrow(/grants_row_rule_check/);
  });

  it("refuses rowAccess rule without rowRule", async () => {
    await expect(
      newGrant("user", randomUUID(), tableA.id, { rowAccess: "rule" })
    ).rejects.toThrow(/grants_row_rule_check/);
  });

  it("accepts a rule grant", async () => {
    await expect(
      newGrant("user", randomUUID(), tableA.id, {
        rowAccess: "rule",
        rowRule: { x: 1 },
      })
    ).resolves.toMatchObject({ rowAccess: "rule", identityKeyIds: [] });
  });

  it("refuses a duplicate identity value under one key", async () => {
    const key = await prisma.identityKey.create({
      data: {
        name: `k_${suffix}`,
        label: "Key",
        createdBy: actor,
        updatedBy: actor,
      },
    });
    try {
      await prisma.identityValue.create({
        data: {
          keyId: key.id,
          userId: randomUUID(),
          value: "v",
          createdBy: actor,
        },
      });
      await expect(
        prisma.identityValue.create({
          data: {
            keyId: key.id,
            userId: randomUUID(),
            value: "v",
            createdBy: actor,
          },
        })
      ).rejects.toThrow(/Unique constraint/);
    } finally {
      await prisma.identityValue.deleteMany({ where: { keyId: key.id } });
      await prisma.identityKey.delete({ where: { id: key.id } });
    }
  });

  it("lists a user's and a group's grants together with column ids and the source", async () => {
    await newGrant("user", userId, tableA.id, {
      columns: { create: [{ columnId: columnA.id }] },
    });
    await newGrant("group", groupId, tableB.id, { allColumns: true });
    const found = await db.grants.listForPrincipals([
      { type: "user", id: userId },
      { type: "group", id: groupId },
    ]);
    expect(found).toHaveLength(2);
    const user = found.find((g) => g.principalType === "user")!;
    expect(user.columns.map((c) => c.columnId)).toEqual([columnA.id]);
    expect(user.table.sourceId).toBe(sourceId);
    const group = found.find((g) => g.principalType === "group")!;
    expect(group.allColumns).toBe(true);
    expect(group.columns).toEqual([]);
    expect(await db.grants.listForPrincipals([])).toEqual([]);
  });

  it("pages grants by window", async () => {
    const page1 = await db.grants.listPage(
      windowOf({ table: { sourceId } }, 2)
    );
    // One row past the page, to tell whether another follows.
    expect(page1.rows).toHaveLength(3);
    const one = await db.grants.listPage(
      windowOf(
        { principalType: "user", principalId: userId, tableId: tableA.id },
        10
      ),
      true
    );
    expect(one.rows).toHaveLength(1);
    expect(one.total).toBe(1);
    expect((await db.grants.findById(one.rows[0]!.id))?.principalId).toBe(
      userId
    );
    expect(await db.grants.findById(randomUUID())).toBeNull();
  });

  it("records and pages query runs", async () => {
    const run = (outcome: "ok" | "refused", user = userId) =>
      prisma.queryRun.create({
        data: {
          userId: user,
          sourceId,
          entryPoint: "api",
          query: { from: "a" },
          durationMs: 3,
          rowCount: outcome === "ok" ? 1 : null,
          outcome,
        },
      });
    const older = await run("ok");
    const newer = await run("refused");
    await run("ok", randomUUID());
    const mine = await db.queryRuns.listPage(
      windowOf({ userId }, 10, [{ id: "desc" }])
    );
    // Newest first.
    expect(mine.map((r) => r.id)).toEqual([newer.id, older.id]);
    const refused = await db.queryRuns.listPage(
      windowOf({ sourceId, outcome: "refused" }, 10)
    );
    expect(refused).toHaveLength(1);
    expect(mine[0]!.truncated).toBe(false);
  });
});
