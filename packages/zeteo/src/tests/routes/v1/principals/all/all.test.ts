// @module-tag int
// @module-tag platform
import type { Principal } from "../../../../../principals/directory.js";
import { grantsReadToken } from "../../../../support/grants.js";
import { serviceCaller } from "../../../../support/callers.js";
import { startV1Routes } from "../../../../support/v1App.js";
import { fetchJson } from "../../../../support/http.js";
import {
  DATA_READ,
  GRANTS_READ,
  RUNS_READ,
} from "../../../../../definitions/tereoDeclaration.js";
import {
  adminGet,
  createGroup,
  createOrganization,
  createUser,
  archiveGroup,
  deactivateUser,
  unique,
} from "../../../../support/tereo.js";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

// The admin directory is kept 15 s in the process serving it. This file serves
// the routes from its own process and seeds Tereo before the first listing.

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

const tag = `Zq${unique()}`;

describe("GET /v1/principals/all", () => {
  let app: Awaited<ReturnType<typeof startV1Routes>>;
  let readToken: string;
  let ADA: string;
  let BOT: string;
  let botName: string;
  let GLOBAL: string;
  let IN_ORG: string;
  let INACTIVE: string;
  let ARCHIVED: string;
  const list = (token: string | null = readToken, query = "") =>
    fetchJson("GET", `${app.url}/v1/principals/all${query}`, token);
  const byTag = `?filter[name]=${tag}&filter[name_op]=contains`;
  const ours = (data: Principal[]) =>
    data.filter((p) =>
      new Set<string>([ADA, BOT, GLOBAL, IN_ORG, INACTIVE, ARCHIVED]).has(p.id)
    );

  beforeAll(async () => {
    app = await startV1Routes();
    readToken = await grantsReadToken();
    ADA = (
      await createUser({
        name: `a ${tag}`,
        email: `ada-${tag}@example.test`.toLowerCase(),
        password: false,
      })
    ).id;
    INACTIVE = (
      await createUser({
        name: `e ${tag}`,
        email: `e-${tag}@example.test`.toLowerCase(),
        password: false,
      })
    ).id;
    await deactivateUser(INACTIVE);
    ARCHIVED = (await createGroup({ name: `f ${tag}` })).id;
    await archiveGroup(ARCHIVED);
    BOT = (await serviceCaller([])).userId;
    botName = (await adminGet(`/v1/admin/users/${BOT}`)).body.name as string;
    GLOBAL = (await createGroup({ name: `B ${tag}` })).id;
    IN_ORG = (
      await createGroup({
        name: `d ${tag}`,
        organizationId: (await createOrganization()).id,
      })
    ).id;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    tereoRequests.override = {};
  });
  afterAll(() => app.close());

  // First: nothing is listed yet, so the 15 s snapshot is empty and a listing reads Tereo.
  it("answers 502 tereo_unreachable when the directory fails", async () => {
    tereoRequests.override.listGroups = async () => {
      throw new Error("tereo down");
    };
    const res = await list();
    expect(res.status).toBe(502);
    expect(res.body.error).toBe("tereo_unreachable");
  });

  it("lists every user, service accounts included, and every group of any organization, by name", async () => {
    const res = await list(readToken, byTag);
    expect(res.status).toBe(200);
    expect(ours(res.body.data).map((p) => p.id)).toEqual([
      ADA,
      GLOBAL,
      IN_ORG,
      INACTIVE,
    ]);
    const group = res.body.data.find((p: Principal) => p.id === GLOBAL);
    expect(group).toEqual({
      type: "group",
      id: GLOBAL,
      name: `B ${tag}`,
      status: "active",
    });
    expect(ours(res.body.data).map((p) => p.id)).not.toContain(ARCHIVED);
    const inactive = res.body.data.find((p: Principal) => p.id === INACTIVE);
    expect(inactive.status).toBe("inactive");
    const bots = await list(
      readToken,
      `?filter[name]=${botName}&filter[name_op]=contains`
    );
    expect(ours(bots.body.data).map((p) => p.id)).toEqual([BOT]);
  });

  it("answers with Cache-Control no-store", async () => {
    const res = await fetch(`${app.url}/v1/principals/all`, {
      headers: { Authorization: `Bearer ${readToken}` },
    });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("answers 403 to a holder of only zeteo.data.read or zeteo.runs.read, 401 without a token", async () => {
    for (const permission of [DATA_READ, RUNS_READ]) {
      const res = await list((await serviceCaller([permission])).token);
      expect(res.status).toBe(403);
    }
    expect((await list(null)).status).toBe(401);
  });

  it("answers 200 to a service account holding zeteo.grants.read", async () => {
    const res = await list((await serviceCaller([GRANTS_READ])).token);
    expect(res.status).toBe(200);
  });

  it("answers 400 to a plain parameter, and narrows by filter[type] and filter[name]", async () => {
    expect((await list(readToken, "?q=ada")).status).toBe(400);
    const groups = await list(readToken, "?filter[type]=group");
    expect(groups.body.data.every((p: Principal) => p.type === "group")).toBe(
      true
    );
    const named = await list(readToken, byTag);
    expect(named.status).toBe(200);
    expect(named.body).toMatchObject({ hasMore: false, limit: 50 });
  });
});
