// @module-tag int
// @module-tag platform
import { UPLOADS_WRITE } from "../../../../../../definitions/tereoDeclaration.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { removeSources } from "../../../../../support/sources.js";
import { startV1Routes } from "../../../../../support/v1App.js";
import { sharedToken } from "../../../../../support/callers.js";
import { prisma } from "../../../../../../utils/db/prisma.js";
import { fetchJson } from "../../../../../support/http.js";
import { randomUUID } from "crypto";
import {
  columnsOf,
  grantsReadToken,
  grantsWriteToken,
  registerSource,
  tableOf,
} from "../../../../../support/grants.js";
import {
  addMembers,
  createGroup,
  createUser,
} from "../../../../../support/tereo.js";

let grantsReadTok: string;
let grantsWriteTok: string;
beforeAll(async () => {
  grantsReadTok = await grantsReadToken();
  grantsWriteTok = await grantsWriteToken();
});

describe("GET /v1/identity-keys/:keyId/missing", () => {
  let app: Awaited<ReturnType<typeof startV1Routes>>;
  let sourceId: string;
  let orders: Awaited<ReturnType<typeof tableOf>>;
  const keyName = `mis_${randomUUID().slice(0, 8)}`;
  let keyId: string;
  let groupId: string;
  const extraSources: string[] = [];

  const missing = (id: string, token = grantsReadTok, search = "") =>
    fetchJson(
      "GET",
      `${app.url}/v1/identity-keys/${id}/missing${search}`,
      token
    );

  const ruleGrant = async (
    principalType: "user" | "group",
    principalId: string
  ): Promise<string> => {
    const res = await fetchJson(
      "POST",
      `${app.url}/v1/grants`,
      grantsWriteTok,
      {
        principalType: principalType,
        principalId: principalId,
        tableId: orders.id,
        allColumns: true,
        rowAccess: "rule",
        rowRule: { notes: { in: { identity: keyName } } },
      }
    );
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  beforeAll(async () => {
    app = await startV1Routes();
    groupId = (await createGroup()).id;
    sourceId = await registerSource(app.url);
    orders = await tableOf(sourceId, "orders");
    const actorKey = randomUUID();
    keyId = (
      await prisma.identityKey.create({
        data: {
          name: keyName,
          label: "Rep",
          createdBy: actorKey,
          updatedBy: actorKey,
        },
      })
    ).id;
  });
  afterAll(async () => {
    await removeSources([sourceId, ...extraSources]);
    await prisma.identityValue.deleteMany({ where: { keyId } });
    await prisma.identityKey.deleteMany({ where: { id: keyId } });
    await app.close();
  });

  it("is empty when no grant uses the key", async () => {
    const res = await missing(keyId);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      data: [],
      hasMore: false,
      limit: 50,
      nextCursor: null,
      prevCursor: null,
    });
  });

  it("lists the users a rule names who hold no value, directly or through a group", async () => {
    const without = (await createUser({ password: false })).id;
    const withValue = (await createUser({ password: false })).id;
    const member = (await createUser({ password: false })).id;
    const withoutGrant = await ruleGrant("user", without);
    const withValueGrant = await ruleGrant("user", withValue);
    const groupGrant = await ruleGrant("group", groupId);
    await addMembers(groupId, [member, withValue, without]);
    await prisma.identityValue.create({
      data: { keyId, userId: withValue, value: "R-9", createdBy: withValue },
    });
    // A user with a value under the key but no grant using it is not listed either.
    await prisma.identityValue.create({
      data: {
        keyId,
        userId: randomUUID(),
        value: "R-10",
        createdBy: withValue,
      },
    });

    const res = await missing(keyId);
    expect(res.status).toBe(200);
    const expected = [
      { userId: without, viaGrantIds: [withoutGrant, groupGrant].sort() },
      { userId: member, viaGrantIds: [groupGrant] },
    ].sort((a, b) => a.userId.localeCompare(b.userId));
    expect(res.body.data).toEqual(expected);
    expect(
      (res.body.data as { userId: string }[]).map((u) => u.userId)
    ).not.toContain(withValue);
    expect(withValueGrant).toBeTypeOf("string");

    // A page at a time, and filtered by user.
    const first = await missing(
      keyId,
      grantsReadTok,
      "?limit=1&includeTotal=true"
    );
    expect(first.body).toMatchObject({
      data: [expected[0]],
      hasMore: true,
      total: 2,
    });
    const second = await missing(
      keyId,
      grantsReadTok,
      `?limit=1&cursor=${first.body.nextCursor}`
    );
    expect(second.body).toMatchObject({ data: [expected[1]], hasMore: false });
    const one = await missing(
      keyId,
      grantsReadTok,
      `?filter[userId]=${member}`
    );
    expect(one.body.data).toEqual([
      { userId: member, viaGrantIds: [groupGrant] },
    ]);
  });

  it("leaves out grants on an archived source and grants of no column", async () => {
    const archivedSourceId = await registerSource(app.url);
    extraSources.push(archivedSourceId);
    const archivedOrders = await tableOf(archivedSourceId, "orders");
    const onArchived = randomUUID();
    const noColumns = randomUUID();
    const res = await fetchJson(
      "POST",
      `${app.url}/v1/grants`,
      grantsWriteTok,
      {
        principalType: "user",
        principalId: onArchived,
        tableId: archivedOrders.id,
        allColumns: true,
        rowAccess: "rule",
        rowRule: { notes: { in: { identity: keyName } } },
      }
    );
    expect(res.status).toBe(201);
    await prisma.source.update({
      where: { id: archivedSourceId },
      data: { archivedAt: new Date() },
    });
    // A grant left with no column (its columns gone) reaches no one.
    await prisma.grant.create({
      data: {
        principalType: "user",
        principalId: noColumns,
        tableId: orders.id,
        allColumns: false,
        rowAccess: "rule",
        rowRule: {
          [(await columnsOf(orders.id)).find((c) => c.name === "notes")!.id]: {
            in: { identity: keyId },
          },
        },
        identityKeyIds: [keyId],
        createdBy: noColumns,
        updatedBy: noColumns,
      },
    });

    const listed = (
      (await missing(keyId)).body.data as { userId: string }[]
    ).map((u) => u.userId);
    expect(listed).not.toContain(onArchived);
    expect(listed).not.toContain(noColumns);
  });

  it("is 404 for a key that does not exist", async () => {
    expect((await missing(randomUUID())).status).toBe(404);
  });

  it("is 403 without zeteo.grants.read", async () => {
    const res = await missing(keyId, await sharedToken([UPLOADS_WRITE]));
    expect(res.status).toBe(403);
  });
});
