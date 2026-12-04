// @module-tag int
// @module-tag platform
import { BASE_URL, fetchWithHeaders } from "../../../../../support/http.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { removeSources } from "../../../../../support/sources.js";
import { orgHuman } from "../../../../../support/orgCallers.js";
import { ENGINES } from "../../../../../support/engines.js";
import { randomUUID } from "crypto";
import {
  DATA_READ,
  SAVED_QUERIES_WRITE,
} from "../../../../../../definitions/tereoDeclaration.js";
import {
  humanWithOrders,
  savedQueriesCall,
  savedQueryOf,
  userWithOrders,
} from "../../../../../support/savedQueries.js";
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

describe("/v1/saved-queries/:savedQueryId/shares", () => {
  let source: SeededSource;
  const users: string[] = [];
  let orgA: string;
  let orgB: string;
  const user = async (columns: string[] | "all" = ["id", "status"]) => {
    const u = await userWithOrders(source, columns);
    users.push(u.id);
    return u;
  };
  /** A human of the organization who may run the saved query. */
  const orgUser = async (org: string, permissions = [DATA_READ]) => {
    const u = await orgHuman(org, permissions);
    const principal = { type: "user" as const, id: u.userId };
    await grantTo(principal, source.tables.orders!, ["id", "status"]);
    users.push(u.userId);
    return { id: u.userId, token: u.token, principal };
  };
  const put = (id: string, token: string, principals: unknown[]) =>
    savedQueriesCall("PUT", `/${id}/shares`, token, { principals });

  beforeAll(async () => {
    source = await seedQuerySource(ENGINES[0]!, {}, "savedshares");
    [orgA, orgB] = (
      await Promise.all([createOrganization(), createOrganization()])
    ).map((o) => o.id);
  });
  afterAll(async () => {
    await removeRunsOf(users);
    await removeSources([source.id]);
  });

  it("shares with a user who can run it, with no warning, and lists the share", async () => {
    const owner = await user();
    const recipient = await humanWithOrders(source);
    users.push(recipient.id);
    const id = await savedQueryOf(owner.token, source);
    const res = await put(id, owner.token, [recipient.principal]);
    expect(res.status).toBe(200);
    expect(res.body.warnings).toEqual([]);
    expect(res.body.data).toEqual([
      {
        type: "user",
        id: recipient.id,
        name: recipient.user.name,
        email: recipient.user.email,
        sharedAt: expect.any(String),
      },
    ]);
    const listed = await savedQueriesCall("GET", `/${id}/shares`, owner.token);
    expect(listed.status).toBe(200);
    expect(listed.body).toMatchObject({ data: res.body.data, hasMore: false });
    const seen = await savedQueriesCall("GET", `/${id}`, recipient.token);
    expect(seen.status).toBe(200);
    expect(seen.body.accessible).toBe(true);
  });

  it("lists the shares a page at a time, each page with the whole list's ETag", async () => {
    const owner = await user();
    const [a, b] = [await user(), await user()];
    const id = await savedQueryOf(owner.token, source);
    expect(
      (await put(id, owner.token, [a.principal, b.principal])).status
    ).toBe(200);
    const page = (search: string) =>
      fetchWithHeaders(
        "GET",
        `${BASE_URL}/v1/saved-queries/${id}/shares${search}`,
        owner.token
      );
    const first = await page("?limit=1&sort=sharedAt&includeTotal=true");
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ hasMore: true, total: 2 });
    const second = await page(
      `?limit=1&sort=sharedAt&cursor=${first.body.nextCursor}`
    );
    expect(second.body.hasMore).toBe(false);
    expect(
      [...first.body.data, ...second.body.data].map((s) => s.id).sort()
    ).toEqual([a.id, b.id].sort());
    expect(second.headers.get("etag")).toBe(first.headers.get("etag"));
    // That ETag is the one a replacement checks.
    const replaced = await fetchWithHeaders(
      "PUT",
      `${BASE_URL}/v1/saved-queries/${id}/shares`,
      owner.token,
      { principals: [a.principal] },
      { "If-Match": first.headers.get("etag")! }
    );
    expect(replaced.status).toBe(200);
  });

  it("warns of each newly added user who cannot run it, and only them", async () => {
    const owner = await user();
    const able = await user();
    const unable = await user(["id"]);
    const id = await savedQueryOf(owner.token, source);
    const res = await put(id, owner.token, [able.principal, unable.principal]);
    expect(res.status).toBe(200);
    expect(res.body.warnings).toEqual([
      { type: "user", id: unable.id, accessible: false },
    ]);
    // Not new any more: no warning.
    const again = await put(id, owner.token, [
      able.principal,
      unable.principal,
    ]);
    expect(again.body.warnings).toEqual([]);
  });

  it("gives a group no warning and a group item no email", async () => {
    const owner = await user();
    const g = await createGroup();
    const id = await savedQueryOf(owner.token, source);
    const res = await put(id, owner.token, [{ type: "group", id: g.id }]);
    expect(res.status).toBe(200);
    expect(res.body.warnings).toEqual([]);
    expect(res.body.data).toEqual([
      {
        type: "group",
        id: g.id,
        name: g.name,
        sharedAt: expect.any(String),
      },
    ]);
  });

  it("shows a group share only to a member signed in to the group's organization", async () => {
    const owner = await orgUser(orgA);
    const member = await orgUser(orgA);
    const outsider = await orgUser(orgB);
    const g = await createGroup({
      organizationId: orgA,
      members: [member.id],
    });
    const id = await savedQueryOf(owner.token, source);
    expect(
      (await put(id, owner.token, [{ type: "group", id: g.id }])).status
    ).toBe(200);

    const sharedInA = await savedQueriesCall(
      "GET",
      "?scope=shared",
      member.token
    );
    expect(sharedInA.body.data.map((s: { id: string }) => s.id)).toEqual([id]);
    expect((await savedQueriesCall("GET", `/${id}`, member.token)).status).toBe(
      200
    );

    const sharedInB = await savedQueriesCall(
      "GET",
      "?scope=shared",
      outsider.token
    );
    expect(sharedInB.body.data).toEqual([]);
    expect(
      (await savedQueriesCall("GET", `/${id}`, outsider.token)).status
    ).toBe(404);
  });

  it("refuses a group of another organization, or one the directory does not have", async () => {
    const ownerInA = await orgUser(orgA);
    const owner = await user();
    const theirs = await createGroup({ organizationId: orgB });
    const groupOfA = await createGroup({ organizationId: orgA });
    const idInA = await savedQueryOf(ownerInA.token, source);
    const id = await savedQueryOf(owner.token, source);
    for (const [token, savedId, g] of [
      [ownerInA.token, idInA, theirs.id],
      [ownerInA.token, idInA, absentId()],
      // Signed in to no organization: only global groups.
      [owner.token, id, groupOfA.id],
    ] as const) {
      const res = await put(savedId, token, [{ type: "group", id: g }]);
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({
        error: "invalid_share",
        error_description: OTHER_ORG_MESSAGE,
      });
    }
    for (const [token, savedId] of [
      [ownerInA.token, idInA],
      [owner.token, id],
    ] as const) {
      const listed = await savedQueriesCall("GET", `/${savedId}/shares`, token);
      expect(listed.body.data).toEqual([]);
    }
  });

  it("checks only groups being added: another organization's admin keeps an existing group share", async () => {
    const ownerInA = await orgUser(orgA);
    const groupOfA = await createGroup({ organizationId: orgA });
    const id = await savedQueryOf(ownerInA.token, source);
    const kept = { type: "group", id: groupOfA.id };
    expect((await put(id, ownerInA.token, [kept])).status).toBe(200);

    const adminInB = await orgHuman(orgB, [DATA_READ, SAVED_QUERIES_WRITE]);
    const recipient = await user();
    const resaved = await put(id, adminInB.token, [kept, recipient.principal]);
    expect(resaved.status).toBe(200);
    expect(resaved.body.data.map((s: { id: string }) => s.id).sort()).toEqual(
      [groupOfA.id, recipient.id].sort()
    );

    const another = await createGroup({ organizationId: orgA });
    const refused = await put(id, adminInB.token, [
      kept,
      recipient.principal,
      { type: "group", id: another.id },
    ]);
    expect(refused.status).toBe(400);
    expect(refused.body).toMatchObject({
      error: "invalid_share",
      error_description: OTHER_ORG_MESSAGE,
    });
  });

  it("replaces the list: a removed recipient no longer finds it", async () => {
    const owner = await user();
    const kept = await user();
    const dropped = await user();
    const id = await savedQueryOf(owner.token, source);
    await put(id, owner.token, [kept.principal, dropped.principal]);
    expect(
      (await savedQueriesCall("GET", `/${id}`, dropped.token)).status
    ).toBe(200);
    const res = await put(id, owner.token, [kept.principal]);
    expect(res.status).toBe(200);
    expect(res.body.data.map((s: { id: string }) => s.id)).toEqual([kept.id]);
    expect(
      (await savedQueriesCall("GET", `/${id}`, dropped.token)).status
    ).toBe(404);
    expect((await savedQueriesCall("GET", `/${id}`, kept.token)).status).toBe(
      200
    );
    const cleared = await put(id, owner.token, []);
    expect(cleared.body).toEqual({ data: [], warnings: [] });
  });

  it("refuses the owner as a recipient", async () => {
    const owner = await user();
    const id = await savedQueryOf(owner.token, source);
    const res = await put(id, owner.token, [owner.principal]);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("invalid_share");
  });

  it("refuses a repeated principal", async () => {
    const owner = await user();
    const other = await user();
    const id = await savedQueryOf(owner.token, source);
    const res = await put(id, owner.token, [other.principal, other.principal]);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("invalid_request");
  });

  it("is a 404 for a saved query that does not exist", async () => {
    const owner = await user();
    const res = await put(randomUUID(), owner.token, []);
    expect(res.status).toBe(404);
  });
});
