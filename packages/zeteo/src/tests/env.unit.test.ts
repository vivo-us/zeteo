// @module-tag unit
// @module-tag platform
import { describe, expect, it } from "vitest";
import { parseEnv } from "../env.js";

const CURSOR_KEYS = `k1:${Buffer.alloc(32, 3).toString("base64")}`;

const base = {
  NODE_ENV: "test",
  DATABASE_URL: "postgresql://x/y",
  REDIS_URL: "redis://x",
  TEREO_URL: "http://tereo.example.com",
  TEREO_CLIENT_ID: "zeteo",
  TEREO_CLIENT_SECRET: "secret",
  REQUEST_HANDLER_KEY: "k".repeat(32),
};

describe("env schema", () => {
  it("takes the default of a variable set to the empty string", () => {
    expect(parseEnv({ ...base, PORT: "", LOG_LEVEL: "" })).toMatchObject({
      PORT: 4201,
      LOG_LEVEL: "info",
    });
  });

  it("defaults the rate limits to 100 and 300 a second and refuses a pre-auth limit below the general one", () => {
    expect(parseEnv(base)).toMatchObject({
      RATE_LIMIT_PER_SECOND: 100,
      RATE_LIMIT_PRE_AUTH_PER_SECOND: 300,
    });
    expect(() =>
      parseEnv({
        ...base,
        RATE_LIMIT_PER_SECOND: "50",
        RATE_LIMIT_PRE_AUTH_PER_SECOND: "10",
      })
    ).toThrow(/RATE_LIMIT_PRE_AUTH_PER_SECOND/);
    expect(() => parseEnv({ ...base, RATE_LIMIT_PER_SECOND: "0" })).toThrow();
  });

  it("defaults QUERY_RUNS_RETENTION_DAYS to 90 and takes 0 to 3650 only", () => {
    expect(parseEnv(base).QUERY_RUNS_RETENTION_DAYS).toBe(90);
    expect(
      parseEnv({ ...base, QUERY_RUNS_RETENTION_DAYS: "0" })
        .QUERY_RUNS_RETENTION_DAYS
    ).toBe(0);
    expect(() =>
      parseEnv({ ...base, QUERY_RUNS_RETENTION_DAYS: "3651" })
    ).toThrow(/QUERY_RUNS_RETENTION_DAYS/);
    expect(() =>
      parseEnv({ ...base, QUERY_RUNS_RETENTION_DAYS: "-1" })
    ).toThrow(/QUERY_RUNS_RETENTION_DAYS/);
  });

  it.each([
    ["DASHBOARD_CACHE_TTL_SECONDS", 60, 5, 3600],
    ["DASHBOARD_RECORD_WINDOW_MINUTES", 60, 1, 1440],
    ["DASHBOARD_MIN_REFRESH_SECONDS", 60, 10, 86400],
    ["DASHBOARD_PARALLELISM", 4, 1, 20],
  ] as const)(
    "defaults %s to %s and takes %s to %s only",
    (name, fallback, min, max) => {
      expect(parseEnv(base)[name]).toBe(fallback);
      expect(parseEnv({ ...base, [name]: String(min) })[name]).toBe(min);
      expect(() => parseEnv({ ...base, [name]: String(min - 1) })).toThrow(
        name
      );
      expect(() => parseEnv({ ...base, [name]: String(max + 1) })).toThrow(
        name
      );
    }
  );

  it.each([
    ["USER_QUERY_CONCURRENCY", 5, 100],
    ["USER_EXPORT_CONCURRENCY", 1, 10],
  ] as const)(
    "defaults %s to %s and takes 1 to %s only",
    (name, fallback, max) => {
      expect(parseEnv(base)[name]).toBe(fallback);
      expect(parseEnv({ ...base, [name]: "1" })[name]).toBe(1);
      expect(parseEnv({ ...base, [name]: String(max) })[name]).toBe(max);
      for (const bad of ["0", String(max + 1), "1.5", "abc"]) {
        expect(() => parseEnv({ ...base, [name]: bad })).toThrow(
          new RegExp(name)
        );
      }
    }
  );

  it("runs every role by default and takes api, worker or all only", () => {
    expect(parseEnv(base)).toMatchObject({
      ROLE: "all",
      WORKER_HEALTH_PORT: 4202,
    });
    for (const role of ["all", "api", "worker"]) {
      expect(parseEnv({ ...base, ROLE: role }).ROLE).toBe(role);
    }
    expect(() => parseEnv({ ...base, ROLE: "jobs" })).toThrow(/ROLE/);
  });

  it("refuses a PORT that is not a number", () => {
    expect(() => parseEnv({ ...base, PORT: "abc" })).toThrow(/PORT/);
  });

  it("defaults CORS_ALLOWED_ORIGINS to the origin of PUBLIC_URL", () => {
    expect(
      parseEnv({ ...base, PUBLIC_URL: "https://zeteo.example.com/app/" })
    ).toMatchObject({
      PUBLIC_URL: "https://zeteo.example.com/app",
      CORS_ALLOWED_ORIGINS: ["https://zeteo.example.com"],
    });
  });

  it("parses SOURCE_ALLOWED_HOSTS, empty by default, and refuses a bad entry", () => {
    expect(parseEnv(base).SOURCE_ALLOWED_HOSTS).toEqual([]);
    expect(
      parseEnv({ ...base, SOURCE_ALLOWED_HOSTS: "db.internal,10.0.0.0/8" })
        .SOURCE_ALLOWED_HOSTS
    ).toHaveLength(2);
    expect(() =>
      parseEnv({ ...base, SOURCE_ALLOWED_HOSTS: "http://x" })
    ).toThrow(/SOURCE_ALLOWED_HOSTS.*http:\/\/x/);
  });

  it("turns MCP off by default and reads the connector clients as a list", () => {
    expect(parseEnv(base).MCP_ALLOWED_CLIENTS).toEqual([]);
    expect(
      parseEnv({ ...base, MCP_ALLOWED_CLIENTS: " claude-connector, ,chatgpt " })
        .MCP_ALLOWED_CLIENTS
    ).toEqual(["claude-connector", "chatgpt"]);
  });

  it("reads MCP_ALLOWED_ORIGINS as origins, empty by default, and refuses anything else", () => {
    expect(parseEnv(base).MCP_ALLOWED_ORIGINS).toEqual([]);
    expect(
      parseEnv({
        ...base,
        MCP_ALLOWED_ORIGINS: "https://claude.ai,http://localhost:3000",
      }).MCP_ALLOWED_ORIGINS
    ).toEqual(["https://claude.ai", "http://localhost:3000"]);
    for (const bad of [
      "claude.ai",
      "https://claude.ai/path",
      "ftp://x",
      "http://*",
      "https://*",
      "https://*.example.com",
    ]) {
      expect(() => parseEnv({ ...base, MCP_ALLOWED_ORIGINS: bad })).toThrow(
        /MCP_ALLOWED_ORIGINS/
      );
    }
  });

  it("defaults MCP_RATE_LIMIT_PER_MINUTE to 120 and takes 1 to 10000 only", () => {
    expect(parseEnv(base).MCP_RATE_LIMIT_PER_MINUTE).toBe(120);
    expect(
      parseEnv({ ...base, MCP_RATE_LIMIT_PER_MINUTE: "10000" })
        .MCP_RATE_LIMIT_PER_MINUTE
    ).toBe(10_000);
    for (const bad of ["0", "10001", "1.5"]) {
      expect(() =>
        parseEnv({ ...base, MCP_RATE_LIMIT_PER_MINUTE: bad })
      ).toThrow(/MCP_RATE_LIMIT_PER_MINUTE/);
    }
  });

  it("refuses a lock timeout not below the transaction timeout", () => {
    expect(() =>
      parseEnv({
        ...base,
        DB_TRANSACTION_TIMEOUT_MS: "3000",
        DB_LOCK_TIMEOUT_MS: "3000",
      })
    ).toThrow(/DB_LOCK_TIMEOUT_MS/);
  });

  it("requires PUBLIC_URL, and refuses TRUST_PROXY=true, in production", () => {
    expect(() => parseEnv({ ...base, NODE_ENV: "production" })).toThrow(
      /PUBLIC_URL/
    );
    expect(() =>
      parseEnv({
        ...base,
        NODE_ENV: "production",
        PUBLIC_URL: "https://zeteo.example.com",
        TRUST_PROXY: "true",
      })
    ).toThrow(/TRUST_PROXY/);
  });

  it("requires the tereo connection", () => {
    const { TEREO_URL: _url, ...bare } = base;
    expect(() => parseEnv(bare)).toThrow(/TEREO_URL/);
    expect(parseEnv(base)).toMatchObject({ TEST_HOOKS: false });
  });

  it("refuses TEST_HOOKS in production", () => {
    expect(() =>
      parseEnv({
        ...base,
        NODE_ENV: "production",
        PUBLIC_URL: "https://zeteo.example.com",
        TEST_HOOKS: "true",
      })
    ).toThrow(/TEST_HOOKS/);
  });

  describe("ZETEO_MASTER_KEY", () => {
    const key = Buffer.alloc(32, 9).toString("base64url");
    const dev = {
      ...base,
      NODE_ENV: "development",
      CURSOR_KEYS,
      CURSOR_KEY_ID: "k1",
    };

    it("is required outside NODE_ENV=test", () => {
      expect(() => parseEnv({ ...dev })).toThrow(/ZETEO_MASTER_KEY/);
      expect(parseEnv({ ...dev, ZETEO_MASTER_KEY: key }).ZETEO_MASTER_KEY).toBe(
        key
      );
      expect(parseEnv({ ...base, NODE_ENV: "test" }).ZETEO_MASTER_KEY).toBe(
        undefined
      );
    });

    it("refuses the published development key in production, without echoing it", () => {
      const published = Buffer.alloc(32, 7).toString("base64url");
      const production = {
        NODE_ENV: "production",
        DATABASE_URL: "postgresql://x/y",
        REDIS_URL: "redis://x",
        PUBLIC_URL: "https://zeteo.example.com",
        CURSOR_KEYS,
        CURSOR_KEY_ID: "k1",
        TEREO_URL: "http://core.example.com",
        TEREO_CLIENT_ID: "zeteo",
        TEREO_CLIENT_SECRET: "secret",
        REQUEST_HANDLER_KEY: "k".repeat(32),
      };
      let message = "";
      try {
        parseEnv({ ...production, ZETEO_MASTER_KEY: published });
      } catch (err) {
        message = (err as Error).message;
      }
      expect(message).toMatch(/ZETEO_MASTER_KEY/);
      expect(message).not.toContain(published);
      expect(
        parseEnv({ ...production, ZETEO_MASTER_KEY: key }).ZETEO_MASTER_KEY
      ).toBe(key);
      expect(
        parseEnv({ ...dev, ZETEO_MASTER_KEY: published }).ZETEO_MASTER_KEY
      ).toBe(published);
    });

    it.each([
      ["too short", Buffer.alloc(16, 9).toString("base64url")],
      ["too long", Buffer.alloc(33, 9).toString("base64url")],
      ["standard base64", Buffer.alloc(32, 0xfb).toString("base64")],
      ["not base64url", "!".repeat(43)],
    ])("refuses a key that is %s without echoing it", (_name, value) => {
      let message = "";
      try {
        parseEnv({ ...dev, ZETEO_MASTER_KEY: value });
      } catch (err) {
        message = (err as Error).message;
      }
      expect(message).toMatch(/ZETEO_MASTER_KEY/);
      expect(message).not.toContain(value);
    });
  });
});

