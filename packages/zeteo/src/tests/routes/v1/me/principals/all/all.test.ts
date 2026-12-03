import { DATA_READ } from "../../../../../../definitions/tereoDeclaration.js";
import type { Principal } from "../../../../../../principals/directory.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serviceCaller } from "../../../../../support/callers.js";
import { orgHuman } from "../../../../../support/orgCallers.js";
import { startV1Routes } from "../../../../../support/v1App.js";
import { fetchJson } from "../../../../../support/http.js";
import {
  adminGet,
  createGroup,
  createOrganization,
  createUser,
  unique,
} from "../../../../../support/tereo.js";

// @module-tag int
// @module-tag platform

const tag = `Zq${unique()}`;

describe("GET /v1/me/principals/all", () => {
  let app: Awaited<ReturnType<typeof startV1Routes>>;
  let token: string;
  let tokenWithoutOrg: string;
  let GLOBAL: string;
  let IN_A: string;
  let IN_B: string;
  let ADA: string;
  let BOT: string;
  let botName: string;
  const list = (
    t: string | null = token,
    query = `?filter[name]=${tag}&filter[name_op]=contains`
  ) => fetchJson("GET", `${app.url}/v1/me/principals/all${query}`, t);
  const ours = (data: Principal[]) =>
    data
      .map((p) => p.id)
      .filter((id) => new Set<string>([GLOBAL, IN_A, IN_B, ADA, BOT]).has(id));

  beforeAll(async () => {
    app = await startV1Routes();
    const orgA = await createOrganization();
    const orgB = await createOrganization();
    token = (await orgHuman(orgA.id, [DATA_READ])).token;
    tokenWithoutOrg = (await serviceCaller([DATA_READ])).token;
    GLOBAL = (await createGroup({ name: `b ${tag}` })).id;
    IN_A = (await createGroup({ name: `c ${tag}`, organizationId: orgA.id }))
      .id;
    IN_B = (await createGroup({ name: `d ${tag}`, organizationId: orgB.id }))
      .id;
    ADA = (
      await createUser({
        name: `a ${tag}`,
        email: `ada-${tag}@example.test`.toLowerCase(),
        password: false,
      })
    ).id;
    const bot = await serviceCaller([]);
    BOT = bot.userId;
    botName = (await adminGet(`/v1/admin/users/${BOT}`)).body.name as string;
  });
  afterAll(() => app.close());

  it("lists human users, global groups and the caller's organization's, by name", async () => {
    const res = await list();
    expect(res.status).toBe(200);
    expect(ours(res.body.data)).toEqual([ADA, GLOBAL, IN_A]);
  });

  it("lists a caller with no organization only the global groups", async () => {
    const res = await list(tokenWithoutOrg);
    expect(ours(res.body.data)).toEqual([ADA, GLOBAL]);
  });

  it("leaves out service accounts", async () => {
    const res = await list(
      token,
      `?filter[name]=${botName}&filter[name_op]=contains`
    );
    expect(res.status).toBe(200);
    expect(ours(res.body.data)).toEqual([]);
  });

  it("answers with Cache-Control no-store", async () => {
    const res = await fetch(`${app.url}/v1/me/principals/all`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("answers 403 without zeteo.data.read, 401 without a token, 400 to a query parameter", async () => {
    expect((await list((await serviceCaller([])).token)).status).toBe(403);
    expect((await list(null)).status).toBe(401);
    expect((await list(token, "?type=user")).status).toBe(400);
  });
});
