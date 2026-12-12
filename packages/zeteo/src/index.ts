import "./preload.js";
import { startInvalidations, stopInvalidations } from "./utils/invalidation.js";
import { closeHttpServer, tuneServerKeepAlive } from "./utils/httpServer.js";
import { closeRedisConnection, initializeRedis } from "./utils/redis.js";
import { getTereo, initializeTereo, stopTereo } from "./utils/tereo.js";
import { checkJsonSourceText } from "./row-rules/numbers.js";
import { checkUploadsSetup } from "./uploads/readerRole.js";
import { stopWriterPool } from "./managed/writerPool.js";
import { disconnectDatabase } from "./utils/db/index.js";
import { stopGoogleHandler } from "./google/handler.js";
import { startWorker, stopWorker } from "./worker.js";
import { stopSourcePools } from "./sources/pools.js";
import { shutdownOtel } from "./telemetry/index.js";
import { abortExports } from "./engine/export.js";
import { createServer, type Server } from "http";
import { setDraining } from "./utils/health.js";
import { logger } from "./utils/logger.js";
import env from "./env.js";
import {
  warnManagedWithoutUploads,
  checkWriterRole,
} from "./managed/writerRole.js";
import {
  closeWorkerHealthServer,
  setWorkerDraining,
  startWorkerHealthServer,
} from "./utils/workerHealth.js";

// In-flight HTTP requests get this long before they are cut off. The rest of
// the shutdown (Redis, the database) takes a moment more, so the default 25s
// fits the 30s that follow SIGTERM in a Kubernetes pod.
const DRAIN_TIMEOUT_MS = env.SHUTDOWN_TIMEOUT_SECONDS * 1000;
// Source calls still running once HTTP has drained belong to requests already
// cut off, so they get only a moment more within what is left of the grace.
const SOURCE_POOL_DRAIN_MS = 2_000;

/** Runs one named shutdown step, logging and keeping its failure rather than throwing it. */
export type ShutdownStep = (
  name: string,
  run: () => Promise<void>
) => Promise<void>;

/**
 * The first steps of a shutdown, in this order: every running export is
 * stopped at once, recorded as shutting down and its connection cut; then
 * HTTP drains within `drainMs`. An export may stream for ten minutes, which
 * no drain fits, so stopping exports first is what lets the drain end in
 * time. Draining before anything is torn down keeps handlers from failing
 * with "pool ended" or "client closed" mid-flight.
 */
export const drainRequests = async (
  step: ShutdownStep,
  server: Server | null,
  drainMs: number
): Promise<void> => {
  // Readiness drops first, so the load balancer stops sending requests.
  setDraining(true);
  await step("exports", async () => abortExports());
  if (server) {
    await step("http", async () => {
      await closeHttpServer(server, drainMs);
      logger.info("HTTP server closed");
    });
  }
};

export interface ServerInstance {
  start: () => Promise<void>;
  stop: () => Promise<void>;
  isRunning: () => boolean;
}

export interface AppServerOptions {
  /** Runs the scheduled catalogue refresh and the runs housekeeping (in a process whose role runs a worker); off for the test suite's shared server, whose sweeps would touch other tests' sources. */
  refreshJob?: boolean;
  /** Which parts run: `all` (default, from `ROLE`), `api` for HTTP only, `worker` for the jobs only. */
  role?: "all" | "api" | "worker";
}

