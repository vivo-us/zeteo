// @module-tag int
// @module-tag platform
import { serviceCaller, sharedToken } from "../../../../../support/callers.js";
import { removeDashboardsOf } from "../../../../../support/panelDecisions.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { removeSources } from "../../../../../support/sources.js";
import { ENGINES } from "../../../../../support/engines.js";
import { absentId } from "../../../../../support/tereo.js";
import {
  DASHBOARDS_READ,
  DASHBOARDS_WRITE,
  DATA_READ,
} from "../../../../../../definitions/tereoDeclaration.js";
import {
  humanWithOrders,
  uniqueName,
  userWithOrders,
} from "../../../../../support/savedQueries.js";
import {
  dashboardOf,
  dashboardsCall,
  shareDashboardDirectly,
} from "../../../../../support/dashboards.js";
import {
  removeRunsOf,
  seedQuerySource,
  type SeededSource,
} from "../../../../../support/queries.js";

describe("POST /v1/dashboards/:dashboardId/transfer", () => {
  let source: SeededSource;
  const users: string[] = [];
  const user = async () => {
    const u = await userWithOrders(source, "all");
    users.push(u.id);
    return u;
  };
  /** The new owner: a person the directory knows, not a service account. */
  const human = async () => {
    const u = await humanWithOrders(source, "all");
    users.push(u.id);
    return u;
  };
  const transfer = (id: string, token: string, body: unknown) =>
    dashboardsCall("POST", `/${id}/transfer`, token, body);
  const ids = (res: { body: { data: Array<{ id: string }> } }) =>
    res.body.data.map((d) => d.id);

  beforeAll(async () => {
    source = await seedQuerySource(ENGINES[0]!, {}, "dashtransfer");
  });
  afterAll(async () => {
    await removeDashboardsOf(users);
    await removeRunsOf(users);
    await removeSources([source.id]);
  });

  it("hands it to the new owner; the old one keeps it as shared by default", async () => {
    const owner = await user();
    const next = await human();
    const id = await dashboardOf(owner.token);
    const res = await transfer(id, owner.token, { userId: next.id });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id, owner: { id: next.id } });
    expect(res.body).not.toHaveProperty("warning");
    expect(ids(await dashboardsCall("GET", "", next.token))).toEqual([id]);
    expect(ids(await dashboardsCall("GET", "", owner.token))).toEqual([]);
    expect(
      ids(await dashboardsCall("GET", "?scope=shared", owner.token))
    ).toEqual([id]);
    expect(
      (await dashboardsCall("GET", `/${id}/shares`, next.token)).body.data
    ).toEqual([expect.objectContaining({ type: "user", id: owner.id })]);
    expect(
      (await dashboardsCall("GET", `/${id}/shares`, owner.token)).status
    ).toBe(404);
  });

  it("with keepAccess false, leaves the old owner nothing", async () => {
    const owner = await user();
    const next = await human();
    const id = await dashboardOf(owner.token);
    const res = await transfer(id, owner.token, {
      userId: next.id,
      keepAccess: false,
    });
    expect(res.status).toBe(200);
    expect((await dashboardsCall("GET", `/${id}`, owner.token)).status).toBe(
      404
    );
  });

  it("drops the share the new owner held", async () => {
    const owner = await user();
    const next = await human();
    const id = await dashboardOf(owner.token);
    await shareDashboardDirectly(id, next.principal, owner.id);
    await transfer(id, owner.token, { userId: next.id, keepAccess: false });
    expect(
      (await dashboardsCall("GET", `/${id}/shares`, next.token)).body.data
    ).toEqual([]);
  });

  it("is a 409 when the new owner has a dashboard of that name", async () => {
    const owner = await user();
    const next = await human();
    const name = uniqueName("clash");
    const id = await dashboardOf(owner.token, { name });
    await dashboardOf(next.token, { name: name.toUpperCase() });
    const res = await transfer(id, owner.token, { userId: next.id });
    expect(res.status).toBe(409);
    expect(
      (await dashboardsCall("GET", `/${id}`, owner.token)).body.owner.id
    ).toBe(owner.id);
  });

  it("refuses the current owner, a service account, and a user the directory lacks", async () => {
    const owner = await user();
    const id = await dashboardOf(owner.token);
    const self = await transfer(id, owner.token, { userId: owner.id });
    expect(self.status).toBe(400);
    expect(self.body.error).toBe("invalid_transfer");
    const service = await serviceCaller([DATA_READ]);
    const svc = await transfer(id, owner.token, { userId: service.userId });
    expect(svc.status).toBe(400);
    expect(svc.body.error).toBe("invalid_transfer");
    const ghost = await transfer(id, owner.token, { userId: absentId() });
    expect(ghost.status).toBe(400);
    expect(ghost.body.error).toBe("invalid_transfer");
    expect(
      (await dashboardsCall("GET", `/${id}`, owner.token)).body.owner.id
    ).toBe(owner.id);
  });

  it("is a 404 to a recipient; readers get a 403; writers may transfer", async () => {
    const owner = await user();
    const recipient = await user();
    const next = await human();
    const id = await dashboardOf(owner.token);
    await shareDashboardDirectly(id, recipient.principal, owner.id);
    expect(
      (await transfer(id, recipient.token, { userId: next.id })).status
    ).toBe(404);
    const reader = await sharedToken([DATA_READ, DASHBOARDS_READ]);
    expect((await transfer(id, reader, { userId: next.id })).status).toBe(403);
    const writer = await sharedToken([DATA_READ, DASHBOARDS_WRITE]);
    const res = await transfer(id, writer, { userId: next.id });
    expect(res.status).toBe(200);
    expect(res.body.owner.id).toBe(next.id);
  });
});
