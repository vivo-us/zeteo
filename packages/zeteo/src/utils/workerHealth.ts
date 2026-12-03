import { createServer, type Server } from "node:http";
import env from "../env.js";

let draining = false;

/** Set as shutdown starts, so readiness drops before the drain ends. */
export const setWorkerDraining = (value: boolean): void => {
  draining = value;
};

const body = (status: "ok" | "draining") =>
  JSON.stringify({
    status,
    service: env.SERVICE_NAME,
    role: "worker",
    timestamp: new Date().toISOString(),
  });

/**
 * A worker process serves no API, so it answers `/health/live` and
 * `/health/ready` on its own port for the container and the orchestrator's
 * probes (HEAD too: the image's `wget --spider` sends one). Neither checks
 * Postgres or Redis: an outage there must not take every pod out at once.
 * Readiness fails only while the pod drains. Anything else is a 404.
 */
export const startWorkerHealthServer = async (
  port: number
): Promise<Server> => {
  const server = createServer((req, res) => {
    const probe = req.method === "GET" || req.method === "HEAD";
    const path = req.url?.split("?")[0];
    if (!probe || (path !== "/health/live" && path !== "/health/ready")) {
      res.writeHead(404).end();
      return;
    }
    const ok = path === "/health/live" || !draining;
    res
      .writeHead(ok ? 200 : 503, { "Content-Type": "application/json" })
      .end(body(ok ? "ok" : "draining"));
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, () => {
      server.off("error", reject);
      resolve();
    });
  });
  return server;
};

/** Closes the health server; probe connections are kept alive, so they are cut. */
export const closeWorkerHealthServer = async (
  server: Server
): Promise<void> => {
  const closed = new Promise<void>((resolve) => server.close(() => resolve()));
  server.closeAllConnections();
  await closed;
};
