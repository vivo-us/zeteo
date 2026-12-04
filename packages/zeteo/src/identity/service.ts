import { AUDIT_EVENTS } from "../definitions/tereoDeclaration.js";
import { db, type Prisma } from "../utils/db/index.js";
import type { ListWindow } from "../utils/cursor.js";
import { audit } from "../utils/transaction.js";
import type {
  IdentityKey,
  IdentityValue,
} from "../../prisma/generated/client/index.js";
import {
  ConflictError,
  IdentityKeyInUseError,
  IdentityValueTakenError,
  NotFoundError,
} from "../utils/errors.js";

const KEY_TYPE = "identity_key";
const keyNotFound = () => new NotFoundError("Identity key not found");
const valueNotFound = () => new NotFoundError("Identity value not found");

export interface NewIdentityValue {
  userId: string;
  value: string;
}

/** Keys by name, in the order the database returns them; unknown names are absent. */
export const keysByName = async (
  names: string[]
): Promise<Map<string, IdentityKey>> => {
  const rows = await db.identity.listKeysByName(names);
  return new Map(rows.map((row) => [row.name, row]));
};

export const keysById = async (
  ids: string[]
): Promise<Map<string, IdentityKey>> => {
  const rows = await db.identity.listKeysById(ids);
  return new Map(rows.map((row) => [row.id, row]));
};

const groupByKey = (
  rows: Array<{ keyId: string; value: string }>
): Map<string, string[]> => {
  const out = new Map<string, string[]>();
  for (const row of rows) {
    const list = out.get(row.keyId);
    if (list) list.push(row.value);
    else out.set(row.keyId, [row.value]);
  }
  return out;
};

/** What a user holds for each of the keys: key id to values (a key with none maps to nothing). */
export const valuesOfUser = async (
  userId: string,
  keyIds: string[]
): Promise<Map<string, string[]>> => {
  if (keyIds.length === 0) return new Map();
  return groupByKey(await db.identity.listValuesOfUsers([userId], keyIds));
};

/**
 * What the users hold together for each of the keys, in one query: key id to
 * the values of all of them (a key none holds maps to nothing). A value is
 * held by one user per key, so no value repeats.
 */
export const valuesOfUsers = async (
  userIds: string[],
  keyIds: string[]
): Promise<Map<string, string[]>> => {
  if (keyIds.length === 0 || userIds.length === 0) return new Map();
  return groupByKey(await db.identity.listValuesOfUsers(userIds, keyIds));
};

/** The keys a list window reads (one past the page), and the count of those the filters match. */
export const listKeys = (
  window: ListWindow,
  count = false
): Promise<{ rows: IdentityKey[]; total?: number }> =>
  db.identity.listKeysPage(window, count);

/** How many values each of the keys holds. */
export const valueCounts = async (
  keyIds: string[]
): Promise<Map<string, number>> => {
  if (keyIds.length === 0) return new Map();
  return db.identity.countValuesByKey(keyIds);
};

export const createKey = async (
  tx: Prisma.TransactionClient,
  input: { name: string; label: string; description?: string },
  actorId: string
): Promise<IdentityKey> => {
  if (await db.identity.keyNameTaken(input.name, tx)) {
    throw new ConflictError("An identity key with this name exists");
  }
  const created = await db.identity.createKey(
    {
      name: input.name,
      label: input.label,
      description: input.description ?? null,
      createdBy: actorId,
      updatedBy: actorId,
    },
    tx
  );
  audit(tx, {
    action: AUDIT_EVENTS.identityKeyCreated,
    resourceType: KEY_TYPE,
    resourceId: created.id,
    actorId,
    metadata: { name: created.name, label: created.label },
  });
  return created;
};

export const updateKey = async (
  tx: Prisma.TransactionClient,
  id: string,
  input: { label?: string; description?: string | null },
  actorId: string
): Promise<IdentityKey> => {
  const before = await db.identity.findKeyById(id, tx);
  if (!before) throw keyNotFound();
  const updated = await db.identity.updateKey(
    id,
    {
      updatedBy: actorId,
      ...(input.label !== undefined ? { label: input.label } : {}),
      ...(input.description !== undefined
        ? { description: input.description }
        : {}),
    },
    tx
  );
  audit(tx, {
    action: AUDIT_EVENTS.identityKeyUpdated,
    resourceType: KEY_TYPE,
    resourceId: id,
    actorId,
    metadata: {
      name: updated.name,
      label: updated.label,
      previousLabel: before.label,
    },
  });
  return updated;
};

/** Locks the key's row so changes to its values and its removal take turns. */
const lockKey = async (tx: Prisma.TransactionClient, id: string) => {
  if (!(await db.identity.lockKey(id, tx))) throw keyNotFound();
};

/** Removes the key and its values; refused while a grant lists it. */
export const removeKey = async (
  tx: Prisma.TransactionClient,
  id: string,
  actorId: string
): Promise<void> => {
  await lockKey(tx, id);
  const key = await db.identity.findKeyByIdOrThrow(id, tx);
  const grantIds = await db.identity.listGrantIdsUsingKey(id, tx);
  if (grantIds.length > 0) throw new IdentityKeyInUseError(grantIds);
  const count = await db.identity.deleteValuesOfKey(id, tx);
  await db.identity.deleteKey(id, tx);
  audit(tx, {
    action: AUDIT_EVENTS.identityKeyRemoved,
    resourceType: KEY_TYPE,
    resourceId: id,
    actorId,
    metadata: { name: key.name, label: key.label, valuesRemoved: count },
  });
};

