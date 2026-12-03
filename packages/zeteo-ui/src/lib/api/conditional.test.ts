import axios, { AxiosError, type InternalAxiosRequestConfig } from "axios";
import { installConditionalRequests, versionKey } from "./conditional";
import { describe, expect, it, vi } from "vitest";
import { toApiError } from "./errors";

type Seen = { method?: string; url?: string; headers: Record<string, string> };

/** A client whose adapter records requests and answers from `reply`. */
const client = (
  reply: (config: InternalAxiosRequestConfig) => {
    status: number;
    data?: unknown;
    headers?: Record<string, string>;
  }
) => {
  const seen: Seen[] = [];
  const api = axios.create({
    baseURL: "http://zeteo.test",
    adapter: async (config) => {
      seen.push({
        method: config.method,
        url: config.url,
        headers: config.headers.toJSON() as Record<string, string>,
      });
      const out = reply(config);
      const response = {
        data: null,
        ...out,
        statusText: "",
        headers: out.headers ?? {},
        config,
      };
      if (out.status >= 400) {
        throw new AxiosError(
          "failed",
          "ERR_BAD_REQUEST",
          config,
          null,
          response
        );
      }
      return response;
    },
  });
  const onStale = vi.fn();
  installConditionalRequests(api, onStale);
  return { api, seen, onStale };
};

describe("conditional requests", () => {
  it("sends the ETag it read with the update of that resource", async () => {
    const { api, seen } = client((c) =>
      c.method === "get"
        ? { status: 200, data: {}, headers: { etag: '"v1"' } }
        : { status: 200, data: {}, headers: { etag: '"v2"' } }
    );
    await api.get("/v1/saved-queries/1?x=1");
    await api.patch("/v1/saved-queries/1", { name: "n" });
    await api.patch("/v1/saved-queries/1", { name: "m" });
    expect(seen[1].headers["If-Match"]).toBe('"v1"');
    expect(seen[2].headers["If-Match"]).toBe('"v2"');
  });

  it("sends none for a resource it has not read", async () => {
    const { api, seen } = client(() => ({ status: 200, data: {} }));
    await api.patch("/v1/principal-limits/9", {});
    expect(seen[0].headers["If-Match"]).toBeUndefined();
  });

  it("checks a panel against its dashboard and a column against its table", () => {
    expect(versionKey("/v1/dashboards/d/panels/p")).toBe("/v1/dashboards/d");
    expect(versionKey("/v1/sources/s/tables/t/columns/c")).toBe(
      "/v1/sources/s/tables/t"
    );
    expect(versionKey("/v1/sources/s/tables/t/merged")).toBe(
      "/v1/sources/s/tables/t"
    );
    expect(versionKey("/v1/dashboards/d/shares")).toBe(
      "/v1/dashboards/d/shares"
    );
  });

  it("forgets a deleted resource's version", async () => {
    const { api, seen } = client((c) =>
      c.method === "get"
        ? { status: 200, data: {}, headers: { etag: '"v1"' } }
        : { status: 204 }
    );
    await api.get("/v1/grants/1");
    await api.delete("/v1/grants/1");
    await api.delete("/v1/grants/1");
    expect(seen[1].headers["If-Match"]).toBe('"v1"');
    expect(seen[2].headers["If-Match"]).toBeUndefined();
  });

  it("on a 412, reloads the screen, drops the version and says so", async () => {
    const { api, seen, onStale } = client((c) =>
      c.method === "get"
        ? { status: 200, data: {}, headers: { etag: '"v1"' } }
        : {
            status: 412,
            data: { error: "precondition_failed", error_description: "x" },
          }
    );
    await api.get("/v1/dashboards/1");
    const error = await api.patch("/v1/dashboards/1", {}).catch((e) => e);
    expect(onStale).toHaveBeenCalledOnce();
    expect(toApiError(error)).toMatchObject({
      status: 412,
      code: "precondition_failed",
      message: expect.stringContaining("Someone else changed this"),
    });
    await api.patch("/v1/dashboards/1", {}).catch(() => undefined);
    expect(seen[2].headers["If-Match"]).toBeUndefined();
  });

  it("gives a create a key, and a read-only POST none", async () => {
    const { api, seen } = client(() => ({ status: 200, data: {} }));
    await api.post("/v1/dashboards", {});
    await api.post("/v1/dashboards", {});
    await api.post("/v1/query", {});
    await api.post("/v1/sources/1/measures/preview", {});
    await api.post("/v1/uploads", {});
    const keys = seen.map((s) => s.headers["Idempotency-Key"]);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[1]).not.toBe(keys[0]);
    expect(keys.slice(2)).toEqual([undefined, undefined, undefined]);
  });
});
