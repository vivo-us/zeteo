// @module-tag int
// @module-tag platform
// @module-tag security
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { BASE_URL } from "../../../support/http.js";
import type { Server } from "http";

// The router reads the environment when it loads, so each case stubs it and
// loads the module afresh.
let server: Server | undefined;

const serve = async (env: Record<string, string>) => {
  vi.resetModules();
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  const { default: express } = await import("express");
  const { errorHandler, NotFoundError } =
    await import("../../../../utils/errors.js");
  const { default: uiConfigRouter } =
    await import("../../../../routes/v1/ui-config/index.js");
  const app = express();
  app.use("/v1/ui-config", uiConfigRouter);
  app.use(() => {
    throw new NotFoundError("Not found");
  });
  app.use(errorHandler);
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  return `http://localhost:${(server.address() as { port: number }).port}`;
};

afterEach(async () => {
  await new Promise((resolve) => (server ? server.close(resolve) : resolve(0)));
  server = undefined;
  vi.unstubAllEnvs();
});
afterAll(() => vi.resetModules());

describe("GET /v1/ui-config", () => {
  it("hands the browser Tereo's URL and the client id, uncached, without a sign-in", async () => {
    const url = await serve({
      UI_CLIENT_ID: "zeteo-ui",
      UI_TEREO_URL: "https://core.example.com/",
      TEREO_URL: "http://tereo.internal:4001",
      UPLOADS_READER_URL: "",
    });
    const res = await fetch(`${url}/v1/ui-config`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-cache");
    expect(await res.json()).toEqual({
      tereoUrl: "https://core.example.com",
      clientId: "zeteo-ui",
      uploads: false,
      managed: false,
    });
  });

  it("says Uploads are on when UPLOADS_READER_URL is set", async () => {
    const url = await serve({
      UI_CLIENT_ID: "zeteo-ui",
      TEREO_URL: "https://tereo.example.com",
      UPLOADS_READER_URL: "postgresql://reader:secret@db.internal:5432/zeteo",
    });
    const body = (await (await fetch(`${url}/v1/ui-config`)).json()) as {
      uploads: unknown;
    };
    expect(body.uploads).toBe(true);
    // Only the switch: never the reader's address or credentials.
    expect(JSON.stringify(body)).not.toContain("reader");
  });

  it("falls back to TEREO_URL when UI_TEREO_URL is unset", async () => {
    const url = await serve({
      UI_CLIENT_ID: "zeteo-ui",
      TEREO_URL: "https://tereo.example.com",
      UPLOADS_READER_URL: "",
    });
    const res = await fetch(`${url}/v1/ui-config`);
    expect(await res.json()).toEqual({
      tereoUrl: "https://tereo.example.com",
      clientId: "zeteo-ui",
      uploads: false,
      managed: false,
    });
  });

  it("says managed tables are on only with both the writer and the reader", async () => {
    const managed = async (env: Record<string, string>) => {
      const url = await serve({
        UI_CLIENT_ID: "zeteo-ui",
        TEREO_URL: "https://tereo.example.com",
        ...env,
      });
      const body = (await (await fetch(`${url}/v1/ui-config`)).json()) as {
        managed: unknown;
      };
      await new Promise((r) => server!.close(r));
      server = undefined;
      return { body, text: JSON.stringify(body) };
    };
    const reader = "postgresql://reader:secret@db.internal:5432/zeteo";
    const writer = "postgresql://writer:hush@db.internal:5432/zeteo";
    expect(
      (
        await managed({
          UPLOADS_READER_URL: reader,
          MANAGED_WRITER_URL: writer,
        })
      ).body.managed
    ).toBe(true);
    expect(
      (await managed({ UPLOADS_READER_URL: reader, MANAGED_WRITER_URL: "" }))
        .body.managed
    ).toBe(false);
    const orphan = await managed({
      UPLOADS_READER_URL: "",
      MANAGED_WRITER_URL: writer,
    });
    expect(orphan.body.managed).toBe(false);
    expect(orphan.text).not.toContain("hush");
  });

  it("answers 404 not_found without UI_CLIENT_ID", async () => {
    vi.stubEnv("UI_CLIENT_ID", "");
    const url = await serve({});
    const res = await fetch(`${url}/v1/ui-config`);
    expect(res.status).toBe(404);
    expect(JSON.stringify(await res.json())).toContain("not_found");
  });

  it("answers on the running service without a token", async () => {
    // The shared server sets no UI_CLIENT_ID: past `authenticate`, this would be a 401.
    const res = await fetch(`${BASE_URL}/v1/ui-config`);
    expect(res.status).toBe(404);
  });

  it("serves only GET and HEAD", async () => {
    const url = await serve({
      UI_CLIENT_ID: "zeteo-ui",
      TEREO_URL: "https://tereo.example.com",
    });
    expect(
      (await fetch(`${url}/v1/ui-config`, { method: "HEAD" })).status
    ).toBe(200);
    expect(
      (await fetch(`${url}/v1/ui-config`, { method: "POST" })).status
    ).toBe(404);
  });
});

describe("content security policy on the running service", () => {
  it.each(["/health/live", "/v1/catalog", "/nowhere", "/mcp"])(
    "is set on %s",
    async (path) => {
      const res = await fetch(`${BASE_URL}${path}`);
      const csp = res.headers.get("content-security-policy");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("default-src 'self'");
      expect(csp).not.toContain("core.example.com");
    }
  );
});
