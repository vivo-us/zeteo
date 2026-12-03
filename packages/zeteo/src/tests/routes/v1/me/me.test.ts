// @module-tag int
// @module-tag platform
import { humanCaller, serviceCaller } from "../../../support/callers.js";
import { setUserPermissions } from "../../../support/tereo.js";
import { startV1Routes } from "../../../support/v1App.js";
import { getTereo } from "../../../../utils/tereo.js";
import { fetchJson } from "../../../support/http.js";
import {
  DATA_READ,
  GRANTS_WRITE,
  SOURCES_WRITE,
} from "../../../../definitions/tereoDeclaration.js";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

// Tereo's requests, passed through unless a test makes one fail or answer.
const tereoRequests = vi.hoisted(() => ({
  override: {} as Record<
    string,
    ((...args: never[]) => Promise<unknown>) | undefined
  >,
}));
vi.mock("@tereo-io/sdk/handler", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@tereo-io/sdk/handler")>();
  const auth: Record<string, unknown> = { ...original.requests.auth };
  return {
    ...original,
    requests: {
      ...original.requests,
      auth: new Proxy(auth, {
        get: (target, name: string) =>
          tereoRequests.override[name] ?? target[name],
      }),
    },
  };
});

// A real token's user is always in Tereo, so the user's permissions change
// through Tereo (the token's cached introspection is dropped on every call).
const NON_ZETEO = "tereo.files.objects.read";

describe("GET /v1/me", () => {
  let app: Awaited<ReturnType<typeof startV1Routes>>;
  let ada: Awaited<ReturnType<typeof humanCaller>>;

  const me = (token: string | null) =>
    fetchJson("GET", `${app.url}/v1/me`, token);
  const withPermissions = async (permissions: string[]) => {
    await setUserPermissions(ada.userId, permissions);
    return ada.token;
  };

  beforeAll(async () => {
    app = await startV1Routes();
    ada = await humanCaller();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    tereoRequests.override = {};
  });
  afterAll(() => app.close());

  it("returns the caller's name, email and sorted zeteo permissions only", async () => {
    const res = await me(
      await withPermissions([GRANTS_WRITE, NON_ZETEO, DATA_READ])
    );
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id: ada.userId,
      type: "user",
      name: ada.user.name,
      email: ada.user.email,
      permissions: ["zeteo.data.read", "zeteo.grants.write"],
    });
  });

  it("does not expand a permission along its ladder", async () => {
    const res = await me(await withPermissions([SOURCES_WRITE]));
    expect(res.body.permissions).toEqual(["zeteo.sources.write"]);
  });

  it("includes tereo.admin, the superuser permission, which covers every zeteo one", async () => {
    const res = await me(await withPermissions(["tereo.admin", DATA_READ]));
    expect(res.body.permissions).toEqual(["tereo.admin", "zeteo.data.read"]);
  });

  it("answers type service for a service account", async () => {
    const service = await serviceCaller([DATA_READ]);
    const res = await me(service.token);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id: service.userId,
      type: "service",
      permissions: ["zeteo.data.read"],
    });
  });

  it("answers 200 with no permissions for a caller with none of zeteo's", async () => {
    const res = await me(await withPermissions([NON_ZETEO]));
    expect(res.status).toBe(200);
    expect(res.body.permissions).toEqual([]);
  });

  it("answers null name and email for a user the directory does not know", async () => {
    const token = await withPermissions([]);
    tereoRequests.override.getUsersByIds = async () => [];
    const res = await me(token);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: ada.userId, name: null, email: null });
  });

  it("still answers 200 with null name and email when the directory fails", async () => {
    const token = await withPermissions([DATA_READ]);
    tereoRequests.override.getUsersByIds = async () => {
      throw new Error("tereo down");
    };
    const res = await me(token);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id: ada.userId,
      type: "user",
      name: null,
      email: null,
      permissions: ["zeteo.data.read"],
    });
  });

  it("answers with Cache-Control no-store", async () => {
    const res = await fetch(`${app.url}/v1/me`, {
      headers: { Authorization: `Bearer ${await withPermissions([])}` },
    });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("drops the token's cached introspection before verifying it, so a changed permission shows at once", async () => {
    const token = await withPermissions([DATA_READ]);
    const auth = getTereo().auth;
    const order: string[] = [];
    vi.spyOn(auth, "invalidateToken").mockImplementation(async (t) => {
      order.push(`drop ${t}`);
    });
    const verify = auth.requireAuth.bind(auth);
    vi.spyOn(auth, "requireAuth").mockImplementation((req, res, next) => {
      order.push("verify");
      return verify(req, res, next);
    });
    const res = await me(token);
    expect(res.status).toBe(200);
    expect(order).toEqual([`drop ${token}`, "verify"]);
  });

  it("still answers when dropping the cached introspection fails", async () => {
    const token = await withPermissions([DATA_READ]);
    vi.spyOn(getTereo().auth, "invalidateToken").mockRejectedValue(
      new Error("redis down")
    );
    const res = await me(token);
    expect(res.status).toBe(200);
  });

  it("answers 401 without a token", async () => {
    expect((await me(null)).status).toBe(401);
  });
});
