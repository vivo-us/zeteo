import { DATA_READ } from "../../../../../definitions/tereoDeclaration.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serviceCaller } from "../../../../support/callers.js";
import { orgHuman } from "../../../../support/orgCallers.js";
import { startV1Routes } from "../../../../support/v1App.js";
import { fetchJson } from "../../../../support/http.js";
import {
  adminGet,
  createGroup,
  createOrganization,
  createUser,
  unique,
} from "../../../../support/tereo.js";

// @module-tag int
// @module-tag platform

const tag = `Zq${unique()}`;

describe("GET /v1/me/principals", () => {
  let app: Awaited<ReturnType<typeof startV1Routes>>;
  let token: string;
  let tokenWithoutOrg: string;
  let GLOBAL: string;
  let IN_A: string;
  let IN_B: string;
  let ADA: string;
  let botName: string;
  const search = (query: string, t: string | null = token) =>
    fetchJson("GET", `${app.url}/v1/me/principals${query}`, t);
  const byName = (type: string, name: string) =>
    `?filter[type]=${type}&filter[name]=${encodeURIComponent(name)}&filter[name_op]=contains`;

  beforeAll(async () => {
    app = await startV1Routes();
    const orgA = await createOrganization();
    const orgB = await createOrganization();
    token = (await orgHuman(orgA.id, [DATA_READ])).token;
    tokenWithoutOrg = (await serviceCaller([DATA_READ])).token;
    GLOBAL = (await createGroup({ name: `Team global ${tag}` })).id;
    IN_A = (
      await createGroup({ name: `Team a ${tag}`, organizationId: orgA.id })
    ).id;
    IN_B = (
      await createGroup({ name: `Team b ${tag}`, organizationId: orgB.id })
    ).id;
    ADA = (
      await createUser({
        name: `Ada ${tag}`,
        email: `ada-${tag}@example.test`.toLowerCase(),
        password: false,
      })
    ).id;
    const bot = await serviceCaller([]);
    botName = (await adminGet(`/v1/admin/users/${bot.userId}`)).body
      .name as string;
  });
  afterAll(() => app.close());

  it("lists global groups and the caller's organization's, not another's", async () => {
    const res = await search(byName("group", tag));
    expect(res.status).toBe(200);
    const ids = (res.body.data as Array<{ id: string }>).map((g) => g.id);
    expect(ids.sort()).toEqual([GLOBAL, IN_A].sort());
    expect(ids).not.toContain(IN_B);
  });

  it("lists a caller with no organization only the global groups", async () => {
    const res = await search(byName("group", tag), tokenWithoutOrg);
    expect(res.body.data.map((g: { id: string }) => g.id)).toEqual([GLOBAL]);
  });

  it("finds a user, and no service account", async () => {
    const res = await search(byName("user", tag));
    expect(res.status).toBe(200);
    expect(res.body.data.map((u: { id: string }) => u.id)).toEqual([ADA]);
    const bots = await search(byName("user", botName));
    expect(bots.status).toBe(200);
    expect(bots.body.data).toEqual([]);
  });

  it("answers 400 to a q shorter than 2, and 403 without zeteo.data.read", async () => {
    expect((await search(byName("user", "a"))).status).toBe(400);
    const none = await search(
      byName("user", "ada"),
      (await serviceCaller([])).token
    );
    expect(none.status).toBe(403);
  });
});