export function createAppServer(
  port: number = env.PORT,
  { refreshJob = true, role = env.ROLE }: AppServerOptions = {}
): ServerInstance {
  const runsApi = role === "all" || role === "api";
  const runsWorker = role === "all" || role === "worker";
  let server: Server | null = null;
  let healthServer: Server | null = null;
  let running = false;
  let stopping: Promise<void> | null = null;
  let jobsStarted = false;

  return {
    start: async () => {
      if (running) throw new Error("Server is already running");
      // A grant's row rule is read with each number's source text
      // (`markRounded`): refuse to start on a runtime that does not give it.
      checkJsonSourceText();
      running = true;
      setWorkerDraining(false);
      // Uploads' data sits beside Zeteo's own: refuse to start with a
      // reader URL Zeteo cannot use, a database too old or where Zeteo cannot
      // create schemas, or a reader role that can read Zeteo's schemas.
      if (env.UPLOADS_READER_URL) await checkUploadsSetup();
      // Managed tables are written through their own limited login.
      if (env.MANAGED_WRITER_URL) {
        warnManagedWithoutUploads();
        await checkWriterRole();
      }
      await initializeRedis();
      await initializeTereo();
      // The request handler and the outbox reaper run in this process.
      await getTereo().start();

      if (!runsApi) {
        // A worker serves no API: its jobs run, and its health port answers.
        if (refreshJob) {
          startWorker();
          jobsStarted = true;
        }
        healthServer = await startWorkerHealthServer(env.WORKER_HEALTH_PORT);
        logger.info(
          { role, healthPort: env.WORKER_HEALTH_PORT },
          "zeteo worker started"
        );
        return;
      }

      // The API's in-process caches are dropped when another pod announces a change.
      await startInvalidations();
      // Imported after Redis is up, as the modules behind it may resolve the
      // client when they load.
      const { createMcpRouter } = await import("./mcp/index.js");
      const { createApp } = await import("./app.js");
      const mcpRouter = await createMcpRouter();
      server = createServer(createApp(mcpRouter));
      tuneServerKeepAlive(server);

      const listening = server;
      await new Promise<void>((resolve, reject) => {
        listening.once("error", reject);
        listening.listen(port, () => {
          listening.off("error", reject);
          logger.info({ port, role }, "zeteo listening");
          resolve();
        });
      });
      if (runsWorker && refreshJob) {
        startWorker();
        jobsStarted = true;
      }
    },

    stop: () => {
      if (!running) return Promise.resolve();
      // A second signal mid-shutdown waits on the first instead of closing
      // everything twice.
      stopping ??= (async () => {
        setWorkerDraining(true);
        // Every step runs even if an earlier one fails, so a failed start
        // or a broken step still releases Redis and the database.
        const failures: unknown[] = [];
        const step: ShutdownStep = async (name, run) => {
          try {
            await run();
          } catch (err) {
            failures.push(err);
            logger.error({ err, step: name }, "Shutdown step failed");
          }
        };

        const closing = server;
        server = null;
        await drainRequests(step, closing, DRAIN_TIMEOUT_MS);
        await step("jobs", async () => {
          if (!jobsStarted) return;
          jobsStarted = false;
          await stopWorker();
        });
        if (healthServer) {
          const closingHealth = healthServer;
          healthServer = null;
          await step("health", () => closeWorkerHealthServer(closingHealth));
        }
        await step("managed writer", stopWriterPool);
        await step("source pools", () => stopSourcePools(SOURCE_POOL_DRAIN_MS));
        await step("google", stopGoogleHandler);
        await step("tereo", stopTereo);
        await step("invalidations", stopInvalidations);
        await step("redis", closeRedisConnection);
        await step("database", disconnectDatabase);
        running = false;
        logger.info("Server closed");
        await step("telemetry", shutdownOtel);
        if (failures.length > 0) {
          throw new AggregateError(failures, "Shutdown did not complete");
        }
      })().finally(() => {
        stopping = null;
      });
      return stopping;
    },

    isRunning: () => running,
  };
}

// Started directly (`node dist/index.js`), not imported by tests.
if (import.meta.url === `file://${process.argv[1]}`) {
  const appServer = createAppServer();

  appServer.start().catch((err) => {
    logger.error({ err }, "Failed to start server");
    process.exit(1);
  });

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) {
      logger.info("Shutdown already in progress");
      return;
    }
    shuttingDown = true;
    logger.info("Shutting down server...");
    try {
      await appServer.stop();
    } catch {
      process.exit(1);
    }
    process.exit(0);
  };

  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);

  process.on("uncaughtException", (err) => {
    logger.error({ err }, "uncaughtException");
    // In production, let the orchestrator restart us: a process kept alive
    // after an uncaught exception often carries subtly corrupted state.
    if (env.NODE_ENV === "production") process.exit(1);
  });

  process.on("unhandledRejection", (reason) => {
    logger.error({ err: reason }, "unhandledRejection");
    if (env.NODE_ENV === "production") process.exit(1);
  });
}
