// @module-tag int
// @module-tag platform
import { DATA_READ } from "../../../../../definitions/tereoDeclaration.js";
import { savedQueriesCall } from "../../../../support/savedQueries.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createOrganization } from "../../../../support/tereo.js";
import { orgHuman } from "../../../../support/orgCallers.js";
import { prisma } from "../../../../../utils/db/prisma.js";
import {
  removeNoAccessCases,
  seedCauseSources,
  setUpNoAccessCases,
} from "../../../../support/savedQueryCauses.js";

// An organization A user who cannot run an available saved query learns
// nothing of why: the six causes look the same.

const stripped = (body: Record<string, unknown>) => {
  const {
    id: _id,
    name: _name,
    createdAt: _c,
    updatedAt: _u,
    sharedAt: _s,
    lastRunAt: _l,
    youLastRanAt: _y,
    request_id: _r,
    ...rest
  } = body;
  return rest;
};

describe("available saved queries: six causes of no access look the same", () => {
  let sources: Awaited<ReturnType<typeof seedCauseSources>>;
  const users: string[] = [];
  let org: string;
  /** A recipient signed in to the organization. */
  const inOrg = async () => {
    const caller = await orgHuman(org, [DATA_READ]);
    return {
      id: caller.userId,
      token: caller.token,
      principal: { type: "user" as const, id: caller.userId },
    };
  };

  beforeAll(async () => {
    org = (await createOrganization()).id;
    sources = await seedCauseSources({}, "availleak");
    users.push(sources.owner.id);
  });
  afterAll(async () => {
    await removeNoAccessCases(sources, users);
  });

  it("answers list and get with the same body for each cause", async () => {
    const cases = await setUpNoAccessCases(sources, sources.owner, inOrg);
    // The cases are shared; make each available too and read as the recipient in the org.
    const seen: Array<{ cause: string; list: unknown; get: unknown }> = [];
    for (const { cause, recipient, id } of cases) {
      users.push(recipient.id);
      await prisma.savedQuery.update({
        where: { id },
        data: { availableForDashboards: true, availableOrganizationId: org },
      });
      const avail = id;
      const list = await savedQueriesCall(
        "GET",
        "?scope=available",
        recipient.token
      );
      const get = await savedQueriesCall("GET", `/${avail}`, recipient.token);
      expect(list.status, cause).toBe(200);
      expect(get.status, cause).toBe(200);
      const entry = list.body.data.find((s: { id: string }) => s.id === avail);
      expect(entry.accessible, cause).toBe(false);
      for (const body of [entry, get.body]) {
        expect(body, cause).not.toHaveProperty("query");
        expect(body, cause).not.toHaveProperty("source");
        expect(body, cause).not.toHaveProperty("usedBy");
      }
      seen.push({ cause, list: stripped(entry), get: stripped(get.body) });
    }
    expect(seen).toHaveLength(6);
    for (const s of seen) {
      expect(s.list, s.cause).toEqual(seen[0]!.list);
      expect(s.get, s.cause).toEqual(seen[0]!.get);
    }
    expect(seen[0]!.list).toEqual(seen[0]!.get);
    for (const on of [sources.source, sources.archived, sources.missing]) {
      expect(JSON.stringify(seen)).not.toContain(on.slug);
    }
  });
});
