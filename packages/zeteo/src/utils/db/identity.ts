import { prisma, type Prisma } from "./prisma.js";
import type { ListWindow } from "../cursor.js";
import type {
  IdentityKey,
  IdentityValue,
} from "../../../prisma/generated/client/index.js";

/** A stored value as read for a near-duplicate check. */
export interface CloseValue {
  user_id: string;
  value: string;
  folded: string;
  number: string | null;
}

/** Keys whose names are in `names`. */
export const listKeysByName = (names: string[]): Promise<IdentityKey[]> =>
  prisma.identityKey.findMany({ where: { name: { in: names } } });

export const listKeysById = (ids: string[]): Promise<IdentityKey[]> =>
  prisma.identityKey.findMany({ where: { id: { in: ids } } });

export const keyExists = async (id: string): Promise<boolean> =>
  (await prisma.identityKey.findUnique({
    where: { id },
    select: { id: true },
  })) !== null;

export const findKeyById = (
  id: string,
  tx?: Prisma.TransactionClient
): Promise<IdentityKey | null> =>
  (tx ?? prisma).identityKey.findUnique({ where: { id } });

export const findKeyByIdOrThrow = (
  id: string,
  tx?: Prisma.TransactionClient
): Promise<IdentityKey> =>
  (tx ?? prisma).identityKey.findUniqueOrThrow({ where: { id } });

export const keyNameTaken = async (
  name: string,
  tx?: Prisma.TransactionClient
): Promise<boolean> =>
  (await (tx ?? prisma).identityKey.findUnique({
    where: { name },
    select: { id: true },
  })) !== null;

export const createKey = (
  data: {
    name: string;
    label: string;
    description: string | null;
    createdBy: string;
    updatedBy: string;
  },
  tx?: Prisma.TransactionClient
): Promise<IdentityKey> => (tx ?? prisma).identityKey.create({ data });

export const updateKey = (
  id: string,
  data: { label?: string; description?: string | null; updatedBy: string },
  tx?: Prisma.TransactionClient
): Promise<IdentityKey> =>
  (tx ?? prisma).identityKey.update({ where: { id }, data });

export const deleteKey = async (
  id: string,
  tx?: Prisma.TransactionClient
): Promise<void> => {
  await (tx ?? prisma).identityKey.delete({ where: { id } });
};

/** Locks the key's row (`FOR UPDATE`) so changes to its values and its removal take turns; false when there is none. */
export const lockKey = async (
  id: string,
  tx: Prisma.TransactionClient
): Promise<boolean> => {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "grants"."identity_keys" WHERE "id" = ${id}::uuid FOR UPDATE`;
  return rows.length > 0;
};

/** The keys named, locked `FOR KEY SHARE` so a key's removal waits for this transaction. */
export const lockKeysByNameForShare = (
  names: string[],
  tx: Prisma.TransactionClient
): Promise<Array<{ id: string; name: string }>> =>
  tx.$queryRaw<Array<{ id: string; name: string }>>`
    SELECT "id", "name" FROM "grants"."identity_keys"
    WHERE "name" = ANY(${names}::text[])
    ORDER BY "id"
    FOR KEY SHARE`;

/** The ids of the grants that list the key, in id order. */
export const listGrantIdsUsingKey = async (
  keyId: string,
  tx: Prisma.TransactionClient
): Promise<string[]> => {
  const grants = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "grants"."grants"
    WHERE ${keyId}::uuid = ANY(COALESCE("identity_key_ids", '{}'::uuid[]))
    ORDER BY "id"`;
  return grants.map((g) => g.id);
};

/** The keys a list window reads (one past the page), and the count of those the filters match. */
export const listKeysPage = async (
  window: ListWindow,
  count = false
): Promise<{ rows: IdentityKey[]; total?: number }> => {
  const [rows, total] = await Promise.all([
    prisma.identityKey.findMany({
      where: window.where,
      orderBy: window.orderBy,
      take: window.take,
    }),
    count ? prisma.identityKey.count({ where: window.countWhere }) : undefined,
  ]);
  return { rows, total };
};

