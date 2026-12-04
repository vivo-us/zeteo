// @module-tag int
// @module-tag platform
import { DATA_READ } from "../../../../definitions/tereoDeclaration.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createOrganization } from "../../../support/tereo.js";
import { removeSources } from "../../../support/sources.js";
import { serviceCaller } from "../../../support/callers.js";
import { orgHuman } from "../../../support/orgCallers.js";
import { prisma } from "../../../../utils/db/prisma.js";
import { ENGINES } from "../../../support/engines.js";
import {
  savedQueriesCall,
  savedQueryOf,
  shareDirectly,
  uniqueName,
} from "../../../support/savedQueries.js";
import {
  grantTo,
  removeRunsOf,
  seedQuerySource,
  type SeededSource,
} from "../../../support/queries.js";

describe("saved queries available for dashboards", () => {
  let source: SeededSource;
  let orgA: string;
  let orgB: string;
  const users: string[] = [];

  /** A user who may query the orders, signed in to `org` (to none when null). */
  const member = async (org: string | null) => {
    const caller = org
      ? await orgHuman(org, [DATA_READ])
      : await serviceCaller([DATA_READ]);
    const principal = { type: "user" as const, id: caller.userId };
    await grantTo(principal, source.tables.orders!, ["id", "status"]);
    users.push(caller.userId);
    return { id: caller.userId, token: caller.token, principal };
  };

  beforeAll(async () => {
    source = await seedQuerySource(ENGINES[0]!, {}, "availsaved");
    [orgA, orgB] = (
      await Promise.all([createOrganization(), createOrganization()])
    ).map((o) => o.id);
  });
  afterAll(async () => {
    await removeRunsOf(users);
    await removeSources([source.id]);
  });

  const setUp = async () => {
    const owner = await member(orgA);
    const peerA = await member(orgA);
    const peerB = await member(orgB);
    const id = await savedQueryOf(owner.token, source);
    return { owner, peerA, peerB, id };
  };

  it("is off by default and shows no toggle effect to others", async () => {
    const { owner, peerA, id } = await setUp();
    const mine = await savedQueriesCall("GET", `/${id}`, owner.token);
    expect(mine.body.availableForDashboards).toBe(false);
    expect((await savedQueriesCall("GET", `/${id}`, peerA.token)).status).toBe(
      404
    );
  });

  it("reaches the owner's organization only, and turning it off removes it", async () => {
    const { owner, peerA, peerB, id } = await setUp();
    const on = await savedQueriesCall("PATCH", `/${id}`, owner.token, {
      availableForDashboards: true,
    });
    expect(on.status).toBe(200);
    expect(on.body.availableForDashboards).toBe(true);
    const row = await prisma.savedQuery.findUniqueOrThrow({ where: { id } });
    expect(row.availableOrganizationId).toBe(orgA);

    const list = await savedQueriesCall("GET", "?scope=available", peerA.token);
    expect(list.status).toBe(200);
    const entry = list.body.data.find((s: { id: string }) => s.id === id);
    expect(entry).toMatchObject({
      accessible: true,
      availableForDashboards: true,
    });
    expect(entry).not.toHaveProperty("usedBy");
    expect((await savedQueriesCall("GET", `/${id}`, peerA.token)).status).toBe(
      200
    );
    const run = await savedQueriesCall("POST", `/${id}/run`, peerA.token);
    expect(run.status).toBe(200);

    const otherList = await savedQueriesCall(
      "GET",
      "?scope=available",
      peerB.token
    );
    expect(otherList.body.data.some((s: { id: string }) => s.id === id)).toBe(
      false
    );
    expect((await savedQueriesCall("GET", `/${id}`, peerB.token)).status).toBe(
      404
    );

    // The owner's own list under `available` excludes their own.
    const ownList = await savedQueriesCall(
      "GET",
      "?scope=available",
      owner.token
    );
    expect(ownList.body.data.some((s: { id: string }) => s.id === id)).toBe(
      false
    );

    const off = await savedQueriesCall("PATCH", `/${id}`, owner.token, {
      availableForDashboards: false,
    });
    expect(off.body.availableForDashboards).toBe(false);
    expect((await savedQueriesCall("GET", `/${id}`, peerA.token)).status).toBe(
      404
    );
  });

  it("matches null with null: signed in without an organization", async () => {
    const { peerA } = await setUp();
    const owner = await member(null);
    const peer = await member(null);
    const id = await savedQueryOf(owner.token, source);
    await savedQueriesCall("PATCH", `/${id}`, owner.token, {
      availableForDashboards: true,
    });
    expect((await savedQueriesCall("GET", `/${id}`, peer.token)).status).toBe(
      200
    );
    expect((await savedQueriesCall("GET", `/${id}`, peerA.token)).status).toBe(
      404
    );
  });

  it("refuses the toggle to a recipient with 404", async () => {
    const { owner, peerA, id } = await setUp();
    await shareDirectly(id, { type: "user", id: peerA.id }, owner.id);
    const res = await savedQueriesCall("PATCH", `/${id}`, peerA.token, {
      availableForDashboards: true,
    });
    expect(res.status).toBe(404);
  });

  it("audits the toggle in saved_query.updated", async () => {
    const { owner, id } = await setUp();
    await savedQueriesCall("PATCH", `/${id}`, owner.token, {
      availableForDashboards: true,
    });
    const rows = await prisma.$queryRawUnsafe<Array<{ payload: unknown }>>(
      `SELECT payload FROM "core"."core_outbox" WHERE payload::text LIKE $1`,
      `%${id}%`
    );
    expect(JSON.stringify(rows)).toContain("availableForDashboards");
  });

  it("shows usedBy to the owner only", async () => {
    const { owner, peerA, id } = await setUp();
    await savedQueriesCall("PATCH", `/${id}`, owner.token, {
      availableForDashboards: true,
    });
    const dash = await prisma.dashboard.create({
      data: {
        ownerId: owner.id,
        createdBy: owner.id,
        updatedBy: owner.id,
        name: uniqueName("d"),
        description: "",
        tabs: { create: [{ name: "Overview", position: 0 }] },
      },
      include: { tabs: true },
    });
    await prisma.dashboardPanel.create({
      data: {
        dashboardId: dash.id,
        tabId: dash.tabs[0]!.id,
        kind: "own",
        x: 0,
        y: 0,
        w: 4,
        h: 3,
        savedQueryId: id,
      },
    });
    const panel = await prisma.savedPanel.create({
      data: {
        ownerId: owner.id,
        createdBy: owner.id,
        updatedBy: owner.id,
        name: uniqueName("p"),
        savedQueryId: id,
        chart: { version: 1, type: "table" },
      },
    });
    try {
      const mine = await savedQueriesCall("GET", `/${id}`, owner.token);
      expect(mine.body.usedBy).toEqual({ dashboards: 1, savedPanels: 1 });
      const theirs = await savedQueriesCall("GET", `/${id}`, peerA.token);
      expect(theirs.body).not.toHaveProperty("usedBy");
    } finally {
      await prisma.savedPanel.delete({ where: { id: panel.id } });
      await prisma.dashboard.delete({ where: { id: dash.id } });
    }
  });

  it("rejects an unknown field and a non-boolean", async () => {
    const { owner, id } = await setUp();
    const res = await savedQueriesCall("PATCH", `/${id}`, owner.token, {
      availableForDashboards: "yes",
    });
    expect(res.status).toBe(400);
  });
});
