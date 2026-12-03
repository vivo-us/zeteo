// @module-tag int
// @module-tag platform
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { initializeTereo, stopTereo } from "../../utils/tereo.js";
import { ServiceUnavailableError } from "../../utils/errors.js";
import type { Caller } from "../../middleware/auth.js";
import { redis } from "../../utils/redis.js";
import { randomUUID } from "crypto";
import {
  groupIdsOf,
  principalStatus,
  resolveGroupsWith,
} from "../../grants/principals.js";
import {
  absentId,
  addOrganizationMember,
  createGroup,
  createOrganization,
  createUser,
} from "../support/tereo.js";

const caller = (userId: string, over: Partial<Caller> = {}): Caller => ({
  userId,
  organizationId: null,
  permissions: [],
  isServiceAccount: false,
  ...over,
});

beforeAll(() => initializeTereo());
afterAll(() => stopTereo());

describe("groupIdsOf", () => {
  it("reads the user's groups from Tereo, none for a user in none", async () => {
    const user = await createUser({ password: false });
    expect(await groupIdsOf(caller(user.id))).toEqual([]);
    const other = await createUser({ password: false });
    const g = await createGroup({ members: [other.id] });
    expect(await groupIdsOf(caller(other.id))).toEqual([g.id]);
  });

  it("counts global groups and the token's organization's, not another's", async () => {
    const orgA = await createOrganization();
    const orgB = await createOrganization();
    const user = await createUser({ password: false });
    await addOrganizationMember(orgA.id, user.id);
    await addOrganizationMember(orgB.id, user.id);
    const global = await createGroup({ members: [user.id] });
    const mine = await createGroup({
      organizationId: orgA.id,
      members: [user.id],
    });
    await createGroup({ organizationId: orgB.id, members: [user.id] });
    expect(
      (await groupIdsOf(caller(user.id, { organizationId: orgA.id }))).sort()
    ).toEqual([global.id, mine.id].sort());
  });

  it("counts only global groups for a token without an organization", async () => {
    const org = await createOrganization();
    const user = await createUser({ password: false });
    await addOrganizationMember(org.id, user.id);
    const global = await createGroup({ members: [user.id] });
    await createGroup({ organizationId: org.id, members: [user.id] });
    expect(await groupIdsOf(caller(user.id))).toEqual([global.id]);
  });

  it("gives a service account no groups", async () => {
    const user = await createUser({ password: false });
    await createGroup({ members: [user.id] });
    expect(
      await groupIdsOf(caller(user.id, { isServiceAccount: true }))
    ).toEqual([]);
  });
});

describe("resolveGroupsWith", () => {
  const key = (userId: string) => `zeteo:groups:${userId}`;

  it("caches the unfiltered list for 30 s, and asks again after it expires", async () => {
    const userId = randomUUID();
    const groups = [
      { id: "g1", organizationId: null },
      { id: "g2", organizationId: "org-b" },
    ];
    const fetch = vi.fn().mockResolvedValue(groups);
    expect(await resolveGroupsWith(fetch, userId)).toEqual(groups);
    expect(await resolveGroupsWith(fetch, userId)).toEqual(groups);
    expect(fetch).toHaveBeenCalledTimes(1);
    const ttl = await redis.ttl(key(userId));
    expect(ttl).toBeGreaterThan(25);
    expect(ttl).toBeLessThanOrEqual(30);

    await redis.pexpire(key(userId), 1);
    await new Promise((r) => setTimeout(r, 20));
    await resolveGroupsWith(fetch, userId);
    expect(fetch).toHaveBeenCalledTimes(2);
    await redis.del(key(userId));
  });

  it("answers 503 when the fetch fails, never an empty list, and caches nothing", async () => {
    const userId = randomUUID();
    const fetch = vi.fn().mockRejectedValue(new Error("tereo is down"));
    await expect(resolveGroupsWith(fetch, userId)).rejects.toBeInstanceOf(
      ServiceUnavailableError
    );
    expect(await redis.exists(key(userId))).toBe(0);
  });
});

describe("principalStatus", () => {
  it("is orphaned only for a user or group Tereo has no record of", async () => {
    const user = await createUser({ password: false });
    const group = await createGroup();
    expect(await principalStatus("user", user.id)).toBe("active");
    expect(await principalStatus("group", group.id)).toBe("active");
    expect(await principalStatus("user", absentId())).toBe("orphaned");
    expect(await principalStatus("group", absentId())).toBe("orphaned");
  });
});
