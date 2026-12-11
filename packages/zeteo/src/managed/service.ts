import { UploadSourceBusyError, isDatabaseBusy } from "../utils/errors.js";
import { withMergedViews, type Touched } from "../uploads/mergedViews.js";
import { ensureSourceSchema, schemaFor } from "../uploads/storage.js";
import { LOAD_LOCKING, withLoadLock } from "../uploads/loading.js";
import { assertManagedOn, writerRoleName } from "./writerRole.js";
import { AUDIT_EVENTS } from "../definitions/tereoDeclaration.js";
import { audit, withTransaction } from "../utils/transaction.js";
import { mapUniqueViolation } from "../utils/prismaErrors.js";
import type { CatalogTable } from "../uploads/mergedViews.js";
import { readerRoleName } from "../uploads/readerRole.js";
import { createTableSql, grantRolesSql } from "./ddl.js";
import type { GrantActor } from "../grants/service.js";
import { NATIVE_TYPE } from "../uploads/loading.js";
import type { Prisma } from "../utils/db/prisma.js";
import type { Caller } from "../middleware/auth.js";
import { db } from "../utils/db/index.js";
import {
  findChangeable,
  giveOwnerGrant,
  lockChangeable,
  tableNameTaken,
} from "../uploads/service.js";
import type {
  KeyStrategy,
  ManagedColumnMeta,
  ManagedTableDef,
} from "./types.js";

/**
 * Managed tables: tables of an upload source whose rows are written through
 * the API. Their definitions change in place under the source's load lock
 * (`inSchemaChange`), in one transaction with a short `lock_timeout`.
 */

/** A schema change waits this long for the locks it needs before the source is `upload_source_busy`. */
const SCHEMA_LOCK_TIMEOUT_MS = 5_000;

/**
 * Runs `fn`, a change of managed tables' definitions, holding the source's
 * load lock, in one audited transaction with a 5 s `lock_timeout`, inside
 * `withMergedViews` (the merged views over the tables `touched`, ids or
 * `"all"`, are dropped before and created again after). A lock wait or the
 * transaction running out of time answers `UploadSourceBusyError`.
 *
 * Like `inSwap`, this opens the transaction itself: it must sit inside the
 * Redis lock and map the lock timeout to `upload_source_busy`.
 */