export const listValues = async (
  keyId: string,
  window: ListWindow,
  count = false
): Promise<{ rows: IdentityValue[]; total?: number }> => {
  if (!(await db.identity.keyExists(keyId))) throw keyNotFound();
  return db.identity.listValuesPage(keyId, window, count);
};

/** A new value close to another user's under the key (see `nearDuplicates`). */
export interface NearDuplicate {
  value: string;
  userId: string;
}

const NUMBER_TEXT = /^-?\d+(\.\d+)?$/;

/**
 * For each of `created`, the other users holding a value under the key that
 * a source may well compare as equal: the same text after trimming and
 * ignoring case, or the same number (`8` and `08.0`). Not refused, as Zeteo
 * cannot know how the source compares; told, so an admin can look.
 */
const nearDuplicates = async (
  tx: Prisma.TransactionClient,
  keyId: string,
  created: IdentityValue[]
): Promise<NearDuplicate[]> => {
  if (created.length === 0) return [];
  const folded = (v: string) => v.trim().toLowerCase();
  const numberOf = (v: string) =>
    NUMBER_TEXT.test(v.trim()) ? v.trim() : undefined;
  const texts = [...new Set(created.map((row) => folded(row.value)))];
  const numbers = [
    ...new Set(created.flatMap((row) => numberOf(row.value) ?? [])),
  ];
  const close = await db.identity.listCloseValues(keyId, texts, numbers, tx);
  const found: NearDuplicate[] = [];
  const seen = new Set<string>();
  for (const row of created) {
    const number = numberOf(row.value);
    for (const other of close) {
      if (other.user_id === row.userId) continue;
      const sameText = other.folded === folded(row.value);
      const sameNumber =
        number !== undefined &&
        other.number !== null &&
        canonicalNumber(other.number) === canonicalNumber(number);
      if (!sameText && !sameNumber) continue;
      const id = `${row.value}\u0000${other.user_id}`;
      if (seen.has(id)) continue;
      seen.add(id);
      found.push({ value: row.value, userId: other.user_id });
    }
  }
  return found;
};

/** A decimal's digits without leading zeros, trailing fraction zeros or a negative zero's sign. */
const canonicalNumber = (text: string): string => {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text.trim());
  if (!m) return text;
  const whole = m[2]!.replace(/^0+/, "") || "0";
  const fraction = (m[3] ?? "").replace(/0+$/, "");
  const sign = whole === "0" && fraction === "" ? "" : m[1]!;
  return `${sign}${whole}${fraction ? `.${fraction}` : ""}`;
};

/**
 * Adds the values, all or nothing. A value a user already holds is kept as
 * it is; one held by another user (or given to two users in the call) fails
 * the call as `identity_value_taken`.
 */
export const addValues = async (
  tx: Prisma.TransactionClient,
  keyId: string,
  values: NewIdentityValue[],
  actorId: string
): Promise<{ rows: IdentityValue[]; nearDuplicates: NearDuplicate[] }> => {
  await lockKey(tx, keyId);
  const wanted = new Map<string, string>();
  for (const { userId, value } of values) {
    const holder = wanted.get(value);
    if (holder !== undefined && holder !== userId) {
      throw new IdentityValueTakenError(value);
    }
    wanted.set(value, userId);
  }
  const existing = await db.identity.listValuesByText(
    keyId,
    [...wanted.keys()],
    tx
  );
  const held = new Map(existing.map((row) => [row.value, row]));
  for (const [value, userId] of wanted) {
    const row = held.get(value);
    if (row && row.userId !== userId) throw new IdentityValueTakenError(value);
  }
  const fresh = [...wanted].filter(([value]) => !held.has(value));
  const created =
    fresh.length === 0
      ? []
      : await db.identity.createValues(
          fresh.map(([value, userId]) => ({
            keyId,
            userId,
            value,
            createdBy: actorId,
          })),
          tx
        );
  if (created.length > 0) {
    const key = await db.identity.findKeyByIdOrThrow(keyId, tx);
    audit(tx, {
      action: AUDIT_EVENTS.identityValuesAdded,
      resourceType: KEY_TYPE,
      resourceId: keyId,
      actorId,
      // Counts and users only: the values themselves stay out of the log.
      metadata: {
        name: key.name,
        userIds: [...new Set(created.map((row) => row.userId))],
        count: created.length,
      },
    });
  }
  return {
    rows: [...held.values()]
      .filter((row) => wanted.get(row.value) === row.userId)
      .concat(created),
    nearDuplicates: await nearDuplicates(tx, keyId, created),
  };
};

export const removeValue = async (
  tx: Prisma.TransactionClient,
  keyId: string,
  valueId: string,
  actorId: string
): Promise<void> => {
  await lockKey(tx, keyId);
  const row = await db.identity.findValue(keyId, valueId, tx);
  if (!row) throw valueNotFound();
  await db.identity.deleteValue(valueId, tx);
  audit(tx, {
    action: AUDIT_EVENTS.identityValueRemoved,
    resourceType: KEY_TYPE,
    resourceId: keyId,
    actorId,
    metadata: { valueId, userId: row.userId },
  });
};
