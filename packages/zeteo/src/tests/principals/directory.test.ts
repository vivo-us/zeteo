// @module-tag int
// @module-tag platform
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initializeTereo, stopTereo } from "../../utils/tereo.js";
import { serviceCaller } from "../support/callers.js";
import {
  groupMemberIds,
  groupOrganizationOf,
  isServiceAccountUser,
  lookupPrincipals,
  searchPrincipals,
} from "../../principals/directory.js";
import {
  absentId,
  addMembers,
  createGroup,
  createOrganization,
  createUser,
  deactivateUser,
  unique,
  type TestGroup,
  type TestUser,
} from "../support/tereo.js";

// The directory functions against the test Tereo: users and groups are made
// there, and an id Tereo has no record of stands for one that is gone.

const tag = `Zq${unique()}`;
let ada: TestUser;
let adam: TestUser;
let grace: TestUser;
let analysts: TestGroup;

beforeAll(async () => {
  await initializeTereo();
  ada = await createUser({
    name: `Ada ${tag} Lovelace`,
    email: `ada-${tag}@example.com`.toLowerCase(),
    password: false,
  });
  adam = await createUser({
    name: `Adam ${tag}`,
    email: `adam-${tag}@example.com`.toLowerCase(),
    password: false,
  });
  grace = await createUser({
    name: `Grace ${tag}`,
    email: `grace-${tag}@example.com`.toLowerCase(),
    password: false,
  });
  analysts = await createGroup({ name: `Analysts ${tag}` });
});

afterAll(() => stopTereo());

describe("searchPrincipals", () => {
  it("matches name and email case-insensitively and honours limit", async () => {
    expect(
      (await searchPrincipals("user", `LOVELACE`, 10)).map((p) => p.id)
    ).toContain(ada.id);
    expect(
      (await searchPrincipals("user", `GRACE-${tag}@EXAMPLE`, 10)).map(
        (p) => p.id
      )
    ).toEqual([grace.id]);
    const both = await searchPrincipals("user", `ada`, 100);
    expect(both.map((p) => p.id)).toEqual(
      expect.arrayContaining([ada.id, adam.id])
    );
    expect(await searchPrincipals("user", `ada`, 1)).toHaveLength(1);
    expect(await searchPrincipals("user", `analysts ${tag}`, 10)).toEqual([]);
    expect(await searchPrincipals("group", `ANALYSTS ${tag}`, 10)).toEqual([
      { type: "group", id: analysts.id, name: analysts.name, status: "active" },
    ]);
  });

  it("leaves service accounts out of a user search", async () => {
    const service = await serviceCaller([]);
    const found = await searchPrincipals("user", `t-`, 200);
    expect(found.map((p) => p.id)).not.toContain(service.userId);
  });
});

describe("lookupPrincipals", () => {
  it("returns the user and group entries, and an id Tereo lacks is orphaned", async () => {
    const missing = absentId();
    expect(
      await lookupPrincipals([
        { type: "user", id: adam.id },
        { type: "user", id: missing },
        { type: "group", id: analysts.id },
        { type: "group", id: missing },
      ])
    ).toEqual([
      {
        type: "user",
        id: adam.id,
        name: adam.name,
        email: adam.email,
        status: "active",
      },
      {
        type: "user",
        id: missing,
        name: null,
        email: null,
        status: "orphaned",
      },
      { type: "group", id: analysts.id, name: analysts.name, status: "active" },
      { type: "group", id: missing, name: null, status: "orphaned" },
    ]);
  });

  it("reports a deactivated user as inactive", async () => {
    const gone = await createUser({ password: false });
    await deactivateUser(gone.id);
    const [p] = await lookupPrincipals([{ type: "user", id: gone.id }]);
    expect(p!.status).toBe("inactive");
    expect(p!.name).toBe(gone.name);
  });
});

describe("groupOrganizationOf", () => {
  it("is the group's organization, null for a global group, undefined for none", async () => {
    const org = await createOrganization();
    const scoped = await createGroup({ organizationId: org.id });
    expect(await groupOrganizationOf(scoped.id)).toBe(org.id);
    expect(await groupOrganizationOf(analysts.id)).toBeNull();
    expect(await groupOrganizationOf(absentId())).toBeUndefined();
    // A user's id is no group.
    expect(await groupOrganizationOf(ada.id)).toBeUndefined();
  });
});

describe("isServiceAccountUser", () => {
  it("is true only for a service account", async () => {
    const service = await serviceCaller([]);
    expect(await isServiceAccountUser(service.userId)).toBe(true);
    expect(await isServiceAccountUser(ada.id)).toBe(false);
    expect(await isServiceAccountUser(absentId())).toBe(false);
  });
});

describe("groupMemberIds", () => {
  it("lists a group's members, and none for a group that does not exist", async () => {
    const team = await createGroup({ members: [ada.id] });
    await addMembers(team.id, [grace.id]);
    expect((await groupMemberIds(team.id)).sort()).toEqual(
      [ada.id, grace.id].sort()
    );
    expect(await groupMemberIds(absentId())).toEqual([]);
  });
});
