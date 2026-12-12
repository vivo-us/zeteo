// @module-tag int
// @module-tag platform
import { deleteRow, insertRows, updateRow } from "../../managed/rows.js";
import { removeUploadSourcesOf } from "../support/uploads.js";
import type { ManagedTableDef } from "../../managed/types.js";
import { presentSourceById } from "../../sources/present.js";
import { addManagedColumn } from "../../managed/service.js";
import { sweepManagedQuota } from "../../managed/quota.js";
import { storedBytes } from "../../uploads/storage.js";
import { startV1Routes } from "../support/v1App.js";
import { prisma } from "../../utils/db/prisma.js";
import { redis } from "../../utils/redis.js";
import { randomUUID } from "crypto";
import env from "../../env.js";
import {
  callerOf,
  grantOn,
  newManagedTable,
  writerCaller,
} from "../support/managed.js";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";

const def: ManagedTableDef = {
  name: "notes",
  primaryKey: "code",
  columns: [
    { name: "code", type: "text", nullable: false, unique: false },
    { name: "label", type: "text", nullable: true, unique: false },
  ],
};
const WRITTEN = "zeteo:managed:written";

const ownerA = callerOf(randomUUID());
const ownerB = callerOf(randomUUID());
const writer = writerCaller();
let a: { sourceId: string; tableId: string };
let b: { sourceId: string; tableId: string };
const quota = env.UPLOAD_QUOTA_BYTES;

let app: Awaited<ReturnType<typeof startV1Routes>>;
beforeAll(async () => {
  app = await startV1Routes();
  a = await newManagedTable(ownerA, def);
  b = await newManagedTable(ownerB, def);
  for (const [t, o] of [
    [a, ownerA],
    [b, ownerB],
  ] as const) {
    await grantOn(t.tableId, writer.userId, o.userId, { canWrite: true });
  }
});
// Redis is shared across files: a sweep lock left by another file would make
// every sweep here skip.
beforeEach(async () => {
  await redis.del("zeteo:managed:quota-sweep");
});
afterEach(async () => {
  env.UPLOAD_QUOTA_BYTES = quota;
  await redis.del(WRITTEN, "zeteo:managed:quota-sweep");
});
afterAll(async () => {
  await removeUploadSourcesOf([ownerA.userId, ownerB.userId]);
  await app.close();
});

const blockedAt = async (sourceId: string) =>
  (await prisma.source.findUniqueOrThrow({ where: { id: sourceId } }))
    .writesBlockedAt;
const insert = (t: typeof a, code: string, label = "x".repeat(200)) =>
  insertRows(writer, t.sourceId, t.tableId, [{ code, label }]);

describe("storage quota", () => {
  it("blocks inserts and updates past the quota, still allows deletes, and lifts after a sweep", async () => {
    await insert(a, "keep");
    await insert(b, "keep");
    // Both owners sit exactly at the quota; only A grows past it.
    env.UPLOAD_QUOTA_BYTES = Math.max(
      await storedBytes(ownerA.userId),
      await storedBytes(ownerB.userId)
    );
    await insertRows(
      writer,
      a.sourceId,
      a.tableId,
      Array.from({ length: 400 }, (_, i) => ({
        code: `r${i}`,
        label: "y".repeat(200),
      }))
    );
    await insert(b, "again");
    const measuredAt = async () =>
      (await prisma.source.findUniqueOrThrow({ where: { id: a.sourceId } }))
        .sizeMeasuredAt;
    const measuredBefore = await measuredAt();
    await sweepManagedQuota();
    // The sweep measures owners; it records no size the view would discard.
    expect(await measuredAt()).toEqual(measuredBefore);
    expect(await blockedAt(a.sourceId)).not.toBeNull();
    expect(await blockedAt(b.sourceId)).toBeNull();
    expect((await presentSourceById(a.sourceId)).writesBlockedAt).toEqual(
      expect.any(String)
    );
    expect((await presentSourceById(b.sourceId)).writesBlockedAt).toBeNull();

    await expect(insert(a, "new")).rejects.toMatchObject({
      statusCode: 409,
      code: "quota_exceeded",
    });
    await expect(
      updateRow(writer, a.sourceId, a.tableId, "keep", { label: "z" })
    ).rejects.toMatchObject({ statusCode: 409, code: "quota_exceeded" });
    await expect(
      addManagedColumn(
        { actorId: ownerA.userId, caller: ownerA },
        a.sourceId,
        a.tableId,
        {
          name: "extra",
          type: "text",
          nullable: false,
          unique: false,
          default: { value: "d" },
        }
      )
    ).rejects.toMatchObject({ statusCode: 409, code: "quota_exceeded" });
    // Another owner's source is unaffected.
    await insert(b, "more");

    for (let i = 0; i < 400; i++) {
      await deleteRow(writer, a.sourceId, a.tableId, `r${i}`);
    }
    await prisma.$executeRawUnsafe(
      `VACUUM FULL "zu_${a.sourceId.replace(/-/g, "")}"."notes"`
    );
    await sweepManagedQuota();
    expect(await blockedAt(a.sourceId)).toBeNull();
    await insert(a, "after");
  });

  it("measures only written or already blocked owners", async () => {
    env.UPLOAD_QUOTA_BYTES = 1;
    await sweepManagedQuota();
    expect(await blockedAt(a.sourceId)).toBeNull();
    expect(await blockedAt(b.sourceId)).toBeNull();
  });

  it("unblocks an owner who freed bytes without deleting a row", async () => {
    const c = callerOf(randomUUID());
    const t = await newManagedTable(c, def);
    await grantOn(t.tableId, writer.userId, c.userId, { canWrite: true });
    try {
      await insert(t, "k");
      env.UPLOAD_QUOTA_BYTES = await storedBytes(c.userId);
      await insertRows(
        writer,
        t.sourceId,
        t.tableId,
        Array.from({ length: 400 }, (_, i) => ({
          code: `r${i}`,
          label: "y".repeat(200),
        }))
      );
      await sweepManagedQuota();
      expect(await blockedAt(t.sourceId)).not.toBeNull();

      await prisma.$executeRawUnsafe(
        `DROP TABLE "zu_${t.sourceId.replace(/-/g, "")}"."notes"`
      );
      expect(await redis.scard(WRITTEN)).toBe(0);
      await sweepManagedQuota();
      expect(await blockedAt(t.sourceId)).toBeNull();
    } finally {
      await removeUploadSourcesOf([c.userId]);
    }
  });
});
