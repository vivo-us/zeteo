// @module-tag int
// @module-tag platform
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { insertRows, newUploadSource, callerOf } from "../support/managed.js";
import { createRelation, deleteRelation } from "../../managed/foreignKeys.js";
import { loadVisibleCatalog } from "../../grants/visibleCatalog.js";
import { removeUploadSourcesOf } from "../support/uploads.js";
import type { ManagedTableDef } from "../../managed/types.js";
import { withWriter } from "../../managed/writerPool.js";
import { removeTable } from "../../uploads/service.js";
import { schemaFor } from "../../uploads/storage.js";
import { startV1Routes } from "../support/v1App.js";
import { prisma } from "../../utils/db/prisma.js";
import { auditRows } from "../support/sources.js";
import { randomUUID } from "crypto";
import {
  createManagedTable,
  changeManagedColumn,
} from "../../managed/service.js";

const ownerId = randomUUID();
const owner = callerOf(ownerId);
const actor = { actorId: ownerId, caller: owner };

let app: Awaited<ReturnType<typeof startV1Routes>>;
beforeAll(async () => {
  app = await startV1Routes();
});
afterEach(() => removeUploadSourcesOf([ownerId]));
afterAll(async () => {
  await prisma.source.deleteMany({ where: { createdBy: ownerId } });
  await app.close();
});

const customers: ManagedTableDef = {
  name: "customers",
  columns: [
    { name: "code", type: "text", nullable: false, unique: true },
    { name: "label", type: "text", nullable: true, unique: false },
  ],
};
const orders: ManagedTableDef = {
  name: "orders",
  columns: [
    { name: "customer", type: "text", nullable: true, unique: false },
    { name: "qty", type: "number", nullable: true, unique: false },
  ],
};

const setup = async (parent = customers, child = orders) => {
  const sourceId = await newUploadSource(owner);
  const p = await createManagedTable(actor, sourceId, parent);
  const c = await createManagedTable(actor, sourceId, child);
  const col = (t: typeof p, name: string) =>
    t.columns.find((x) => x.name === name)!;
  return { sourceId, p, c, col };
};

const relate = (
  sourceId: string,
  fromTableId: string,
  fromColumns: string[],
  toTableId: string,
  toColumns: string[]
) =>
  createRelation(
    sourceId,
    {
      name: "customer",
      fromTableId,
      fromColumns,
      toTableId,
      toColumns,
      toMany: false,
    },
    ownerId
  );

