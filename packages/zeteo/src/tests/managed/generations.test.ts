// @module-tag int
// @module-tag platform
import { addManagedColumn, createManagedTable } from "../../managed/service.js";
import { bumpGeneration, generationsOf } from "../../managed/generations.js";
import { deleteRow, insertRows, updateRow } from "../../managed/rows.js";
import { initializeTereo, stopTereo } from "../../utils/tereo.js";
import { removeUploadSourcesOf } from "../support/uploads.js";
import { closeAllSourcePools } from "../../sources/pools.js";
import { saveMergedTable } from "../../uploads/merged.js";
import { removeRunsOf } from "../support/queries.js";
import { startV1Routes } from "../support/v1App.js";
import { prisma } from "../../utils/db/prisma.js";
import { redis } from "../../utils/redis.js";
import { randomUUID } from "crypto";
import {
  clearDashboardKeys,
  runOnDashboard,
} from "../support/dashboardRuns.js";
import {
  callerOf,
  grantOn,
  newUploadSource,
  writerCaller,
} from "../support/managed.js";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const ownerId = randomUUID();
const owner = callerOf(ownerId);
const writer = writerCaller();
let sourceId: string;
let tableId: string;
type Seeded = Parameters<typeof runOnDashboard>[1];
let seeded: Seeded;

let app: Awaited<ReturnType<typeof startV1Routes>>;
beforeAll(async () => {
  app = await startV1Routes();
  await initializeTereo();
  sourceId = await newUploadSource(owner);
  tableId = (
    await createManagedTable({ actorId: ownerId, caller: owner }, sourceId, {
      name: "notes",
      primaryKey: "code",
      columns: [
        { name: "code", type: "text", nullable: false, unique: false },
        { name: "label", type: "text", nullable: true, unique: false },
      ],
    })
  ).id;
  await grantOn(tableId, writer.userId, ownerId, { canWrite: true });
  const source = await prisma.source.findUniqueOrThrow({
    where: { id: sourceId },
  });
  const query = {
    source: source.slug,
    from: "notes",
    select: ["code", "label"],
  };
  const saved = await prisma.savedQuery.create({
    data: {
      ownerId,
      createdBy: ownerId,
      updatedBy: ownerId,
      sourceId,
      name: `gen-${randomUUID()}`,
      query,
    },
    select: { id: true },
  });
  const dashboard = await prisma.dashboard.create({
    data: {
      ownerId,
      createdBy: ownerId,
      updatedBy: ownerId,
      name: `gen-${randomUUID()}`,
    },
    select: { id: true },
  });
  seeded = {
    savedQuery: { id: saved.id, sourceId },
    dashboardId: dashboard.id,
    query,
  };
});
afterEach(async () => {
  vi.restoreAllMocks();
  await clearDashboardKeys();
});
afterAll(async () => {
  await prisma.dashboard.deleteMany({ where: { id: seeded.dashboardId } });
  await removeRunsOf([ownerId]);
  await removeUploadSourcesOf([ownerId]);
  await closeAllSourcePools();
  await stopTereo();
  await redis.del(`zeteo:tablegen:${tableId}`);
  await app.close();
});

const generation = async () => (await generationsOf([tableId]))![tableId]!;
const run = () => runOnDashboard(ownerId, seeded);