export const inSchemaChange = <T>(
  sourceId: string,
  touched: Touched,
  fn: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> =>
  withLoadLock(sourceId, async () => {
    try {
      return await withTransaction(
        async (tx) => {
          await db.uploadStorage.setLockTimeout(SCHEMA_LOCK_TIMEOUT_MS, tx);
          return withMergedViews(tx, sourceId, touched, () => fn(tx));
        },
        { timeoutMs: LOAD_LOCKING.swapTimeoutMs }
      );
    } catch (err) {
      if (isDatabaseBusy(err)) throw new UploadSourceBusyError();
      throw err;
    }
  });

const SYSTEM_DEFS: {
  name: string;
  type: "number" | "timestamp";
  native: string;
}[] = [
  { name: "id", type: "number", native: "bigint" },
  { name: "version", type: "number", native: "integer" },
  { name: "created_at", type: "timestamp", native: NATIVE_TYPE.timestamp },
  { name: "updated_at", type: "timestamp", native: NATIVE_TYPE.timestamp },
];

/** The key strategy of a definition: as given, else by the key column's kind. */
const strategyOf = (def: ManagedTableDef): KeyStrategy => {
  if (def.primaryKey === undefined) return "identity";
  if (def.keyStrategy) return def.keyStrategy;
  const key = def.columns.find((c) => c.name === def.primaryKey);
  return key?.type === "uuid" ? "uuid" : "supplied";
};

const systemMeta = (
  type: "number" | "timestamp",
  unique: boolean
): ManagedColumnMeta => ({
  type,
  unique,
  default: null,
  enumValues: null,
  system: true,
});

/**
 * Creates a managed table in the upload source `sourceId`: the table, with its
 * system columns, in the source's schema (the reader may SELECT it, the writer
 * SELECT, INSERT, UPDATE and DELETE), its catalogue rows, and the owner's
 * write grant. The actor is the source's owner or an admin.
 */
export const createManagedTable = async (
  actor: GrantActor & { caller: Caller },
  sourceId: string,
  def: ManagedTableDef
): Promise<CatalogTable> => {
  assertManagedOn();
  const { caller } = actor;
  await findChangeable(caller, sourceId);
  if (await db.uploadSources.findTableNamed(sourceId, def.name)) {
    throw tableNameTaken();
  }
  const strategy = strategyOf(def);
  const keyColumn = def.primaryKey;

  return inSchemaChange(sourceId, [], async (tx) => {
    const row = await lockChangeable(tx, caller, sourceId);
    if (
      await db.uploadSources.findTableNamed(sourceId, def.name, undefined, tx)
    ) {
      throw tableNameTaken();
    }
    const schema = schemaFor(sourceId);
    await ensureSourceSchema(sourceId, tx);
    await db.uploadStorage.runStatements(
      [
        ...createTableSql(schema, {
          ...def,
          keyStrategy: keyColumn ? strategy : undefined,
        }),
        ...grantRolesSql(
          schema,
          def.name,
          readerRoleName(),
          writerRoleName(),
          keyColumn !== undefined && strategy === "identity"
            ? keyColumn
            : undefined
        ),
      ],
      tx
    );

    const now = new Date();
    const keyed = keyColumn !== undefined;
    const table = await mapUniqueViolation(
      () =>
        db.uploadSources.createTable(
          {
            sourceId,
            schemaName: schema,
            name: def.name,
            kind: "table",
            description: def.description ?? null,
            lastSeenAt: now,
            lastSyncedAt: now,
            rowCount: 0,
            origin: { kind: "managed" },
            columns: {
              create: [
                ...SYSTEM_DEFS.map((c, i) => ({
                  name: c.name,
                  type: c.type,
                  nativeType: c.native,
                  nullable: false,
                  position: i + 1,
                  isPrimaryKey: !keyed && c.name === "id",
                  originalName: c.name,
                  // `id` is UNIQUE once another column is the key.
                  managed: { ...systemMeta(c.type, keyed && c.name === "id") },
                })),
                ...def.columns.map((c, i) => {
                  const isKey = c.name === keyColumn;
                  const meta: ManagedColumnMeta = {
                    type: c.type,
                    unique: c.unique,
                    default:
                      c.default ??
                      (isKey && strategy === "uuid" ? { uuid: true } : null),
                    enumValues: c.enum ?? null,
                    system: false,
                  };
                  return {
                    name: c.name,
                    type: c.type === "uuid" ? "text" : c.type,
                    nativeType:
                      c.type === "uuid" ? "text" : NATIVE_TYPE[c.type],
                    nullable: isKey ? false : c.nullable,
                    position: SYSTEM_DEFS.length + i + 1,
                    isPrimaryKey: isKey,
                    originalName: c.name,
                    description: c.description ?? null,
                    managed: { ...meta },
                  };
                }),
              ],
            },
          },
          tx
        ),
      tableNameTaken().message,
      "name_taken"
    );
    const columns = await db.catalog.listColumns(table.id, tx);
    const key = columns.find((c) => c.isPrimaryKey)!;
    const withOrigin = await db.uploadSources.updateTable(
      table.id,
      {
        origin: {
          kind: "managed",
          primaryKeyColumnId: key.id,
          keyStrategy: strategy,
        },
      },
      tx
    );
    await giveOwnerGrant(tx, table.id, row.ownerId, actor.actorId, true);
    audit(tx, {
      action: AUDIT_EVENTS.managedTableCreated,
      resourceType: "source",
      resourceId: sourceId,
      actorId: actor.actorId,
      metadata: {
        sourceId,
        tableId: table.id,
        name: def.name,
        ownerGrant: { userId: row.ownerId, tableIds: [table.id] },
      },
    });
    return { ...withOrigin, columns };
  });
};
