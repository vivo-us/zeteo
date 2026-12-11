// @module-tag int
// @module-tag platform
// @module-tag race
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { callerOf, newManagedTable } from "../support/managed.js";
import { removeUploadSourcesOf } from "../support/uploads.js";
import { addManagedColumn } from "../../managed/service.js";
import { withWriter } from "../../managed/writerPool.js";
import { schemaFor } from "../../uploads/storage.js";
import { startV1Routes } from "../support/v1App.js";
import { prisma } from "../../utils/db/prisma.js";
import { randomUUID } from "crypto";

const ownerId = randomUUID();
const owner = callerOf(ownerId);

let app: Awaited<ReturnType<typeof startV1Routes>>;

beforeAll(async () => {
  app = await startV1Routes();
});
afterEach(() => removeUploadSourcesOf([ownerId]));
afterAll(async () => {
  await prisma.source.deleteMany({ where: { createdBy: ownerId } });
  await app.close();
});

describe("a schema change against a writer", () => {
  it("answers 503 upload_source_busy after about 5 s while a writer transaction holds the table, and changes nothing", async () => {
    const { sourceId, tableId } = await newManagedTable(owner, {
      name: "deals",
      columns: [{ name: "title", type: "text", nullable: true, unique: false }],
    });
    const schema = schemaFor(sourceId);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const holding = new Promise<void>((resolve) => (locked = resolve));
    const writer = withWriter(async (client) => {
      await client.query(
        `INSERT INTO "${schema}"."deals" ("title") VALUES ('x')`
      );
      locked();
      await held;
    });
    await holding;
    const started = Date.now();
    const err = await addManagedColumn(
      { actorId: ownerId, caller: owner },
      sourceId,
      tableId,
      { name: "region", type: "text", nullable: true, unique: false }
    ).catch((e: unknown) => e as { statusCode: number; code: string });
    const took = Date.now() - started;
    release();
    await writer;
    expect(err).toMatchObject({ statusCode: 503, code: "upload_source_busy" });
    expect(took).toBeGreaterThanOrEqual(4500);
    expect(took).toBeLessThan(9000);
    expect(
      await prisma.sourceColumn.count({ where: { tableId, name: "region" } })
    ).toBe(0);
    const physical = await prisma.$queryRawUnsafe<
      Array<{ column_name: string }>
    >(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = '${schema}' AND table_name = 'deals'`
    );
    expect(physical.map((c) => c.column_name)).not.toContain("region");
  }, 30_000);
});
