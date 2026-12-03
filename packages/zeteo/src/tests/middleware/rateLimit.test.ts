// @module-tag int
// @module-tag platform
// @module-tag security
import { createRequestIdMiddleware } from "../../utils/requestId.js";
import { createRateLimiter } from "../../middleware/rateLimit.js";
import { afterEach, describe, expect, it } from "vitest";
import express, { type RequestHandler } from "express";
import { errorHandler } from "../../utils/errors.js";
import { randomUUID } from "crypto";
import type { Server } from "http";
import { Redis } from "ioredis";

const servers: Server[] = [];

const serve = async (limiter: RequestHandler) => {
  const app = express();
  app.use(createRequestIdMiddleware());
  app.use(limiter);
  app.get("/", (_req, res) => {
    res.json({ ok: true });
  });
  app.use(errorHandler);
  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  servers.push(server);
  return `http://localhost:${(server.address() as { port: number }).port}`;
};

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (s) =>
        new Promise<void>((resolve) => {
          s.close(() => resolve());
        })
    )
  );
});

describe("createRateLimiter", () => {
  it("refuses requests past the limit with 429, Retry-After and the rate limit headers", async () => {
    const url = await serve(
      createRateLimiter({
        keyPrefix: `zeteo:test:rl:${randomUUID()}`,
        points: 3,
        key: () => "one",
      })
    );
    for (let i = 0; i < 3; i++) {
      const res = await fetch(url);
      expect(res.status).toBe(200);
      expect(res.headers.get("x-ratelimit-limit")).toBe("3");
      expect(res.headers.get("x-ratelimit-remaining")).toBe(String(2 - i));
      expect(res.headers.get("x-ratelimit-reset")).toBeTruthy();
    }
    const res = await fetch(url);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toMatch(/^[1-9]\d*$/);
    expect(res.headers.get("x-ratelimit-remaining")).toBe("0");
    expect(await res.json()).toMatchObject({
      error: "too_many_requests",
      error_description: expect.any(String),
      request_id: expect.any(String),
    });
  });

  it("counts each key apart", async () => {
    const url = await serve(
      createRateLimiter({
        keyPrefix: `zeteo:test:rl:${randomUUID()}`,
        points: 1,
        key: (req) => `user:${req.header("x-user")}`,
      })
    );
    const as = (user: string) => fetch(url, { headers: { "x-user": user } });
    expect((await as("a")).status).toBe(200);
    expect((await as("a")).status).toBe(429);
    expect((await as("b")).status).toBe(200);
  });

  it("allows the next window", async () => {
    const url = await serve(
      createRateLimiter({
        keyPrefix: `zeteo:test:rl:${randomUUID()}`,
        points: 1,
        key: () => "one",
      })
    );
    expect((await fetch(url)).status).toBe(200);
    expect((await fetch(url)).status).toBe(429);
    await new Promise((r) => setTimeout(r, 1100));
    expect((await fetch(url)).status).toBe(200);
  });

  it("shares its count through Redis, as the replicas do", async () => {
    const options = {
      keyPrefix: `zeteo:test:rl:${randomUUID()}`,
      points: 2,
      key: () => "one",
    };
    const first = await serve(createRateLimiter(options));
    const second = await serve(createRateLimiter(options));
    expect((await fetch(first)).status).toBe(200);
    expect((await fetch(second)).status).toBe(200);
    expect((await fetch(first)).status).toBe(429);
  });

  it("lets requests through when Redis is not reachable", async () => {
    const down = new Redis("redis://127.0.0.1:1", {
      lazyConnect: true,
      retryStrategy: () => null,
    });
    const url = await serve(
      createRateLimiter({
        keyPrefix: `zeteo:test:rl:${randomUUID()}`,
        points: 1,
        key: () => "one",
        storeClient: down,
      })
    );
    expect((await fetch(url)).status).toBe(200);
    expect((await fetch(url)).status).toBe(200);
    down.disconnect();
  });
});