describe("foreign keys between managed tables", () => {
  it("creates a real foreign key: an orphan insert fails with 23503 at COMMIT", async () => {
    const { sourceId, p, c } = await setup();
    await insertRows(sourceId, "customers", [{ code: "a" }]);
    const rel = await relate(sourceId, c.id, ["customer"], p.id, ["code"]);
    expect(rel.enforced).toBe(true);
    const insert = (v: string) =>
      withWriter((client) =>
        client.query(
          `INSERT INTO "${schemaFor(sourceId)}"."orders" ("customer") VALUES ($1)`,
          [v]
        )
      );
    await insert("a");
    // Deferred: the statement passes and the commit fails.
    await expect(insert("zzz")).rejects.toMatchObject({
      name: "CommitFailedError",
      cause: { code: "23503" },
    });
    expect(
      (await auditRows(rel.id)).map((r) => r.payload.metadata?.event)
    ).toContain("zeteo.managed_relation.created");
  });

  it("stays a declared relation from a managed table to a file table", async () => {
    const sourceId = await newUploadSource(owner);
    const c = await createManagedTable(actor, sourceId, orders);
    const seed = await prisma.sourceTable.findFirstOrThrow({
      where: { sourceId, name: "seed" },
      include: { columns: true },
    });
    const rel = await relate(sourceId, c.id, ["qty"], seed.id, ["a"]);
    expect(rel.enforced).toBe(false);
  });

  it("refuses a multi-column relation between managed tables with 422", async () => {
    const { sourceId, p, c } = await setup();
    await expect(
      relate(sourceId, c.id, ["customer", "qty"], p.id, ["code", "label"])
    ).rejects.toMatchObject({ statusCode: 422 });
  });

  it("refuses a target that is neither key nor unique: 422 foreign_key_target_invalid", async () => {
    const { sourceId, p, c } = await setup();
    await expect(
      relate(sourceId, c.id, ["customer"], p.id, ["label"])
    ).rejects.toMatchObject({
      statusCode: 422,
      code: "foreign_key_target_invalid",
    });
  });

  it("refuses existing orphans with 409 constraint_invalid and the count", async () => {
    const { sourceId, p, c } = await setup();
    await insertRows(sourceId, "orders", [
      { customer: "x" },
      { customer: "y" },
      { customer: null },
    ]);
    await expect(
      relate(sourceId, c.id, ["customer"], p.id, ["code"])
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "constraint_invalid",
      details: { column: "customer", constraint: "foreign_key", count: 2 },
    });
    expect(await prisma.relation.count({ where: { sourceId } })).toBe(0);
  });

  it("drops the constraint when the relation is removed", async () => {
    const { sourceId, p, c } = await setup();
    const rel = await relate(sourceId, c.id, ["customer"], p.id, ["code"]);
    await deleteRelation(sourceId, rel.id, ownerId);
    expect(await prisma.relation.count({ where: { sourceId } })).toBe(0);
    await withWriter((client) =>
      client.query(
        `INSERT INTO "${schemaFor(sourceId)}"."orders" ("customer") VALUES ('free')`
      )
    );
    expect(
      (await auditRows(rel.id)).map((r) => r.payload.metadata?.event)
    ).toContain("zeteo.managed_relation.deleted");
  });

  it("refuses to delete a referenced table with 409 table_referenced", async () => {
    const { sourceId, p, c } = await setup();
    await relate(sourceId, c.id, ["customer"], p.id, ["code"]);
    await expect(removeTable(owner, sourceId, p.id)).rejects.toMatchObject({
      statusCode: 409,
      code: "table_referenced",
    });
  });

  it("follows a renamed column: relations of the source keep resolving", async () => {
    const { sourceId, p, c, col } = await setup();
    const rel = await relate(sourceId, c.id, ["customer"], p.id, ["code"]);
    await changeManagedColumn(actor, sourceId, p.id, col(p, "code").id, {
      name: "ref",
    });
    await changeManagedColumn(actor, sourceId, c.id, col(c, "customer").id, {
      name: "buyer",
    });
    const stored = await prisma.relation.findUniqueOrThrow({
      where: { id: rel.id },
    });
    expect(stored).toMatchObject({
      fromColumns: ["buyer"],
      toColumns: ["ref"],
      enforced: true,
    });
    const slug = (
      await prisma.source.findUniqueOrThrow({ where: { id: sourceId } })
    ).slug;
    const catalog = await loadVisibleCatalog(slug, {
      sourceIds: new Set([sourceId]),
      tableAccess: () => "all",
      rowRule: () => undefined,
      allows: () => true,
    });
    const visible = catalog!.relations.find((r) => r.id === rel.id)!;
    expect(visible).toMatchObject({
      fromColumns: ["buyer"],
      toColumns: ["ref"],
    });
    const names = (id: string) =>
      catalog!.tables.find((t) => t.id === id)!.columns.map((x) => x.name);
    expect(names(c.id)).toContain("buyer");
    expect(names(p.id)).toContain("ref");
    // the constraint is still live under the new names
    await expect(
      withWriter((client) =>
        client.query(
          `INSERT INTO "${schemaFor(sourceId)}"."orders" ("buyer") VALUES ('nope')`
        )
      )
    ).rejects.toMatchObject({ cause: { code: "23503" } });
  });

  it("refuses to drop a column an enforced relation uses", async () => {
    const { sourceId, p, c, col } = await setup();
    await relate(sourceId, c.id, ["customer"], p.id, ["code"]);
    const { dropManagedColumn } = await import("../../managed/service.js");
    await expect(
      dropManagedColumn(actor, sourceId, c.id, col(c, "customer").id)
    ).rejects.toMatchObject({ code: "column_referenced" });
  });

  it("refuses to retype either end of an enforced relation, or to drop unique from its target", async () => {
    const { sourceId, p, c, col } = await setup();
    await relate(sourceId, c.id, ["customer"], p.id, ["code"]);
    await expect(
      changeManagedColumn(actor, sourceId, c.id, col(c, "customer").id, {
        type: "uuid",
      })
    ).rejects.toMatchObject({ statusCode: 409, code: "column_referenced" });
    await expect(
      changeManagedColumn(actor, sourceId, p.id, col(p, "code").id, {
        type: "uuid",
      })
    ).rejects.toMatchObject({ statusCode: 409, code: "column_referenced" });
    await expect(
      changeManagedColumn(actor, sourceId, p.id, col(p, "code").id, {
        unique: false,
      })
    ).rejects.toMatchObject({ statusCode: 409, code: "column_referenced" });
  });
});
