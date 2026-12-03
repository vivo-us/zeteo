// @module-tag int
// @module-tag platform
import type { Principal } from "../../../../principals/directory.js";
import { grantsReadToken } from "../../../support/grants.js";
import { serviceCaller } from "../../../support/callers.js";
import { startV1Routes } from "../../../support/v1App.js";
import { fetchJson } from "../../../support/http.js";
import {
  DATA_READ,
  UPLOADS_WRITE,
  GRANTS_READ,
  RUNS_READ,
} from "../../../../definitions/tereoDeclaration.js";
import {
  absentId,
  createGroup,
  createUser,
  unique,
  type TestGroup,
  type TestUser,
} from "../../../support/tereo.js";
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

const tag = `Zq${unique()}`;
let ADA: string;
let GROUP: string;
let GONE: string;
let ada: Principal;
let analysts: Principal;

describe("/v1/principals", () => {
  let app: Awaited<ReturnType<typeof startV1Routes>>;

  let readToken: string;

  const search = (query: string, token: string | null = readToken) =>
    fetchJson("GET", `${app.url}/v1/principals${query}`, token);
  const lookup = (body: unknown, token: string | null = readToken) =>
    fetchJson("POST", `${app.url}/v1/principals/lookup`, token, body);
  const asPrincipal = (u: TestUser): Principal => ({
    type: "user",
    id: u.id,
    name: u.name,
    email: u.email,
    status: "active",
  });
  const asGroupPrincipal = (g: TestGroup): Principal => ({
    type: "group",
    id: g.id,
    name: g.name,
    status: "active",
  });
  const pagerGroups = (letters: string[]) =>
    Promise.all(
      letters.map((letter) => createGroup({ name: `Pg-${tag}-${letter}` }))
    );

  beforeAll(async () => {
    app = await startV1Routes();
    readToken = await grantsReadToken();
    const user = await createUser({
      name: `Ada ${tag}`,
      email: `ada-${tag}@example.test`.toLowerCase(),
      password: false,
    });
    const group = await createGroup({ name: `Analysts ${tag}` });
    ADA = user.id;
    GROUP = group.id;
    GONE = absentId();
    ada = asPrincipal(user);
    analysts = asGroupPrincipal(group);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    tereoRequests.override = {};
  });
  afterAll(() => app.close());

  describe("GET /", () => {
    it("answers with Cache-Control no-store", async () => {
      const res = await fetch(
        `${app.url}/v1/principals?filter[type]=user&filter[name]=ada&filter[name_op]=contains`,
        {
          headers: { Authorization: `Bearer ${readToken}` },
        }
      );
      expect(res.headers.get("cache-control")).toBe("no-store");
    });

    it("finds a seeded user by name and a group by name", async () => {
      const users = await search(
        `?filter[type]=user&filter[name]=ada ${tag}&filter[name_op]=contains`
      );
      expect(users.status).toBe(200);
      expect(users.body).toEqual({
        data: [ada],
        hasMore: false,
        limit: 50,
        nextCursor: null,
        prevCursor: null,
      });
      const groups = await search(
        `?filter[type]=group&filter[name]=analysts ${tag}&filter[name_op]=contains`
      );
      expect(groups.body.data).toEqual([analysts]);
      expect(groups.body.data[0]).not.toHaveProperty("email");
    });

    it("pages by name with signed cursors, forward and back", async () => {
      const pagers = await pagerGroups(["A", "B", "C"]);
      const query = `filter[type]=group&filter[name]=pg-${tag}&filter[name_op]=contains`;
      const first = await search(`?${query}&limit=2`);
      expect(first.body.data.map((p: Principal) => p.id)).toEqual([
        pagers[0].id,
        pagers[1].id,
      ]);
      expect(first.body).toMatchObject({
        hasMore: true,
        limit: 2,
        prevCursor: null,
      });
      const second = await search(
        `?${query}&limit=2&cursor=${first.body.nextCursor}`
      );
      expect(second.body.data.map((p: Principal) => p.id)).toEqual([
        pagers[2].id,
      ]);
      expect(second.body).toMatchObject({ hasMore: false, nextCursor: null });
      const back = await search(
        `?${query}&limit=2&cursor=${second.body.prevCursor}`
      );
      expect(back.body.data.map((p: Principal) => p.id)).toEqual([
        pagers[0].id,
        pagers[1].id,
      ]);
      const desc = await search(`?${query}&sortDir=desc&limit=1`);
      expect(desc.body.data[0].id).toBe(pagers[2].id);
    });

    it("refuses a cursor read with other filters, and a search without its terms", async () => {
      await pagerGroups(["A", "B"]);
      const base = `filter[type]=group&filter[name_op]=contains`;
      const first = await search(`?${base}&filter[name]=pg-${tag}&limit=1`);
      expect(first.body.nextCursor).toBeTruthy();
      const other = await search(
        `?${base}&filter[name]=pg&limit=1&cursor=${first.body.nextCursor}`
      );
      expect(other.status).toBe(400);
      expect(other.body.error).toBe("invalid_cursor");
      expect((await search("?filter[type]=user")).status).toBe(400);
      expect((await search("?type=user&q=ada")).status).toBe(400);
      expect((await search(`?${base}&filter[name]=ada&limit=201`)).status).toBe(
        400
      );
    });

    it("answers 403 to a holder of only zeteo.data.read", async () => {
      const res = await search(
        `?filter[type]=user&filter[name]=ada&filter[name_op]=contains`,
        (await serviceCaller([DATA_READ])).token
      );
      expect(res.status).toBe(403);
    });

    it("answers 403 to a holder of only zeteo.runs.read", async () => {
      const res = await search(
        `?filter[type]=user&filter[name]=ada&filter[name_op]=contains`,
        (await serviceCaller([RUNS_READ])).token
      );
      expect(res.status).toBe(403);
    });

    it("answers 200 to a service account holding zeteo.grants.read", async () => {
      const res = await search(
        `?filter[type]=user&filter[name]=ada ${tag}&filter[name_op]=contains`,
        (await serviceCaller([GRANTS_READ])).token
      );
      expect(res.status).toBe(200);
    });

    it("answers 401 without a token", async () => {
      expect(
        (
          await search(
            `?filter[type]=user&filter[name]=ada&filter[name_op]=contains`,
            null
          )
        ).status
      ).toBe(401);
    });

    it("answers 502 tereo_unreachable when the directory fails", async () => {
      tereoRequests.override.listGroups = async () => {
        throw new Error("tereo down");
      };
      const res = await search(
        `?filter[type]=group&filter[name]=ada&filter[name_op]=contains`
      );
      expect(res.status).toBe(502);
      expect(res.body.error).toBe("tereo_unreachable");
    });
  });

  describe("POST /lookup", () => {
    it("answers with Cache-Control no-store", async () => {
      const res = await fetch(`${app.url}/v1/principals/lookup`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${readToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ principals: [{ type: "user", id: ADA }] }),
      });
      expect(res.headers.get("cache-control")).toBe("no-store");
    });

    it("returns principals in order, an unknown one orphaned", async () => {
      const res = await lookup({
        principals: [
          { type: "group", id: GROUP },
          { type: "user", id: GONE },
          { type: "user", id: ADA },
        ],
      });
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual([
        analysts,
        { type: "user", id: GONE, name: null, email: null, status: "orphaned" },
        ada,
      ]);
    });

    it("lets a holder of only zeteo.runs.read look up", async () => {
      const res = await lookup(
        { principals: [{ type: "user", id: ADA }] },
        (await serviceCaller([RUNS_READ])).token
      );
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual([ada]);
    });

    it("answers 403 naming the permissions to a holder of none", async () => {
      for (const permissions of [[DATA_READ], [UPLOADS_WRITE]]) {
        const res = await lookup(
          { principals: [{ type: "user", id: ADA }] },
          (await serviceCaller(permissions)).token
        );
        expect(res.status).toBe(403);
        expect(res.body.error_description).toBe(
          `Requires one of: ${GRANTS_READ}, ${RUNS_READ}, ${UPLOADS_WRITE}`
        );
      }
    });

    it("answers 200 to a service account holding zeteo.grants.read", async () => {
      const res = await lookup(
        { principals: [{ type: "user", id: ADA }] },
        (await serviceCaller([GRANTS_READ])).token
      );
      expect(res.status).toBe(200);
    });

    it("answers 401 without a token", async () => {
      const res = await lookup(
        { principals: [{ type: "user", id: ADA }] },
        null
      );
      expect(res.status).toBe(401);
    });

    it("answers 502 tereo_unreachable when the directory fails", async () => {
      tereoRequests.override.getUsersByIds = async () => {
        throw new Error("tereo down");
      };
      const res = await lookup({ principals: [{ type: "user", id: ADA }] });
      expect(res.status).toBe(502);
      expect(res.body.error).toBe("tereo_unreachable");
    });
  });
});
