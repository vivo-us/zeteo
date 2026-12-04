// @module-tag int
// @module-tag platform
// @module-tag job
import type { RunOutcome } from "../../../prisma/generated/client/index.js";
import { sourceSettings, uniqueSlug } from "../support/sources.js";
import { initializeTereo, stopTereo } from "../../utils/tereo.js";
import { auditRows, removeSources } from "../support/sources.js";
import { sealSettings } from "../../utils/crypto/envelope.js";
import { removeRunsOf } from "../support/queries.js";
import { prisma } from "../../utils/db/prisma.js";
import { logger } from "../../utils/logger.js";
import { db } from "../../utils/db/index.js";
import { redis } from "../../utils/redis.js";
import { randomUUID } from "crypto";
import {
  INTERRUPTED_AFTER_MS,
  closeInterruptedExports,
  maintainRunPartitions,
  monthStart,
  partitionName,
  runHousekeeping,
  startRunsHousekeepingJob,
} from "../../jobs/runsHousekeeping.js";
import {
  deleteExpiredStagings,
  deleteOrphanStagingTables,
} from "../../uploads/staging.js";
import {
  createStagingTable,
  STAGING_SCHEMA,
  stagingNameAt,
} from "../../uploads/storage.js";
import {
  recordExportEnd,
  recordInterruptedExport,
} from "../../engine/record.js";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
// Far in the past, so the sweeps cannot touch runs other tests create.
const NOW = new Date("2020-06-01T12:00:00.000Z");