describe("admin UI settings", () => {
  const prod = {
    ...base,
    NODE_ENV: "production",
    PUBLIC_URL: "https://zeteo.example.com",
    ZETEO_MASTER_KEY: Buffer.alloc(32, 9).toString("base64url"),
    CURSOR_KEYS,
    CURSOR_KEY_ID: "k1",
    TEREO_URL: "https://tereo.example.com",
    TEREO_CLIENT_ID: "zeteo",
    TEREO_CLIENT_SECRET: "secret",
    REQUEST_HANDLER_KEY: "x".repeat(40),
  };

  it("defaults UI_TEREO_URL to TEREO_URL", () => {
    expect(
      parseEnv({ ...base, UI_CLIENT_ID: "ui", TEREO_URL: "http://t:4001/" })
        .UI_TEREO_URL
    ).toBe("http://t:4001");
    expect(
      parseEnv({
        ...base,
        UI_CLIENT_ID: "ui",
        TEREO_URL: "http://t:4001",
        UI_TEREO_URL: "https://public.example.com/",
      }).UI_TEREO_URL
    ).toBe("https://public.example.com");
  });

  it.each(["production", "development"])(
    "refuses an http UI_TEREO_URL under an https PUBLIC_URL (NODE_ENV=%s)",
    (NODE_ENV) => {
      expect(() =>
        parseEnv({
          ...prod,
          NODE_ENV,
          UI_CLIENT_ID: "ui",
          UI_TEREO_URL: "http://x.example.com",
        })
      ).toThrow(/UI_TEREO_URL must be https when PUBLIC_URL is https/);
    }
  );

  it("applies the https rule by PUBLIC_URL, including its default", () => {
    expect(() =>
      parseEnv({
        ...base,
        PUBLIC_URL: "https://zeteo.example.com",
        UI_CLIENT_ID: "ui",
        UI_TEREO_URL: "http://x.example.com",
      })
    ).toThrow(/must be https when PUBLIC_URL is https/);
    expect(
      parseEnv({
        ...base,
        UI_CLIENT_ID: "ui",
        UI_TEREO_URL: "http://x.example.com",
      }).UI_TEREO_URL
    ).toBe("http://x.example.com");
  });

  it("refuses an inherited http TEREO_URL under an https PUBLIC_URL", () => {
    expect(() =>
      parseEnv({
        ...prod,
        TEREO_URL: "http://tereo.internal",
        UI_CLIENT_ID: "ui",
      })
    ).toThrow(/UI_TEREO_URL must be https when PUBLIC_URL is https/);
  });

  it("takes an http UI_TEREO_URL under an http PUBLIC_URL in production", () => {
    expect(
      parseEnv({
        ...prod,
        PUBLIC_URL: "http://zeteo.example.com",
        UI_CLIENT_ID: "ui",
        UI_TEREO_URL: "http://x.example.com",
      }).UI_TEREO_URL
    ).toBe("http://x.example.com");
  });

  it("takes an inherited http TEREO_URL under an http PUBLIC_URL in production", () => {
    expect(
      parseEnv({
        ...prod,
        PUBLIC_URL: "http://zeteo.example.com",
        TEREO_URL: "http://tereo.internal",
        UI_CLIENT_ID: "ui",
      }).UI_TEREO_URL
    ).toBe("http://tereo.internal");
  });

  it("takes an https UI_TEREO_URL under an https PUBLIC_URL", () => {
    expect(
      parseEnv({
        ...prod,
        UI_CLIENT_ID: "ui",
        UI_TEREO_URL: "https://x.example.com",
      }).UI_TEREO_URL
    ).toBe("https://x.example.com");
  });

  it("leaves an http TEREO_URL under an https PUBLIC_URL alone when no UI is configured", () => {
    expect(
      parseEnv({ ...prod, TEREO_URL: "http://tereo.internal" }).TEREO_URL
    ).toBe("http://tereo.internal");
  });

  it("takes TEREO_URL as the browser's Tereo URL once UI_CLIENT_ID is set", () => {
    expect(parseEnv({ ...base, UI_CLIENT_ID: "ui" }).UI_CLIENT_ID).toBe("ui");
    expect(parseEnv(base).UI_CLIENT_ID).toBeUndefined();
  });

  it("takes a UI_CLIENT_ID of 1 to 64 characters", () => {
    const url = { ...base, UI_TEREO_URL: "https://t.example.com" };
    expect(
      parseEnv({ ...url, UI_CLIENT_ID: "a".repeat(64) }).UI_CLIENT_ID
    ).toHaveLength(64);
    expect(() => parseEnv({ ...url, UI_CLIENT_ID: "a".repeat(65) })).toThrow(
      /UI_CLIENT_ID/
    );
  });

  it("resolves UI_DIST_PATH from the package root: a default, an absolute path as is", () => {
    expect(parseEnv(base).UI_DIST_PATH).toMatch(/packages\/zeteo-ui\/dist$/);
    expect(parseEnv({ ...base, UI_DIST_PATH: "/srv/ui" }).UI_DIST_PATH).toBe(
      "/srv/ui"
    );
    expect(parseEnv({ ...base, UI_DIST_PATH: "web" }).UI_DIST_PATH).toMatch(
      /packages\/zeteo\/web$/
    );
  });

  it("resolves MCP_CARD_PATH from the package root: a default, an absolute path as is", () => {
    expect(parseEnv(base).MCP_CARD_PATH).toMatch(
      /packages\/zeteo-ui\/dist-mcp\/card\.html$/
    );
    expect(
      parseEnv({ ...base, MCP_CARD_PATH: "/srv/card.html" }).MCP_CARD_PATH
    ).toBe("/srv/card.html");
    expect(
      parseEnv({ ...base, MCP_CARD_PATH: "web/card.html" }).MCP_CARD_PATH
    ).toMatch(/packages\/zeteo\/web\/card\.html$/);
  });

  it("names UI_TEREO_URL when it is malformed in production", () => {
    expect(() =>
      parseEnv({ ...prod, UI_CLIENT_ID: "ui", UI_TEREO_URL: "not a url" })
    ).toThrow(/UI_TEREO_URL/);
  });

  it.each([
    "ftp://core.example.com",
    "https://user:pass@core.example.com",
    "https://core.example.com/?a=1",
    "https://core.example.com/#frag",
  ])("refuses UI_TEREO_URL %s", (value) => {
    expect(() =>
      parseEnv({ ...base, UI_CLIENT_ID: "ui", UI_TEREO_URL: value })
    ).toThrow(/UI_TEREO_URL/);
  });

  it("keeps a path on UI_TEREO_URL, minus the trailing slash", () => {
    expect(
      parseEnv({
        ...base,
        UI_CLIENT_ID: "ui",
        UI_TEREO_URL: "https://core.example.com/base/",
      }).UI_TEREO_URL
    ).toBe("https://core.example.com/base");
  });

  const unsafe = [
    "ftp://core.example.com",
    "https://user:pass@core.example.com",
    "https://core.example.com/?token=1",
    "https://core.example.com/#frag",
  ];

  it.each(unsafe)(
    "refuses an inherited TEREO_URL %s once UI_CLIENT_ID is set",
    (value) => {
      expect(() =>
        parseEnv({ ...base, UI_CLIENT_ID: "ui", TEREO_URL: value })
      ).toThrow(/TEREO_URL is published to browsers/);
    }
  );

  it.each(unsafe)(
    "still takes TEREO_URL %s with no UI variable set",
    (value) => {
      expect(parseEnv({ ...base, TEREO_URL: value }).TEREO_URL).toBe(value);
    }
  );

  it("does not check TEREO_URL when UI_TEREO_URL supplies the value", () => {
    expect(
      parseEnv({
        ...base,
        UI_CLIENT_ID: "ui",
        TEREO_URL: "https://user:pass@tereo.internal",
        UI_TEREO_URL: "https://core.example.com",
      }).UI_TEREO_URL
    ).toBe("https://core.example.com");
  });
});

