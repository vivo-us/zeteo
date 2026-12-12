import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.hoisted(() => vi.fn());
vi.mock("axios", () => ({ default: { get } }));

/** What axios resolves with: the raw text, as config.ts asks for it. */
interface RawResponse {
  status: number;
  data: string;
}

const jsonResponse = (status: number, body: unknown): RawResponse => ({
  status,
  data: JSON.stringify(body),
});

// loadConfig caches its answer for the page's life: a fresh module per test.
const load = async () => import("./config");

describe("loadConfig", () => {
  beforeEach(() => {
    vi.resetModules();
    get.mockReset();
  });

  it("reads /v1/ui-config from the page's origin", async () => {
    get.mockResolvedValue(
      jsonResponse(200, {
        tereoUrl: "https://tereo.example.com/",
        clientId: "zeteo-ui",
      })
    );
    const { loadConfig } = await load();

    await expect(loadConfig()).resolves.toEqual({
      tereoUrl: "https://tereo.example.com",
      clientId: "zeteo-ui",
      uploads: false,
      managed: false,
    });
    expect(get).toHaveBeenCalledWith(
      "/v1/ui-config",
      expect.objectContaining({ headers: { Accept: "application/json" } })
    );
  });

  it.each([
    ["https://tereo.example.com", "https://tereo.example.com"],
    ["https://tereo.example.com/auth/", "https://tereo.example.com/auth"],
    ["HTTPS://Tereo.Example.com:443/", "https://tereo.example.com"],
    ["http://localhost:4001//", "http://localhost:4001"],
  ])(
    "keeps %s as %s (origin and path, no trailing slash)",
    async (raw, kept) => {
      get.mockResolvedValue(
        jsonResponse(200, { tereoUrl: raw, clientId: "c" })
      );
      const { loadConfig } = await load();
      expect((await loadConfig()).tereoUrl).toBe(kept);
    }
  );

  it.each([
    [true, true],
    [false, false],
    ["true", false],
    [undefined, false],
  ])("reads uploads %s as %s", async (raw, on) => {
    get.mockResolvedValue(
      jsonResponse(200, {
        tereoUrl: "https://t.example",
        clientId: "c",
        uploads: raw,
      })
    );
    const { loadConfig } = await load();
    expect((await loadConfig()).uploads).toBe(on);
  });

  it.each([
    [true, true],
    ["true", false],
    [undefined, false],
  ])("reads managed %s as %s", async (raw, on) => {
    get.mockResolvedValue(
      jsonResponse(200, {
        tereoUrl: "https://t.example",
        clientId: "c",
        uploads: true,
        managed: raw,
      })
    );
    const { loadConfig } = await load();
    expect((await loadConfig()).managed).toBe(on);
  });

  it("fetches once however often it is asked", async () => {
    get.mockResolvedValue(
      jsonResponse(200, { tereoUrl: "https://t.example", clientId: "c" })
    );
    const { loadConfig } = await load();

    const [a, b] = await Promise.all([loadConfig(), loadConfig()]);
    await loadConfig();
    expect(a).toEqual(b);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("rejects with a ConfigError naming the status when the answer is not 200", async () => {
    get.mockResolvedValue(jsonResponse(404, { error: "not_found" }));
    const { loadConfig, ConfigError } = await load();

    const err = await loadConfig().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConfigError);
    expect((err as Error).message).toMatch(/404/);
  });

  it("rejects with a ConfigError when the request fails", async () => {
    get.mockRejectedValue(new TypeError("Failed to fetch"));
    const { loadConfig, ConfigError } = await load();

    await expect(loadConfig()).rejects.toBeInstanceOf(ConfigError);
  });

  it.each<[string, RawResponse]>([
    ["not JSON", { status: 200, data: "<html>" }],
    ["no clientId", jsonResponse(200, { tereoUrl: "https://t.example" })],
    [
      "an empty clientId",
      jsonResponse(200, { tereoUrl: "https://t.example", clientId: "" }),
    ],
    ["no tereoUrl", jsonResponse(200, { clientId: "c" })],
    [
      "a tereoUrl that is not a URL",
      jsonResponse(200, { tereoUrl: "tereo", clientId: "c" }),
    ],
    [
      "a tereoUrl that is not http(s)",
      jsonResponse(200, { tereoUrl: "javascript:alert(1)", clientId: "c" }),
    ],
    ["an array", jsonResponse(200, [])],
    ...(
      [
        ["an ftp tereoUrl", "ftp://tereo.example"],
        ["a file tereoUrl", "file:///etc/passwd"],
        ["a tereoUrl with a user", "https://user@tereo.example"],
        ["a tereoUrl with credentials", "https://user:pw@tereo.example"],
        ["a tereoUrl with a query", "https://tereo.example/?a=1"],
        ["a tereoUrl with a bare ?", "https://tereo.example/?"],
        ["a tereoUrl with a fragment", "https://tereo.example/#x"],
        ["a tereoUrl with a bare #", "https://tereo.example#"],
      ] as const
    ).map(([name, tereoUrl]): [string, RawResponse] => [
      name,
      jsonResponse(200, { tereoUrl, clientId: "c" }),
    ]),
  ])("rejects with a ConfigError on %s", async (_name, response) => {
    get.mockResolvedValue(response);
    const { loadConfig, ConfigError } = await load();

    await expect(loadConfig()).rejects.toBeInstanceOf(ConfigError);
  });
});