describe("managed table cache generations", () => {
  it("a dashboard panel shows a new row on the next run after an insert", async () => {
    const before = await run();
    expect(before.rows).toEqual([]);
    expect((await run()).cachedAt).toEqual(expect.any(String));
    await insertRows(writer, sourceId, tableId, [{ code: "a", label: "A" }]);
    const after = await run();
    expect(after.cachedAt).toBeUndefined();
    expect(after.rows).toEqual([["a", "A"]]);
  });

  it("a count-only panel, which touches no column, shows the new count after an insert", async () => {
    const source = await prisma.source.findUniqueOrThrow({
      where: { id: sourceId },
    });
    const query = {
      source: source.slug,
      from: "notes",
      select: [{ count: "*" }],
    };
    const saved = await prisma.savedQuery.create({
      data: {
        ownerId,
        createdBy: ownerId,
        updatedBy: ownerId,
        sourceId,
        name: `gen-${randomUUID()}`,
        query,
      },
      select: { id: true },
    });
    const counting: Seeded = {
      savedQuery: { id: saved.id, sourceId },
      dashboardId: seeded.dashboardId,
      query: query as unknown as Seeded["query"],
    };
    const count = async () => runOnDashboard(ownerId, counting);
    const before = await count();
    expect((await count()).cachedAt).toEqual(expect.any(String));
    await insertRows(writer, sourceId, tableId, [{ code: "c1", label: "C" }]);
    const after = await count();
    expect(after.cachedAt).toBeUndefined();
    expect(Number(after.rows[0]![0])).toBe(Number(before.rows[0]![0]) + 1);
    await deleteRow(writer, sourceId, tableId, "c1");
  });

  it("an update and a delete each show on the next run", async () => {
    await insertRows(writer, sourceId, tableId, [{ code: "u", label: "one" }]);
    expect((await run()).rows).toContainEqual(["u", "one"]);
    await updateRow(writer, sourceId, tableId, "u", { label: "two" });
    expect((await run()).rows).toContainEqual(["u", "two"]);
    await deleteRow(writer, sourceId, tableId, "u");
    expect((await run()).rows).not.toContainEqual(["u", "two"]);
  });

  it("a panel over a merged table shows a write to its managed member on the next run", async () => {
    const other = await createManagedTable(
      { actorId: ownerId, caller: owner },
      sourceId,
      {
        name: "more_notes",
        primaryKey: "code",
        columns: [
          { name: "code", type: "text", nullable: false, unique: false },
          { name: "label", type: "text", nullable: true, unique: false },
        ],
      }
    );
    await saveMergedTable(owner, sourceId, {
      name: "all_notes",
      labelColumn: "which",
      members: [
        { tableId, label: "notes" },
        { tableId: other.id, label: "more" },
      ],
      columns: [{ name: "code", fromName: "code", include: true }],
    });
    const source = await prisma.source.findUniqueOrThrow({
      where: { id: sourceId },
    });
    const query = {
      source: source.slug,
      from: "all_notes",
      select: ["code"],
    };
    const saved = await prisma.savedQuery.create({
      data: {
        ownerId,
        createdBy: ownerId,
        updatedBy: ownerId,
        sourceId,
        name: `gen-${randomUUID()}`,
        query,
      },
      select: { id: true },
    });
    const merged: Seeded = {
      savedQuery: { id: saved.id, sourceId },
      dashboardId: seeded.dashboardId,
      query: query as unknown as Seeded["query"],
    };
    const runMerged = () => runOnDashboard(ownerId, merged);
    await runMerged();
    expect((await runMerged()).cachedAt).toEqual(expect.any(String));
    await grantOn(other.id, writer.userId, ownerId, { canWrite: true });
    await insertRows(writer, sourceId, other.id, [{ code: "m1" }]);
    const after = await runMerged();
    expect(after.cachedAt).toBeUndefined();
    expect(after.rows).toContainEqual(["m1"]);
    await redis.del(`zeteo:tablegen:${other.id}`);
  });

  it("a failed write leaves the generation alone", async () => {
    const before = await generation();
    await expect(
      updateRow(writer, sourceId, tableId, "missing", { label: "x" })
    ).rejects.toThrow();
    await expect(
      deleteRow(writer, sourceId, tableId, "missing")
    ).rejects.toThrow();
    expect(await generation()).toBe(before);
  });

  it("a schema change bumps the generation", async () => {
    const before = await generation();
    await addManagedColumn(
      { actorId: ownerId, caller: owner },
      sourceId,
      tableId,
      {
        name: "extra",
        type: "text",
        nullable: true,
        unique: false,
      }
    );
    expect(await generation()).toBe(before + 1);
  });

  it("with Redis failing, a run is served without the cache", async () => {
    await run();
    vi.spyOn(redis, "mget").mockRejectedValue(new Error("redis down"));
    const first = await run();
    const second = await run();
    expect(first.cachedAt).toBeUndefined();
    expect(second.cachedAt).toBeUndefined();
    expect(await generationsOf([tableId])).toBeNull();
  });

  it("bumpGeneration never throws when Redis fails", async () => {
    vi.spyOn(redis, "incr").mockRejectedValue(new Error("redis down"));
    await expect(bumpGeneration(tableId)).resolves.toBeUndefined();
  });
});
