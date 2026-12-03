import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

// loadConfig caches its answer for the page's life: a fresh module per test.
const load = async () => import("./config");

describe("loadConfig", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.resetModules();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reads /ui-config.json from the page's origin", async () => {
    fetchMock.mockResolvedValue(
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
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/ui-config.json",
      expect.objectContaining({ credentials: "same-origin" })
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
      fetchMock.mockResolvedValue(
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
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        tereoUrl: "https://t.example",
        clientId: "c",
        uploads: raw,
      })
    );
    const { loadConfig } = await load();
    expect((await loadConfig()).uploads).toBe(on);
  });

  it("fetches once however often it is asked", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, { tereoUrl: "https://t.example", clientId: "c" })
    );
    const { loadConfig } = await load();

    const [a, b] = await Promise.all([loadConfig(), loadConfig()]);
    await loadConfig();
    expect(a).toEqual(b);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects with a ConfigError naming the status when the answer is not 200", async () => {
    fetchMock.mockResolvedValue(jsonResponse(404, { error: "not_found" }));
    const { loadConfig, ConfigError } = await load();

    const err = await loadConfig().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConfigError);
    expect((err as Error).message).toMatch(/404/);
  });

  it("rejects with a ConfigError when the request fails", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    const { loadConfig, ConfigError } = await load();

    await expect(loadConfig()).rejects.toBeInstanceOf(ConfigError);
  });

  it.each<[string, Response]>([
    ["not JSON", new Response("<html>", { status: 200 })],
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
    ).map(([name, tereoUrl]): [string, Response] => [
      name,
      jsonResponse(200, { tereoUrl, clientId: "c" }),
    ]),
  ])("rejects with a ConfigError on %s", async (_name, response) => {
    fetchMock.mockResolvedValue(response);
    const { loadConfig, ConfigError } = await load();

    await expect(loadConfig()).rejects.toBeInstanceOf(ConfigError);
  });
});
