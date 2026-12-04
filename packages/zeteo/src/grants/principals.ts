import { assertNoTransaction, getTereo } from "../utils/tereo.js";
import { requests, RequestError } from "@tereo-io/sdk/handler";
import { withinRedisTimeout } from "../utils/redisTimeout.js";
import { ServiceUnavailableError } from "../utils/errors.js";
import type { Caller } from "../middleware/auth.js";
import { logger } from "../utils/logger.js";
import { redis } from "../utils/redis.js";

export interface GroupRef {
  id: string;
  organizationId: string | null;
}

export type PrincipalStatus = "active" | "orphaned" | "unknown";

// Group membership is Tereo's: Zeteo is not told when it changes, so it cannot
// announce a change (standards 5.16) and the short expiry is the bound.
export const GROUPS_TTL_SECONDS = 30;
export const groupsKey = (userId: string) => `zeteo:groups:${userId}`;

const unavailable = () =>
  new ServiceUnavailableError("Group membership is temporarily unavailable");

/** The HTTP status of a failed request to tereo, if it got an answer; the SDK throws only `RequestError`. */
const httpStatusOf = (err: unknown): number | undefined =>
  err instanceof RequestError ? err.httpStatus : undefined;

/** A user's groups from tereo; null (a 404: no such user, or a core without groups) is no groups. */
export const fetchGroupsFromTereo = async (
  userId: string
): Promise<GroupRef[]> => {
  assertNoTransaction("tereo listUserGroups()");
  const groups = await getTereo().auth.listUserGroups(userId);
  return (groups ?? []).map(({ id, organizationId }) => ({
    id,
    organizationId,
  }));
};

/**
 * The user's groups through `fetch`, cached 30 s in Redis (unfiltered). A
 * failed fetch is a 503, never an empty list. A cache that fails or does not
 * answer within its bound is passed over.
 */
export const resolveGroupsWith = async (
  fetch: (userId: string) => Promise<GroupRef[]>,
  userId: string
): Promise<GroupRef[]> => {
  const key = groupsKey(userId);
  try {
    const cached = await withinRedisTimeout(redis.get(key));
    if (cached !== null) return JSON.parse(cached) as GroupRef[];
  } catch (err) {
    logger.warn({ err }, "group cache unreadable; asking tereo");
  }
  let groups: GroupRef[];
  try {
    groups = await fetch(userId);
  } catch (err) {
    logger.error({ err, userId }, "listing a user's groups failed");
    throw unavailable();
  }
  try {
    await withinRedisTimeout(
      redis.set(key, JSON.stringify(groups), "EX", GROUPS_TTL_SECONDS)
    );
  } catch (err) {
    logger.warn({ err }, "group cache not written");
  }
  return groups;
};

/** A user's group with its name and organization, for an admin's view. */
export interface NamedGroup {
  id: string;
  name: string | null;
  organizationId: string | null;
  organizationName: string | null;
}

/**
 * Every unarchived group of the user, whatever their organization, with its
 * name and its organization's, asked of tereo afresh (never cached). A failed
 * request is a 503.
 */
export const namedGroupsOf = async (userId: string): Promise<NamedGroup[]> => {
  assertNoTransaction("tereo listUserGroups()");
  let groups: Awaited<
    ReturnType<ReturnType<typeof getTereo>["auth"]["listUserGroups"]>
  >;
  try {
    groups = await getTereo().auth.listUserGroups(userId);
  } catch (err) {
    logger.error({ err, userId }, "listing a user's groups failed");
    throw unavailable();
  }
  return (groups ?? []).map((g) => ({
    id: g.id,
    name: g.name,
    organizationId: g.organizationId,
    organizationName: g.organization?.name ?? null,
  }));
};

/** Ids of the groups whose grants count for the caller: global ones and those of the token's organization. */
export const groupIdsOf = async (caller: Caller): Promise<string[]> => {
  if (caller.isServiceAccount) return [];
  const groups = await resolveGroupsWith(fetchGroupsFromTereo, caller.userId);
  return groups
    .filter(
      (g) =>
        g.organizationId === null || g.organizationId === caller.organizationId
    )
    .map((g) => g.id);
};

/**
 * Whether a grant's principal still exists in tereo: `orphaned` when tereo
 * has no such user or group. An archived group still exists, so it is
 * `active`, though its grants reach no one: tereo lists a user's unarchived
 * groups only.
 */
export const principalStatus = async (
  type: "user" | "group",
  id: string
): Promise<PrincipalStatus> => {
  assertNoTransaction(`tereo ${type === "user" ? "getUser" : "getGroup"}()`);
  try {
    if (type === "user") {
      await requests.auth.getUser(id);
      return "active";
    }
    // Reading a group needs group_resolver; without it tereo answers 403,
    // which fails here like any other error rather than reading as missing.
    return (await getTereo().auth.getGroup(id)) === null
      ? "orphaned"
      : "active";
  } catch (err) {
    if (type === "user" && httpStatusOf(err) === 404) return "orphaned";
    logger.error({ err, principalId: id }, "reading a principal failed");
    throw unavailable();
  }
};