describe("upload source settings", () => {
  it("leaves the reader URL unset and defaults the four limits", () => {
    const env = parseEnv(base);
    expect(env.UPLOADS_READER_URL).toBeUndefined();
    expect(env.UPLOAD_MAX_BYTES).toBe(52428800);
    expect(env.UPLOAD_MAX_ROWS).toBe(1000000);
    expect(env.UPLOAD_MAX_COLUMNS).toBe(500);
    expect(env.UPLOAD_QUOTA_BYTES).toBe(1073741824);
  });

  it("takes a reader URL and rejects a value that is not one", () => {
    expect(
      parseEnv({ ...base, UPLOADS_READER_URL: "postgresql://r@x/y" })
        .UPLOADS_READER_URL
    ).toBe("postgresql://r@x/y");
    expect(() =>
      parseEnv({ ...base, UPLOADS_READER_URL: "not a url" })
    ).toThrow(/UPLOADS_READER_URL/);
  });

  it.each([
    "UPLOAD_MAX_BYTES",
    "UPLOAD_MAX_ROWS",
    "UPLOAD_MAX_COLUMNS",
    "UPLOAD_QUOTA_BYTES",
  ])("rejects a non-positive %s", (name) => {
    expect(() => parseEnv({ ...base, [name]: "0" })).toThrow(new RegExp(name));
    expect(() => parseEnv({ ...base, [name]: "-5" })).toThrow(new RegExp(name));
    expect(parseEnv({ ...base, [name]: "7" })).toMatchObject({ [name]: 7 });
  });
});