/** Each key's value and the user holding it, for the users and keys given, in id order. */
export const listValuesOfUsers = (
  userIds: string[],
  keyIds: string[]
): Promise<Array<{ keyId: string; value: string }>> =>
  prisma.identityValue.findMany({
    where: { userId: { in: userIds }, keyId: { in: keyIds } },
    orderBy: { id: "asc" },
    select: { keyId: true, value: true },
  });

/** How many values each of the keys holds. */
export const countValuesByKey = async (
  keyIds: string[]
): Promise<Map<string, number>> => {
  const counts = await prisma.identityValue.groupBy({
    by: ["keyId"],
    where: { keyId: { in: keyIds } },
    _count: { _all: true },
  });
  return new Map(counts.map((c) => [c.keyId, c._count._all]));
};

export const countValues = (keyId: string): Promise<number> =>
  prisma.identityValue.count({ where: { keyId } });

/** The ids of the users among `userIds` holding any value under the key. */
export const listHoldingUserIds = async (
  keyId: string,
  userIds: string[]
): Promise<string[]> => {
  const holding = await prisma.identityValue.findMany({
    where: { keyId, userId: { in: userIds } },
    select: { userId: true },
    distinct: ["userId"],
  });
  return holding.map((v) => v.userId);
};

export const listValuesPage = async (
  keyId: string,
  window: ListWindow,
  count = false
): Promise<{ rows: IdentityValue[]; total?: number }> => {
  const [rows, total] = await Promise.all([
    prisma.identityValue.findMany({
      where: { AND: [{ keyId }, window.where] },
      orderBy: window.orderBy,
      take: window.take,
    }),
    count
      ? prisma.identityValue.count({
          where: { AND: [{ keyId }, window.countWhere] },
        })
      : undefined,
  ]);
  return { rows, total };
};

export const listValuesByText = (
  keyId: string,
  values: string[],
  tx: Prisma.TransactionClient
): Promise<IdentityValue[]> =>
  tx.identityValue.findMany({ where: { keyId, value: { in: values } } });

export const createValues = (
  data: Array<{
    keyId: string;
    userId: string;
    value: string;
    createdBy: string;
  }>,
  tx: Prisma.TransactionClient
): Promise<IdentityValue[]> => tx.identityValue.createManyAndReturn({ data });

export const findValue = (
  keyId: string,
  valueId: string,
  tx: Prisma.TransactionClient
): Promise<IdentityValue | null> =>
  tx.identityValue.findFirst({ where: { id: valueId, keyId } });

export const deleteValue = async (
  id: string,
  tx: Prisma.TransactionClient
): Promise<void> => {
  await tx.identityValue.delete({ where: { id } });
};

/** Removes every value of the key; how many went. */
export const deleteValuesOfKey = async (
  keyId: string,
  tx: Prisma.TransactionClient
): Promise<number> => {
  const { count } = await tx.identityValue.deleteMany({ where: { keyId } });
  return count;
};

/**
 * The values under the key that equal one of `texts` once trimmed and
 * lowercased, or one of `numbers` as a number. The CASE keeps the cast off
 * values that are not numbers.
 */
export const listCloseValues = (
  keyId: string,
  texts: string[],
  numbers: string[],
  tx: Prisma.TransactionClient
): Promise<CloseValue[]> =>
  tx.$queryRaw<CloseValue[]>`
    SELECT "user_id", "value",
      lower(btrim("value", E' \t\r\n')) AS "folded",
      CASE WHEN btrim("value", E' \t\r\n') ~ '^-?[0-9]+(\.[0-9]+)?$'
        THEN btrim("value", E' \t\r\n')::numeric::text END AS "number"
    FROM "grants"."identity_values"
    WHERE "key_id" = ${keyId}::uuid
      AND (
        lower(btrim("value", E' \t\r\n')) = ANY(${texts}::text[])
        OR (CASE WHEN btrim("value", E' \t\r\n') ~ '^-?[0-9]+(\.[0-9]+)?$'
          THEN btrim("value", E' \t\r\n')::numeric END) = ANY(${numbers}::numeric[])
      )`;
