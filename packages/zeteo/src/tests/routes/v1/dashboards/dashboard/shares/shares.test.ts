// @module-tag int
// @module-tag platform
import { removeDashboardsOf } from "../../../../../support/panelDecisions.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { removeSources } from "../../../../../support/sources.js";
import { orgHuman } from "../../../../../support/orgCallers.js";
import { sharedToken } from "../../../../../support/callers.js";
import { ENGINES } from "../../../../../support/engines.js";
import {
  DASHBOARDS_READ,
  DASHBOARDS_WRITE,
  DATA_READ,
} from "../../../../../../definitions/tereoDeclaration.js";
import {
  humanWithOrders,
  userWithOrders,
} from "../../../../../support/savedQueries.js";
import {
  dashboardOf,
  dashboardsCall,
  shareDashboardDirectly,
} from "../../../../../support/dashboards.js";
import {
  grantTo,
  removeRunsOf,
  seedQuerySource,
  type SeededSource,
} from "../../../../../support/queries.js";
import {
  absentId,
  createGroup,
  createOrganization,
} from "../../../../../support/tereo.js";

const OTHER_ORG_MESSAGE =
  "Groups can only be shared with in your signed-in organization";

describe("/v1/dashboards/:dashboardId/shares", () => {
  let source: SeededSource;
  const users: string[] = [];
  let orgA: string;
  let orgB: string;
  const user = async () => {
    const u = await userWithOrders(source, "all");
    users.push(u.id);
    return u;
  };
  /** A human of the organization who may read the orders. */
  const orgUser = async (org: string) => {
    const u = await orgHuman(org, [DATA_READ]);
    const principal = { type: "user" as const, id: u.userId };
    await grantTo(principal, source.tables.orders!, "all");
    users.push(u.userId);
    return { id: u.userId, token: u.token, principal };
  };
  const put = (id: string, token: string, principals: unknown[]) =>
    dashboardsCall("PUT", `/${id}/shares`, token, { principals });

  beforeAll(async () => {
    source = await seedQuerySource(ENGINES[0]!, {}, "dashshares");
    [orgA, orgB] = (
      await Promise.all([createOrganization(), createOrganization()])
    ).map((o) => o.id);
  });
  afterAll(async () => {
    await removeDashboardsOf(users);
    await removeRunsOf(users);
    await removeSources([source.id]);
  });

  it("shares with a user, answers the list with no warnings, and lets them read it", async () => {
    const owner = await user();
    const recipient = await humanWithOrders(source, "all");
    users.push(recipient.id);
    const id = await dashboardOf(owner.token);
    const res = await put(id, owner.token, [recipient.principal]);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      data: [
        {
          type: "user",
          id: recipient.id,
          name: recipient.user.name,
          email: recipient.user.email,
          sharedAt: expect.any(String),
        },
      ],
    });
    const listed = await dashboardsCall("GET", `/${id}/shares`, owner.token);
    expect(listed.body).toMatchObject({ data: res.body.data, hasMore: false });
    expect(
      (await dashboardsCall("GET", `/${id}`, recipient.token)).status
    ).toBe(200);
    // Nothing for a recipient to list.
    expect(
      (await dashboardsCall("GET", `/${id}/shares`, recipient.token)).status
    ).toBe(404);
  });

  it("shares with a group, which reaches its members", async () => {
    const owner = await user();
    const member = await humanWithOrders(source, "all");
    users.push(member.id);
    const g = await createGroup({ members: [member.id] });
    const id = await dashboardOf(owner.token);
    expect(
      (await put(id, owner.token, [{ type: "group", id: g.id }])).status
    ).toBe(200);
    expect((await dashboardsCall("GET", `/${id}`, member.token)).status).toBe(
      200
    );
    const shared = await dashboardsCall("GET", "?scope=shared", member.token);
    expect(shared.body.data.map((d: { id: string }) => d.id)).toEqual([id]);
  });

  it("refuses a group of another organization, with the message, and changes nothing", async () => {
    const mine = await orgUser(orgA);
    const id = await dashboardOf(mine.token);
    const foreign = await createGroup({ organizationId: orgB });
    const local = await createGroup({ organizationId: orgA });
    const bad = await put(id, mine.token, [{ type: "group", id: foreign.id }]);
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe("invalid_share");
    expect(bad.body.error_description).toBe(OTHER_ORG_MESSAGE);
    expect(
      (await put(id, mine.token, [{ type: "group", id: local.id }])).status
    ).toBe(200);
    const listed = await dashboardsCall("GET", `/${id}/shares`, mine.token);
    expect(listed.body.data.map((s: { id: string }) => s.id)).toEqual([
      local.id,
    ]);
    // Signed in to no organization, only a global group is allowed.
    const owner = await user();
    const plain = await dashboardOf(owner.token);
    const orgOnly = await put(plain, owner.token, [
      { type: "group", id: local.id },
    ]);
    expect(orgOnly.status).toBe(400);
    expect(orgOnly.body.error).toBe("invalid_share");
  });

  it("refuses the owner as a recipient, and a group that does not exist", async () => {
    const owner = await user();
    const id = await dashboardOf(owner.token);
    const self = await put(id, owner.token, [owner.principal]);
    expect(self.status).toBe(400);
    expect(self.body.error).toBe("invalid_share");
    const ghost = await put(id, owner.token, [
      { type: "group", id: absentId() },
    ]);
    expect(ghost.status).toBe(400);
    expect(ghost.body.error).toBe("invalid_share");
  });

  it("replaces the whole list, so a removed recipient loses access", async () => {
    const owner = await user();
    const a = await user();
    const b = await user();
    const id = await dashboardOf(owner.token);
    await put(id, owner.token, [a.principal, b.principal]);
    const res = await put(id, owner.token, [b.principal]);
    expect(res.body.data.map((s: { id: string }) => s.id)).toEqual([b.id]);
    expect((await dashboardsCall("GET", `/${id}`, a.token)).status).toBe(404);
    expect((await dashboardsCall("GET", `/${id}`, b.token)).status).toBe(200);
  });

  it("is a 404 to a stranger and a recipient; readers may list, writers may replace", async () => {
    const owner = await user();
    const recipient = await user();
    const stranger = await user();
    const id = await dashboardOf(owner.token);
    await shareDashboardDirectly(id, recipient.principal, owner.id);
    for (const who of [recipient, stranger]) {
      expect(
        (await dashboardsCall("GET", `/${id}/shares`, who.token)).status
      ).toBe(404);
      expect((await put(id, who.token, [])).status).toBe(404);
    }
    const reader = await sharedToken([DATA_READ, DASHBOARDS_READ]);
    expect((await dashboardsCall("GET", `/${id}/shares`, reader)).status).toBe(
      200
    );
    expect((await put(id, reader, [])).status).toBe(403);
    const writer = await sharedToken([DATA_READ, DASHBOARDS_WRITE]);
    expect((await put(id, writer, [])).status).toBe(200);
    expect(
      (await dashboardsCall("GET", `/${id}`, recipient.token)).status
    ).toBe(404);
  });
});
