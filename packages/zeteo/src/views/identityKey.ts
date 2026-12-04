import type {
  IdentityKey,
  IdentityValue,
} from "../../prisma/generated/client/index.js";

export const identityKeyView = (row: IdentityKey, valueCount: number) => ({
  id: row.id,
  name: row.name,
  label: row.label,
  description: row.description,
  valueCount,
  createdBy: row.createdBy,
  createdAt: row.createdAt.toISOString(),
  updatedBy: row.updatedBy,
  updatedAt: row.updatedAt.toISOString(),
});

/** What a holder of `zeteo.uploads.write` alone sees: enough to name a key, no ids or counts. */
export const identityKeyNameView = (row: IdentityKey) => ({
  name: row.name,
  label: row.label,
  description: row.description,
});

export const identityValueView = (row: IdentityValue) => ({
  id: row.id,
  keyId: row.keyId,
  userId: row.userId,
  value: row.value,
  createdBy: row.createdBy,
  createdAt: row.createdAt.toISOString(),
});