describe("runs housekeeping", () => {
  let sourceId: string;
  const users: string[] = [];

  /** A run of a fresh user, created `ageMs` before NOW. */
  const newRun = async (
    ageMs: number,
    extra: {
      outcome?: RunOutcome;
      entryPoint?: "api" | "export";
      rowCount?: number | null;
      savedQueryId?: string;
    } = {}
  ) => {
    const userId = randomUUID();
    users.push(userId);
    return prisma.queryRun.create({
      data: {
        userId,
        sourceId,
        entryPoint: extra.entryPoint ?? "export",
        query: { from: "customers" },
        durationMs: 0,
        rowCount: extra.rowCount ?? null,
        outcome: extra.outcome ?? "running",
        errorCode: null,
        savedQueryId: extra.savedQueryId ?? null,
        createdAt: new Date(NOW.getTime() - ageMs),
      },
    });
  };
  const reload = (id: string) =>
    prisma.queryRun.findFirstOrThrow({ where: { id } });

  // query_runs has partitions from the migration's month on only: the runs
  // these tests date around NOW need their own, which only they use.
  const oldMonths = () =>
    Array.from({ length: 48 }, (_, i) =>
      monthStart(new Date("2017-01-01T00:00:00Z"), i)
    );
  const ensureOldPartitions = async () => {
    for (const month of oldMonths()) {
      await prisma.$transaction((tx) =>
        db.queryRuns.createPartition(
          partitionName(month),
          month,
          monthStart(month, 1),
          tx
        )
      );
    }
  };
  const partitionNames = async () =>
    (await db.queryRuns.listPartitions()).map((p) => p.name);

  beforeEach(ensureOldPartitions);

  beforeAll(async () => {
    await initializeTereo();
    sourceId = randomUUID();
    await prisma.source.create({
      data: {
        id: sourceId,
        slug: uniqueSlug("house"),
        name: "Housekeeping test",
        type: "postgres",
        sealedSettings: sealSettings(sourceSettings("ro"), sourceId) as object,
        schemas: ["sales"],
        createdBy: randomUUID(),
        updatedBy: randomUUID(),
      },
    });
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    await redis.del("zeteo:job:runs-housekeeping");
    await removeRunsOf(users.splice(0));
  });
  afterAll(async () => {
    for (const month of oldMonths()) {
      await prisma.$transaction((tx) =>
        db.queryRuns.dropPartition(partitionName(month), tx)
      );
    }
    await removeSources([sourceId]);
    await stopTereo();
  });

  describe("expired file stagings", () => {
    const stagingRow = async (expiresAt: Date) => {
      const table = await createStagingTable(2);
      const row = await prisma.uploadStaging.create({
        data: {
          ownerId: randomUUID(),
          kind: "csv",
          preview: [],
          tables: [
            { key: "csv", stagingTable: table, rowCount: 0, columnCount: 2 },
          ],
          expiresAt,
        },
      });
      return { id: row.id, table };
    };
    const tableExists = async (name: string) =>
      (
        await prisma.$queryRawUnsafe<unknown[]>(
          `SELECT 1 FROM information_schema.tables WHERE table_schema = $1 AND table_name = $2`,
          STAGING_SCHEMA,
          name
        )
      ).length === 1;

    it("deletes a staging past expiresAt and drops its table, and keeps a live one", async () => {
      const expired = await stagingRow(new Date(NOW.getTime() - MINUTE));
      const live = await stagingRow(new Date(NOW.getTime() + MINUTE));
      expect(await deleteExpiredStagings(NOW)).toBe(1);
      expect(
        await prisma.uploadStaging.findUnique({ where: { id: expired.id } })
      ).toBeNull();
      expect(await tableExists(expired.table)).toBe(false);
      expect(
        await prisma.uploadStaging.findUnique({ where: { id: live.id } })
      ).not.toBeNull();
      expect(await tableExists(live.table)).toBe(true);
      await prisma.uploadStaging.delete({ where: { id: live.id } });
      await prisma.$executeRawUnsafe(
        `DROP TABLE "${STAGING_SCHEMA}"."${live.table}"`
      );
    });

    it("drops an old staging table no row names, and keeps young and named ones", async () => {
      const make = async (at: Date) => {
        const name = stagingNameAt(at);
        await prisma.$executeRawUnsafe(
          `CREATE UNLOGGED TABLE "${STAGING_SCHEMA}"."${name}" ("row_no" integer)`
        );
        return name;
      };
      const old = await make(new Date(NOW.getTime() - 2 * 60 * MINUTE));
      const young = await make(new Date(NOW.getTime() - 5 * MINUTE));
      const namedName = await make(new Date(NOW.getTime() - 2 * 60 * MINUTE));
      const row = await prisma.uploadStaging.create({
        data: {
          ownerId: randomUUID(),
          kind: "csv",
          preview: [],
          tables: [{ key: "csv", stagingTable: namedName }],
          expiresAt: new Date(NOW.getTime() + MINUTE),
        },
      });
      expect(await deleteOrphanStagingTables(NOW)).toBeGreaterThanOrEqual(1);
      expect(await tableExists(old)).toBe(false);
      expect(await tableExists(young)).toBe(true);
      expect(await tableExists(namedName)).toBe(true);
      await prisma.uploadStaging.delete({ where: { id: row.id } });
      for (const name of [young, namedName]) {
        await prisma.$executeRawUnsafe(
          `DROP TABLE "${STAGING_SCHEMA}"."${name}"`
        );
      }
    });

    it("runs in the housekeeping tick", async () => {
      const expired = await stagingRow(new Date(NOW.getTime() - MINUTE));
      await runHousekeeping(NOW);
      expect(
        await prisma.uploadStaging.findUnique({ where: { id: expired.id } })
      ).toBeNull();
      expect(await tableExists(expired.table)).toBe(false);
    });
  });

  describe("closeInterruptedExports", () => {
    it("closes an export running 16 minutes with an entry by its user, and leaves one running 5 minutes", async () => {
      const old = await newRun(16 * MINUTE, { rowCount: 42 });
      const recent = await newRun(5 * MINUTE);
      expect(await closeInterruptedExports(NOW)).toBe(1);

      expect(await reload(old.id)).toMatchObject({
        outcome: "failed",
        errorCode: "interrupted",
        rowCount: 42,
        durationMs: 10 * MINUTE,
      });
      expect((await reload(recent.id)).outcome).toBe("running");
      const audit = (await auditRows(old.id)).map((r) => r.payload);
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({
        userId: old.userId,
        entityType: "query_run",
        metadata: {
          event: "zeteo.export.run",
          outcome: "failed",
          errorCode: "interrupted",
          rowCount: 42,
          sourceId: sourceId,
        },
      });
      expect(await auditRows(recent.id)).toHaveLength(0);
    });

    it("names the saved query an interrupted export ran in its entry", async () => {
      const saved = await prisma.savedQuery.create({
        data: {
          ownerId: randomUUID(),
          createdBy: randomUUID(),
          updatedBy: randomUUID(),
          sourceId,
          name: `house ${randomUUID()}`,
          query: { from: "customers" },
        },
      });
      const old = await newRun(16 * MINUTE, { savedQueryId: saved.id });
      expect(await closeInterruptedExports(NOW)).toBe(1);
      const audit = (await auditRows(old.id)).map((r) => r.payload);
      expect(audit).toHaveLength(1);
      expect(audit[0]!.metadata).toMatchObject({
        event: "zeteo.export.run",
        savedQueryId: saved.id,
      });
    });

    it("keeps a null row count, caps the duration at the export limit and ignores queries and closed exports", async () => {
      const old = await newRun(3 * DAY);
      const query = await newRun(3 * DAY, { entryPoint: "api" });
      const done = await newRun(3 * DAY, { outcome: "ok", rowCount: 3 });
      expect(INTERRUPTED_AFTER_MS).toBeGreaterThan(10 * MINUTE);
      expect(await closeInterruptedExports(NOW)).toBe(1);
      expect(await reload(old.id)).toMatchObject({
        rowCount: null,
        durationMs: 600_000,
      });
      expect((await reload(query.id)).outcome).toBe("running");
      expect((await reload(done.id)).outcome).toBe("ok");
    });

    it("leaves exactly one final state when the export ends while the sweep runs", async () => {
      const run = await newRun(16 * MINUTE);
      const [ended] = await Promise.all([
        recordExportEnd(
          run.id,
          { caller: { userId: run.userId }, sourceId },
          {
            durationMs: 1,
            rowCount: 7,
            outcome: "ok",
            errorCode: null,
            truncated: false,
          }
        ),
        closeInterruptedExports(NOW),
      ]);
      const final = await reload(run.id);
      const audit = (await auditRows(run.id)).map((r) => r.payload);
      expect(audit).toHaveLength(1);
      expect(audit[0]!.metadata.outcome).toBe(final.outcome);
      expect(final.outcome).toBe(ended ? "ok" : "failed");
    });

    const endOk = (runId: string, userId: string) =>
      recordExportEnd(
        runId,
        { caller: { userId }, sourceId },
        {
          durationMs: 1,
          rowCount: 7,
          outcome: "ok",
          errorCode: null,
          truncated: false,
        }
      );
    const exportRunEntries = async (id: string) =>
      (await auditRows(id)).filter(
        (r) => r.payload.metadata.event === "zeteo.export.run"
      );

    it("does not overwrite an export that ended first, from the stale row the sweep read", async () => {
      const stale = await newRun(16 * MINUTE);
      expect(await endOk(stale.id, stale.userId)).toBe(true);
      expect(await recordInterruptedExport({ ...stale, sourceId }, NOW)).toBe(
        false
      );
      expect(await reload(stale.id)).toMatchObject({
        outcome: "ok",
        rowCount: 7,
      });
      expect(await exportRunEntries(stale.id)).toHaveLength(1);
    });

    it("leaves the sweep's close in place when the export ends after it", async () => {
      const stale = await newRun(16 * MINUTE);
      expect(await recordInterruptedExport({ ...stale, sourceId }, NOW)).toBe(
        true
      );
      expect(await endOk(stale.id, stale.userId)).toBe(false);
      expect(await reload(stale.id)).toMatchObject({
        outcome: "failed",
        errorCode: "interrupted",
      });
      const entries = await exportRunEntries(stale.id);
      expect(entries).toHaveLength(1);
      expect(entries[0]!.payload.metadata.outcome).toBe("failed");
    });

    it("closes nothing a second time", async () => {
      await newRun(16 * MINUTE);
      expect(await closeInterruptedExports(NOW)).toBe(1);
      expect(await closeInterruptedExports(NOW)).toBe(0);
    });
  });

  describe("maintainRunPartitions", () => {
    it("drops the months that ended before the retention with their runs, and keeps later ones and one holding a running export", async () => {
      // NOW less 90 days is 2020-03-03: February ended before it, March did not.
      const february = await newRun(100 * DAY, { outcome: "ok" });
      const november = await newRun(200 * DAY, {
        outcome: "failed",
        entryPoint: "api",
      });
      const march = await newRun(91 * DAY, { outcome: "ok" });
      const running = await newRun(300 * DAY);
      const { dropped } = await maintainRunPartitions(90, NOW);
      expect(dropped).toEqual(
        expect.arrayContaining(["query_runs_2020_02", "query_runs_2019_11"])
      );
      expect(dropped).not.toContain("query_runs_2020_03");
      expect(dropped).not.toContain("query_runs_2019_08");
      const left = await prisma.queryRun.findMany({
        where: {
          id: { in: [february.id, november.id, march.id, running.id] },
        },
        select: { id: true },
      });
      expect(left.map((r) => r.id).sort()).toEqual(
        [march.id, running.id].sort()
      );
      const names = await partitionNames();
      expect(names).toContain("query_runs_2019_08");
      expect(names).not.toContain("query_runs_2020_02");
      expect(await auditRows(february.id)).toHaveLength(0);
    });

    it("creates the missing partitions of this month and the three ahead", async () => {
      await prisma.$transaction((tx) =>
        db.queryRuns.dropPartition("query_runs_2020_09", tx)
      );
      const { created } = await maintainRunPartitions(0, NOW);
      expect(created).toEqual(["query_runs_2020_09"]);
      expect(await partitionNames()).toEqual(
        expect.arrayContaining([
          "query_runs_2020_06",
          "query_runs_2020_07",
          "query_runs_2020_08",
          "query_runs_2020_09",
        ])
      );
      const september = await newRun(-100 * DAY, { outcome: "ok" });
      expect((await reload(september.id)).createdAt.toISOString()).toBe(
        "2020-09-09T12:00:00.000Z"
      );
    });

    it("keeps everything with a retention of 0", async () => {
      const old = await newRun(1000 * DAY, { outcome: "ok" });
      expect((await maintainRunPartitions(0, NOW)).dropped).toEqual([]);
      expect((await reload(old.id)).id).toBe(old.id);
    });
  });

  describe("runHousekeeping", () => {
    it("does nothing while another replica holds the lock", async () => {
      const old = await newRun(16 * MINUTE);
      await redis.set("zeteo:job:runs-housekeeping", "other", "EX", 60);
      await runHousekeeping(NOW);
      expect((await reload(old.id)).outcome).toBe("running");
      expect(await redis.get("zeteo:job:runs-housekeeping")).toBe("other");
    });

    it("skips the tick, logged and not thrown, when Redis fails", async () => {
      const old = await newRun(16 * MINUTE);
      vi.spyOn(redis, "set").mockRejectedValue(new Error("redis down"));
      const warn = vi.spyOn(logger, "warn");
      await expect(runHousekeeping(NOW)).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalled();
      expect((await reload(old.id)).outcome).toBe("running");
    });

    it("closes interrupted exports and releases the lock", async () => {
      const old = await newRun(16 * MINUTE);
      await runHousekeeping(NOW);
      expect((await reload(old.id)).errorCode).toBe("interrupted");
      expect(await redis.get("zeteo:job:runs-housekeeping")).toBeNull();
    });
  });

  describe("startRunsHousekeepingJob", () => {
    it("sweeps after its first delay, and not after the stop function resolves", async () => {
      vi.useFakeTimers({
        toFake: ["setTimeout", "setInterval", "clearTimeout", "clearInterval"],
      });
      // A held lock: the ticks do nothing but touch the lock.
      const set = vi
        .spyOn(redis, "set")
        .mockResolvedValue(null as unknown as "OK");
      const stop = startRunsHousekeepingJob();
      await vi.advanceTimersByTimeAsync(121_000);
      expect(set).toHaveBeenCalledTimes(1);
      await expect(stop()).resolves.toBeUndefined();
      await vi.advanceTimersByTimeAsync(3 * 3_600_000);
      expect(set).toHaveBeenCalledTimes(1);
    });
  });
});
