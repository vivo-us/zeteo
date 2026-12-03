import { connectionView, type ConnectionView } from "../views/connection.js";
import { AUDIT_EVENTS } from "../definitions/tereoDeclaration.js";
import { sealSettings } from "../utils/crypto/envelope.js";
import { checkServiceAccountKey } from "./handler.js";
import type { Prisma } from "../utils/db/prisma.js";
import type { Caller } from "../middleware/auth.js";
import { audit } from "../utils/transaction.js";
import { db } from "../utils/db/index.js";
import {
  PROVIDER,
  SEAL_ID,
  type ServiceAccountKey,
  type StoredConnection,
} from "./connectionStore.js";

export {
  ServiceAccountKeySchema,
  readGoogleConnection,
  type ServiceAccountKey,
} from "./connectionStore.js";

/** A key Google accepted, sealed for storage: what `saveGoogleConnection` writes. */
export interface PreparedConnection {
  stored: Prisma.InputJsonObject;
  serviceAccountEmail: string;
}

/**
 * Checks the key: Google signs it in first (outside any transaction, as
 * nothing here calls out inside one); a key it refuses is 422
 * `google_key_rejected` and nothing is stored. Returns the key sealed.
 */
export const prepareGoogleConnection = async (
  key: ServiceAccountKey
): Promise<PreparedConnection> => {
  await checkServiceAccountKey({
    client_email: key.client_email,
    private_key: key.private_key,
  });
  const stored = {
    sealed: sealSettings(
      { serviceAccountEmail: key.client_email, privateKey: key.private_key },
      SEAL_ID
    ) as unknown as Prisma.InputJsonObject,
    serviceAccountEmail: key.client_email,
  } satisfies Record<keyof StoredConnection, unknown>;
  return { stored, serviceAccountEmail: key.client_email };
};

/** Replaces the connection with the prepared key, in the caller's transaction. */
export const saveGoogleConnection = async (
  tx: Prisma.TransactionClient,
  caller: Pick<Caller, "userId">,
  { stored, serviceAccountEmail }: PreparedConnection
): Promise<ConnectionView> => {
  const row = await db.connections.upsert(PROVIDER, stored, caller.userId, tx);
  audit(tx, {
    action: AUDIT_EVENTS.connectionUpdated,
    resourceType: "connection",
    resourceId: PROVIDER,
    actorId: caller.userId,
    metadata: { provider: PROVIDER, serviceAccountEmail },
  });
  return connectionView({
    serviceAccountEmail,
    updatedAt: row.updatedAt,
    updatedBy: row.updatedBy,
  });
};
