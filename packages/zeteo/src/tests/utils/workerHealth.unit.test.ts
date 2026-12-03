// @module-tag unit
// @module-tag platform
import { afterEach, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import {
  closeWorkerHealthServer,
  setWorkerDraining,
  startWorkerHealthServer,
} from "../../utils/workerHealth.js";

describe("worker health server", () => {
  let server: Server | null = null;
  afterEach(async () => {
    setWorkerDraining(false);
    if (server) await closeWorkerHealthServer(server);
    server = null;
  });

  const start = async () => {
    server = await startWorkerHealthServer(0);
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };

  it("answers live and ready with 200", async () => {
    const base = await start();
    for (const path of ["/health/live", "/health/ready"]) {
      const res = await fetch(base + path);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ status: "ok", role: "worker" });
    }
  });

  it("answers HEAD, which the image's wget --spider sends", async () => {
    const base = await start();
    const res = await fetch(`${base}/health/ready`, { method: "HEAD" });
    expect(res.status).toBe(200);
  });

  it("fails readiness, not liveness, while draining", async () => {
    const base = await start();
    setWorkerDraining(true);
    const ready = await fetch(`${base}/health/ready`);
    expect(ready.status).toBe(503);
    expect(await ready.json()).toMatchObject({ status: "draining" });
    expect((await fetch(`${base}/health/live`)).status).toBe(200);
  });

  it("answers 404 to anything else", async () => {
    const base = await start();
    expect((await fetch(`${base}/health`)).status).toBe(404);
    expect((await fetch(`${base}/v1/sources`)).status).toBe(404);
    const post = await fetch(`${base}/health/live`, { method: "POST" });
    expect(post.status).toBe(404);
  });
});
