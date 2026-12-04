import { withinRedisTimeout } from "../utils/redisTimeout.js";
import { recordInterruptedExport } from "../engine/record.js";
import { withTransaction } from "../utils/transaction.js";
import { EXPORT_TIMEOUT_MS } from "../engine/limits.js";
import { logger } from "../utils/logger.js";
import { redis } from "../utils/redis.js";
import { db } from "../utils/db/index.js";
import { randomUUID } from "crypto";
import env from "../env.js";
import {
  deleteExpiredStagings,
  deleteOrphanStagingTables,
} from "../uploads/staging.js";

/** An export still running this long after it started has lost its process: its limit, plus a margin for its end to be recorded. */
export const INTERRUPTED_AFTER_MS = EXPORT_TIMEOUT_MS + 5 * 60_000;
export const HOUSEKEEPING_INTERVAL_MS = 60 * 60_000;
export const HOUSEKEEPING_LOCK_SECONDS = 10 * 60;
/** The first sweep comes this long after start, plus up to `FIRST_SWEEP_JITTER_MS`, so replicas started together spread out. */
export const FIRST_SWEEP_DELAY_MS = 60_000;
export const FIRST_SWEEP_JITTER_MS = 60_000;
/** Months of `query_runs` partitions kept ready past this one, so a run always has one while the job is down for less than that. */
export const PARTITION_MONTHS_AHEAD = 3;
const BATCH_SIZE = 1000;
const STOP_WAIT_MS = 10_000;
const DAY_MS = 24 * 60 * 60_000;

const LOCK_KEY = "zeteo:job:runs-housekeeping";