describe("cursor keys", () => {
  const dev = { ...base, NODE_ENV: "development" };
  const keyed = {
    ...dev,
    ZETEO_MASTER_KEY: Buffer.alloc(32, 9).toString("base64url"),
  };

  it("are required outside NODE_ENV=test, and not inside it", () => {
    expect(() => parseEnv(keyed)).toThrow(/CURSOR_KEYS/);
    expect(() => parseEnv(keyed)).toThrow(/CURSOR_KEY_ID/);
    expect(parseEnv(base).CURSOR_KEYS).toBeUndefined();
  });

  it("parse as id:base64 pairs of 32 bytes, with the signing id among them", () => {
    const two = `${CURSOR_KEYS},k2:${Buffer.alloc(32, 4).toString("base64")}`;
    const env = parseEnv({ ...keyed, CURSOR_KEYS: two, CURSOR_KEY_ID: "k2" });
    expect([...env.CURSOR_KEYS!.keys()]).toEqual(["k1", "k2"]);
    expect(env.CURSOR_KEYS!.get("k1")).toEqual(Buffer.alloc(32, 3));
  });

  it("refuses a key of the wrong size, a repeated id and a signing id not among them, without echoing a key", () => {
    const short = `k1:${Buffer.alloc(16, 3).toString("base64")}`;
    expect(() =>
      parseEnv({ ...keyed, CURSOR_KEYS: short, CURSOR_KEY_ID: "k1" })
    ).toThrow(/32 bytes/);
    let message = "";
    try {
      parseEnv({ ...keyed, CURSOR_KEYS: short, CURSOR_KEY_ID: "k1" });
    } catch (err) {
      message = String(err);
    }
    expect(message).not.toContain(Buffer.alloc(16, 3).toString("base64"));
    expect(() =>
      parseEnv({
        ...keyed,
        CURSOR_KEYS: `${CURSOR_KEYS},${CURSOR_KEYS}`,
        CURSOR_KEY_ID: "k1",
      })
    ).toThrow(/Duplicate/);
    expect(() =>
      parseEnv({ ...keyed, CURSOR_KEYS, CURSOR_KEY_ID: "k9" })
    ).toThrow(/CURSOR_KEY_ID must name a key/);
  });
});

describe("managed tables settings", () => {
  it("leaves the writer URL unset and defaults the pool and the insert cap", () => {
    const env = parseEnv(base);
    expect(env.MANAGED_WRITER_URL).toBeUndefined();
    expect(env.MANAGED_WRITER_POOL_SIZE).toBe(10);
    expect(env.MANAGED_MAX_INSERT_ROWS).toBe(1000);
  });

  it("takes a writer URL and rejects a value that is not one", () => {
    expect(
      parseEnv({ ...base, MANAGED_WRITER_URL: "postgresql://w@x/y" })
        .MANAGED_WRITER_URL
    ).toBe("postgresql://w@x/y");
    expect(() =>
      parseEnv({ ...base, MANAGED_WRITER_URL: "not a url" })
    ).toThrow(/MANAGED_WRITER_URL/);
  });

  it.each([
    ["MANAGED_WRITER_POOL_SIZE", 1, 100],
    ["MANAGED_MAX_INSERT_ROWS", 1, 10000],
  ] as const)("bounds %s to %i..%i", (name, min, max) => {
    expect(parseEnv({ ...base, [name]: String(min) })[name]).toBe(min);
    expect(parseEnv({ ...base, [name]: String(max) })[name]).toBe(max);
    expect(() => parseEnv({ ...base, [name]: String(min - 1) })).toThrow(
      new RegExp(name)
    );
    expect(() => parseEnv({ ...base, [name]: String(max + 1) })).toThrow(
      new RegExp(name)
    );
  });
});