// Deletes the lock only while it is still this holder's.
const RELEASE = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) end return 0`;

/**
 * Marks exports still `running` after `INTERRUPTED_AFTER_MS` as failed with
 * `interrupted`, each with its `zeteo.export.run` entry. One that fails to
 * close is logged and the rest go on. Returns how many it closed.
 */
export const closeInterruptedExports = async (
  now: Date = new Date()
): Promise<number> => {
  const cutoff = new Date(now.getTime() - INTERRUPTED_AFTER_MS);
  let closed = 0;
  let after: string | undefined;
  for (;;) {
    const rows = await db.queryRuns.listRunningExportsBefore(
      cutoff,
      after,
      BATCH_SIZE
    );
    for (const row of rows) {
      try {
        // `sourceId` is never null here: the list asks for exports with one.
        const done = await recordInterruptedExport(
          { ...row, sourceId: row.sourceId as string },
          now
        );
        if (done) closed += 1;
      } catch (err) {
        logger.error(
          { err, runId: row.id },
          "closing an interrupted export failed"
        );
      }
    }
    if (rows.length < BATCH_SIZE) return closed;
    after = rows[rows.length - 1]!.id;
  }
};

/** The first instant of `date`'s UTC month, `offset` months on. */
export const monthStart = (date: Date, offset = 0): Date =>
  new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + offset, 1));

/** `query_runs_YYYY_MM`, the partition of the UTC month starting at `month`. */
export const partitionName = (month: Date): string =>
  `query_runs_${month.toISOString().slice(0, 7).replace("-", "_")}`;

export interface PartitionRun {
  created: string[];
  dropped: string[];
}

/**
 * Keeps `query_runs`' monthly partitions: creates those from this month
 * through `PARTITION_MONTHS_AHEAD` ahead that are missing, and drops each one
 * that ended `days` or more before `now` (0 drops none), with its runs. One
 * holding an export still `running` is kept until it is closed. Each change is
 * its own transaction; one that fails is logged and the rest go on. Writes no
 * audit entries: Tereo's audit log is the lasting record.
 */
export const maintainRunPartitions = async (
  days: number,
  now: Date = new Date()
): Promise<PartitionRun> => {
  const existing = await db.queryRuns.listPartitions();
  const names = new Set(existing.map((p) => p.name));
  const created: string[] = [];
  for (let i = 0; i <= PARTITION_MONTHS_AHEAD; i++) {
    const from = monthStart(now, i);
    const name = partitionName(from);
    if (names.has(name)) continue;
    try {
      await withTransaction((tx) =>
        db.queryRuns.createPartition(name, from, monthStart(now, i + 1), tx)
      );
      created.push(name);
    } catch (err) {
      logger.error(
        { err, partition: name },
        "creating a runs partition failed"
      );
    }
  }
  const dropped: string[] = [];
  if (days <= 0) return { created, dropped };
  const cutoff = now.getTime() - days * DAY_MS;
  for (const partition of existing) {
    if (partition.to.getTime() > cutoff) continue;
    if (!db.queryRuns.PARTITION_NAME.test(partition.name)) continue;
    try {
      const gone = await withTransaction(async (tx) => {
        if (await db.queryRuns.partitionHasRunning(partition.name, tx)) {
          return false;
        }
        await db.queryRuns.dropPartition(partition.name, tx);
        return true;
      });
      if (gone) dropped.push(partition.name);
    } catch (err) {
      logger.error(
        { err, partition: partition.name },
        "dropping a runs partition failed"
      );
    }
  }
  return { created, dropped };
};

/** One tick: its steps (exports, run partitions, expired file stagings), under the lock. A Redis failure skips the tick. */
export const runHousekeeping = async (
  now: Date = new Date(),
  shouldStop: () => boolean = () => false
): Promise<void> => {
  const token = randomUUID();
  try {
    const got = await withinRedisTimeout(
      redis.set(LOCK_KEY, token, "EX", HOUSEKEEPING_LOCK_SECONDS, "NX")
    );
    if (got !== "OK") return;
  } catch (err) {
    logger.warn({ err }, "runs housekeeping skipped: the lock was unavailable");
    return;
  }
  try {
    const closed = await closeInterruptedExports(now);
    if (closed > 0) logger.info({ closed }, "closed interrupted exports");
    if (shouldStop()) return;
    const partitions = await maintainRunPartitions(
      env.QUERY_RUNS_RETENTION_DAYS,
      now
    );
    if (partitions.created.length > 0 || partitions.dropped.length > 0) {
      logger.info(partitions, "maintained query run partitions");
    }
    if (shouldStop()) return;
    const stagings = await deleteExpiredStagings(now);
    if (stagings > 0)
      logger.info({ stagings }, "deleted expired file stagings");
    const orphans = await deleteOrphanStagingTables(now);
    if (orphans > 0) logger.info({ orphans }, "dropped orphan staging tables");
  } catch (err) {
    logger.error({ err }, "runs housekeeping failed");
  } finally {
    try {
      await withinRedisTimeout(redis.eval(RELEASE, 1, LOCK_KEY, token));
    } catch (err) {
      // The lock expires by itself.
      logger.warn({ err }, "runs housekeeping lock not released");
    }
  }
};

/**
 * Starts the job: a first sweep 60 to 120 seconds after start, then one every
 * hour. The returned function stops it and waits briefly for a sweep in
 * progress.
 */
export const startRunsHousekeepingJob = (): (() => Promise<void>) => {
  let stopped = false;
  let sweeping: Promise<void> | null = null;
  const sweep = () => {
    if (sweeping || stopped) return;
    sweeping = runHousekeeping(new Date(), () => stopped)
      .catch((err: unknown) => {
        logger.error({ err }, "runs housekeeping sweep failed");
      })
      .finally(() => {
        sweeping = null;
      });
  };
  const first = setTimeout(
    sweep,
    FIRST_SWEEP_DELAY_MS + Math.floor(Math.random() * FIRST_SWEEP_JITTER_MS)
  );
  const timer = setInterval(sweep, HOUSEKEEPING_INTERVAL_MS);
  // The job must not keep the process alive.
  first.unref();
  timer.unref();
  return async () => {
    stopped = true;
    clearTimeout(first);
    clearInterval(timer);
    if (!sweeping) return;
    let wait: NodeJS.Timeout | undefined;
    await Promise.race([
      sweeping,
      new Promise<void>((resolve) => {
        wait = setTimeout(resolve, STOP_WAIT_MS);
      }),
    ]);
    clearTimeout(wait);
  };
};
