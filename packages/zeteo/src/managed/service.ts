import type { SourceColumn } from "../../prisma/generated/client/index.js";
import { parseManagedColumnMeta, mergedColumnProblems } from "./schema.js";
import { withMergedViews, type Touched } from "../uploads/mergedViews.js";
import { ensureSourceSchema, schemaFor } from "../uploads/storage.js";
import { LOAD_LOCKING, withLoadLock } from "../uploads/loading.js";
import { assertManagedOn, writerRoleName } from "./writerRole.js";
import { AUDIT_EVENTS } from "../definitions/tereoDeclaration.js";
import { audit, withTransaction } from "../utils/transaction.js";
import { mapUniqueViolation } from "../utils/prismaErrors.js";
import type { CatalogTable } from "../uploads/mergedViews.js";
import { readerRoleName } from "../uploads/readerRole.js";
import type { GrantActor } from "../grants/service.js";
import type { ManagedColumnChange } from "./schema.js";
import { NATIVE_TYPE } from "../uploads/loading.js";
import type { Prisma } from "../utils/db/prisma.js";
import type { Caller } from "../middleware/auth.js";
import { bumpGeneration } from "./generations.js";
import { loadAccess } from "../grants/access.js";
import { originOf } from "../uploads/origin.js";
import { db } from "../utils/db/index.js";
import { markWritten } from "./quota.js";
import env from "../env.js";
import {
  findChangeable,
  giveOwnerGrant,
  lockChangeable,
  tableNameTaken,
} from "../uploads/service.js";
import {
  ConflictError,
  NotFoundError,
  QuotaExceededError,
  UploadSourceBusyError,
  ValidationError,
  isDatabaseBusy,
} from "../utils/errors.js";
import {
  castFailuresSql,
  duplicatesCheck,
  expressionDuplicatesCheck,
  renamedValueSql,
  hasRowsSql,
  nullsCheck,
  outsideEnumCheck,
  renameEnumValuesSql,
  valueCountCheck,
  type Check,
} from "./checks.js";
import {
  ColumnNeedsDefaultError,
  ConstraintInvalidError,
  EnumValueInUseError,
  InvalidColumnError,
  ManagedCastFailedError,
  NotAManagedTableError,
  PrimaryKeyImmutableError,
  PrimaryKeyInvalidError,
  PrimaryKeyReferencedError,
  ReadOnlyColumnError,
} from "./errors.js";
import type {
  KeyStrategy,
  ManagedColumnDef,
  ManagedColumnMeta,
  ManagedTableDef,
  ManagedType,
} from "./types.js";
import {
  addColumnSql,
  createTableSql,
  dropIdentitySql,
  dropColumnSql,
  grantRolesSql,
  renameColumnSql,
  renameTableSql,
  retypeColumnSql,
  retypeUsing,
  setDefaultSql,
  setEnumSql,
  setNullableSql,
  setPrimaryKeySql,
  setUniqueSql,
} from "./ddl.js";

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
            // Written row by row, never loaded.
            lastSyncedAt: null,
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
    await giveOwnerGrant(tx, table.id, row.ownerId, actor.actorId);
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

// ---- changes ---------------------------------------------------------------

type Actor = GrantActor & { caller: Caller };

export interface ManagedTableChange {
  name?: string;
  description?: string | null;
  /** The column to make the key, or `id` for the system key. */
  primaryKey?: string;
  /** Column descriptions by column name, set in the same transaction. */
  columns?: { name: string; description: string | null }[];
}

const sameJson = (a: unknown, b: unknown) =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const liveOf = (columns: SourceColumn[]) =>
  columns.filter((c) => c.missingSince === null);

/** The table, which must be a live managed table of the source; 404 and 409 `not_a_managed_table` otherwise. */
const loadManaged = async (
  sourceId: string,
  tableId: string,
  tx: Prisma.TransactionClient
) => {
  const table = await db.uploadSources.findLiveTableWithColumns(
    sourceId,
    tableId,
    tx
  );
  if (!table) throw new NotFoundError("Table not found");
  const origin = originOf(table);
  if (origin?.kind !== "managed") throw new NotAManagedTableError();
  return { table, origin };
};

/**
 * Whether the caller may be shown a column's values in an error: the source's
 * owner always, anyone else only through a grant of the column. Decided before
 * the transaction, as it may ask Tereo for the caller's groups.
 */
const valueVisibility = async (
  caller: Caller,
  ownerId: string | null,
  tableId: string
): Promise<(columnId: string) => boolean> => {
  if (caller.userId === ownerId) return () => true;
  const access = await loadAccess(caller);
  // A row-limited grant reaches only some rows; offending values may be outside them.
  if (access.rowRule(tableId) !== undefined) return () => false;
  const held = access.tableAccess(tableId);
  return (columnId) =>
    held === "all" || (held !== undefined && held.has(columnId));
};

const countOf = async (sql: string, tx: Prisma.TransactionClient) =>
  (await db.uploadStorage.queryRows<{ n: number }>(sql, tx))[0]?.n ?? 0;

const valuesOf = async (sql: string, tx: Prisma.TransactionClient) =>
  (await db.uploadStorage.queryRows<{ v: string }>(sql, tx)).map((r) => r.v);

/** Throws `constraint_invalid` when `check` finds rows. */
const requireNone = async (
  tx: Prisma.TransactionClient,
  check: Check,
  column: string,
  constraint: "not_null" | "unique" | "enum",
  mayShow: boolean
) => {
  const count = await countOf(check.count, tx);
  if (count === 0) return;
  const values =
    mayShow && check.values !== null
      ? await valuesOf(check.values, tx)
      : undefined;
  throw new ConstraintInvalidError(column, constraint, count, values);
};

/** The name a missing column keeps once a live column takes its name. */
const parkedName = (c: SourceColumn) => `${c.name}~${c.id.slice(0, 8)}`;

/** Frees `name` in the table: a live column of it is `name_taken`; a missing one is renamed aside. */
const claimColumnName = async (
  tx: Prisma.TransactionClient,
  columns: SourceColumn[],
  name: string
) => {
  const same = columns.find((c) => c.name === name);
  if (!same) return;
  if (same.missingSince === null) {
    throw new ConflictError(
      "The table already has a column of this name",
      "name_taken"
    );
  }
  await db.uploadSources.updateColumn(same.id, { name: parkedName(same) }, tx);
};

const catalogTypeOf = (type: ManagedType) => (type === "uuid" ? "text" : type);
const nativeOf = (type: ManagedType) =>
  type === "uuid" ? "text" : NATIVE_TYPE[type];

const withColumns = async (
  tx: Prisma.TransactionClient,
  tableId: string
): Promise<CatalogTable> => ({
  ...(await db.uploadSources.findTableById(tableId, tx)),
  columns: await db.catalog.listColumns(tableId, tx),
});

const auditChange = (
  tx: Prisma.TransactionClient,
  action: (typeof AUDIT_EVENTS)[keyof typeof AUDIT_EVENTS],
  actor: Actor,
  sourceId: string,
  metadata: Record<string, unknown>
) =>
  audit(tx, {
    action,
    resourceType: "source",
    resourceId: sourceId,
    actorId: actor.actorId,
    metadata: { sourceId, ...metadata },
  });

/**
 * Changes a managed table: its name (the table and the constraints named
 * after it are renamed), description, or primary key. A new key is a text,
 * number or uuid column that is non-null and unique across the existing rows
 * (`primary_key_invalid` names up to 10 offending values when the caller may
 * read them) and no relation points at the key it replaces
 * (`primary_key_referenced`).
 */
export const changeManagedTable = async (
  actor: Actor,
  sourceId: string,
  tableId: string,
  change: ManagedTableChange
): Promise<CatalogTable> => {
  assertManagedOn();
  const { caller } = actor;
  const source = await findChangeable(caller, sourceId);
  const see = await valueVisibility(caller, source.ownerId, tableId);

  let reshaped = false;
  const result = await inSchemaChange(sourceId, [tableId], async (tx) => {
    await lockChangeable(tx, caller, sourceId);
    const { table, origin } = await loadManaged(sourceId, tableId, tx);
    const schema = table.schemaName;
    const live = liveOf(table.columns);
    const changed: string[] = [];
    let name = table.name;

    if (change.columns) {
      const known = await db.catalog.columnIdsByName(
        tableId,
        change.columns.map((c) => c.name),
        tx
      );
      const idByName = new Map(known.map((c) => [c.name, c.id]));
      const issues = change.columns.flatMap((c, i) =>
        idByName.has(c.name)
          ? []
          : [{ path: `columns.${i}.name`, message: "No such column" }]
      );
      if (issues.length > 0) {
        throw new ValidationError(
          `Invalid request body. ${issues.map((i) => `${i.path}: ${i.message}`).join(", ")}`,
          issues
        );
      }
      for (const c of change.columns) {
        await db.catalog.setColumnDescription(
          idByName.get(c.name)!,
          c.description,
          caller.userId,
          tx
        );
      }
      changed.push("columns");
    }

    if (change.name !== undefined && change.name !== table.name) {
      if (
        await db.uploadSources.findTableNamed(
          sourceId,
          change.name,
          tableId,
          tx
        )
      ) {
        throw tableNameTaken();
      }
      await db.uploadStorage.runStatements(
        renameTableSql(schema, table.name, change.name, {
          columns: live.flatMap((c) => {
            const m = parseManagedColumnMeta(c.managed);
            return [
              {
                name: c.name,
                has: {
                  uuid: m.type === "uuid",
                  enum: m.enumValues !== null,
                  unique: m.unique,
                },
              },
            ];
          }),
        }),
        tx
      );
      name = change.name;
      changed.push("name");
    }

    let keyUpdate: { origin: Prisma.InputJsonValue } | undefined;
    if (change.primaryKey !== undefined) {
      const current = live.find((c) => c.id === origin.primaryKeyColumnId)!;
      const next = live.find((c) => c.name === change.primaryKey);
      if (!next) {
        throw new PrimaryKeyInvalidError(
          `"${change.primaryKey}" is not a column of the table`,
          { column: change.primaryKey }
        );
      }
      if (next.id !== current.id) {
        keyUpdate = await changeKey(
          tx,
          schema,
          name,
          origin.keyStrategy,
          current,
          next,
          see(next.id)
        );
        changed.push("primaryKey");
      }
    }

    if (change.description !== undefined) changed.push("description");
    await db.uploadSources.updateTable(
      tableId,
      {
        ...(name !== table.name && { name }),
        ...(change.description !== undefined && {
          description: change.description,
        }),
        ...(keyUpdate && { origin: keyUpdate.origin }),
        updatedBy: caller.userId,
      },
      tx
    );
    auditChange(tx, AUDIT_EVENTS.managedTableUpdated, actor, sourceId, {
      tableId,
      name,
      changed,
      ...(name !== table.name && { previousName: table.name }),
    });
    reshaped = changed.includes("name") || changed.includes("primaryKey");
    return withColumns(tx, tableId);
  });
  if (reshaped) await bumpGeneration(tableId);
  return result;
};

/**
 * Moves the primary key from `current` to `next` (checked, then made in the
 * database and the catalogue), returning the table's new origin. The column
 * leaving the key stays unique; one that was an identity key becomes a plain
 * number column, keeping its values. Only a foreign key (an enforced
 * relation) to the old key blocks the move; a declared relation does not.
 */
const changeKey = async (
  tx: Prisma.TransactionClient,
  schema: string,
  table: string,
  strategyBefore: KeyStrategy,
  current: SourceColumn,
  next: SourceColumn,
  mayShow: boolean
): Promise<{ origin: Prisma.InputJsonValue }> => {
  const meta = parseManagedColumnMeta(next.managed);
  const isId = next.name === "id";
  if (meta.system && !isId) {
    throw new PrimaryKeyInvalidError(
      `${next.name} is a system column and cannot be the primary key`,
      { column: next.name }
    );
  }
  if (!["text", "number", "uuid"].includes(meta.type)) {
    throw new PrimaryKeyInvalidError(
      "A primary key is a text, number or uuid column",
      { column: next.name }
    );
  }
  const referenced = (await db.catalog.listRelationsTo(next.tableId, tx)).some(
    (r) =>
      r.enforced &&
      r.missingSince === null &&
      r.toColumns.includes(current.name)
  );
  if (referenced) throw new PrimaryKeyReferencedError();

  const nulls = next.nullable
    ? await countOf(nullsCheck(schema, table, next.name).count, tx)
    : 0;
  const dup = meta.unique
    ? { count: 0, values: [] as string[] }
    : await (async () => {
        const check = duplicatesCheck(schema, table, next.name);
        const count = await countOf(check.count, tx);
        return {
          count,
          values: count > 0 && mayShow ? await valuesOf(check.values!, tx) : [],
        };
      })();
  if (nulls + dup.count > 0) {
    throw new PrimaryKeyInvalidError(
      `Column "${next.name}" must be non-null and unique to be the primary key`,
      {
        column: next.name,
        count: nulls + dup.count,
        ...(mayShow && dup.values.length > 0 && { values: dup.values }),
      }
    );
  }

  const strategy: KeyStrategy = isId
    ? "identity"
    : meta.type === "uuid"
      ? "uuid"
      : "supplied";
  const statements: string[] = [];
  const currentMeta = parseManagedColumnMeta(current.managed);
  // A user column generated as an identity key keeps its values, not its generator.
  const leavesIdentity = strategyBefore === "identity" && current.name !== "id";
  if (leavesIdentity) {
    statements.push(...dropIdentitySql(schema, table, current.name));
  }
  // The column leaving the key stays unique, as `id` is whenever another
  // column is the key; dropping the primary key drops its index.
  if (!currentMeta.unique) {
    statements.push(...setUniqueSql(schema, table, current.name, true));
  }
  if (next.nullable) {
    statements.push(...setNullableSql(schema, table, next.name, false));
  }
  const gets = !isId && meta.type === "uuid" && meta.default === null;
  if (gets) {
    statements.push(
      ...setDefaultSql(schema, table, next.name, "uuid", { uuid: true })
    );
  }
  statements.push(...setPrimaryKeySql(schema, table, isId ? null : next.name));
  await db.uploadStorage.runStatements(statements, tx);

  await db.uploadSources.updateColumn(
    current.id,
    {
      isPrimaryKey: false,
      ...(leavesIdentity && { nativeType: nativeOf("number") }),
      managed: { ...currentMeta, unique: true },
    },
    tx
  );
  await db.uploadSources.updateColumn(
    next.id,
    {
      isPrimaryKey: true,
      nullable: false,
      ...(gets && { managed: { ...meta, default: { uuid: true } } }),
    },
    tx
  );
  return {
    origin: {
      kind: "managed",
      primaryKeyColumnId: next.id,
      keyStrategy: strategy,
    },
  };
};

/** A column of a managed table, changed in place; see `changeManagedColumn`. */
export interface ManagedColumnChangeResult {
  table: CatalogTable;
  column: SourceColumn;
}

/**
 * Adds a column to a managed table. A non-null column without a default on a
 * table with rows is `column_needs_default`; a unique one the existing rows
 * would repeat is `constraint_invalid`. A column that was dropped under this
 * name stays missing under another name: the new one is a column of its own.
 */
export const addManagedColumn = async (
  actor: Actor,
  sourceId: string,
  tableId: string,
  def: ManagedColumnDef
): Promise<SourceColumn> => {
  assertManagedOn();
  const { caller } = actor;
  const source = await findChangeable(caller, sourceId);
  const see = await valueVisibility(caller, source.ownerId, tableId);

  const result = await inSchemaChange(sourceId, [tableId], async (tx) => {
    await lockChangeable(tx, caller, sourceId);
    const { table } = await loadManaged(sourceId, tableId, tx);
    await claimColumnName(tx, table.columns, def.name);
    const schema = table.schemaName;
    // A default fills every existing row, which is data added.
    if (def.default !== undefined && source.writesBlockedAt !== null) {
      if ((await countOf(hasRowsSql(schema, table.name), tx)) > 0) {
        throw new QuotaExceededError(env.UPLOAD_QUOTA_BYTES);
      }
    }
    if (
      !def.nullable &&
      def.default === undefined &&
      (await countOf(hasRowsSql(schema, table.name), tx)) > 0
    ) {
      throw new ColumnNeedsDefaultError(def.name);
    }
    await db.uploadStorage.runStatements(
      addColumnSql(schema, table.name, { ...def, unique: false }),
      tx
    );
    if (def.unique) {
      await requireNone(
        tx,
        duplicatesCheck(schema, table.name, def.name),
        def.name,
        "unique",
        // The column is new, so only a grant of the whole table or being the owner shows it.
        see("")
      );
      await db.uploadStorage.runStatements(
        setUniqueSql(schema, table.name, def.name, true),
        tx
      );
    }
    const meta: ManagedColumnMeta = {
      type: def.type,
      unique: def.unique,
      default: def.default ?? null,
      enumValues: def.enum ?? null,
      system: false,
    };
    const position = Math.max(0, ...table.columns.map((c) => c.position)) + 1;
    const column = await db.uploadSources.createColumn(
      {
        tableId,
        name: def.name,
        type: catalogTypeOf(def.type),
        nativeType: nativeOf(def.type),
        nullable: def.nullable,
        position,
        isPrimaryKey: false,
        originalName: def.name,
        description: def.description ?? null,
        managed: { ...meta },
        updatedBy: caller.userId,
      },
      tx
    );
    await db.uploadSources.updateTable(
      tableId,
      { updatedBy: caller.userId },
      tx
    );
    auditChange(tx, AUDIT_EVENTS.managedColumnCreated, actor, sourceId, {
      tableId,
      columnId: column.id,
      name: def.name,
      type: def.type,
    });
    return column;
  });
  await bumpGeneration(tableId);
  if (def.default !== undefined) await markWritten(sourceId);
  return result;
};

/**
 * Drops a managed column from the table and marks its catalogue row missing,
 * so grants keep their references. The key and system columns cannot go, nor
 * a column a relation uses.
 */
export const dropManagedColumn = async (
  actor: Actor,
  sourceId: string,
  tableId: string,
  columnId: string
): Promise<void> => {
  assertManagedOn();
  const { caller } = actor;
  await findChangeable(caller, sourceId);

  await inSchemaChange(sourceId, [tableId], async (tx) => {
    await lockChangeable(tx, caller, sourceId);
    const { table, origin } = await loadManaged(sourceId, tableId, tx);
    const column = liveOf(table.columns).find((c) => c.id === columnId);
    if (!column) throw new NotFoundError("Column not found");
    const meta = parseManagedColumnMeta(column.managed);
    if (meta.system) throw new ReadOnlyColumnError(column.name);
    if (origin.primaryKeyColumnId === column.id) {
      throw new PrimaryKeyImmutableError("The primary key cannot be dropped");
    }
    const relations = [
      ...(await db.catalog.listRelationsFrom(tableId, tx)),
      ...(await db.catalog.listRelationsTo(tableId, tx)),
    ].filter(
      (r) =>
        r.missingSince === null &&
        ((r.fromTableId === tableId && r.fromColumns.includes(column.name)) ||
          (r.toTableId === tableId && r.toColumns.includes(column.name)))
    );
    if (relations.length > 0) {
      throw new ConflictError(
        `Relation "${relations[0]!.name}" uses this column; remove it first`,
        "column_referenced"
      );
    }
    await db.uploadStorage.runStatements(
      dropColumnSql(table.schemaName, table.name, column.name),
      tx
    );
    await db.uploadSources.markColumnsMissing([column.id], new Date(), tx);
    await db.uploadSources.updateTable(
      tableId,
      { updatedBy: actor.caller.userId },
      tx
    );
    auditChange(tx, AUDIT_EVENTS.managedColumnDeleted, actor, sourceId, {
      tableId,
      columnId,
      name: column.name,
    });
  });
  await bumpGeneration(tableId);
};

/** Relations name their columns, so a renamed column is renamed in every relation that uses it. */
const renameInRelations = async (
  tx: Prisma.TransactionClient,
  sourceId: string,
  tableId: string,
  from: string,
  to: string,
  actorId: string
) => {
  const rename = (names: string[]) => names.map((n) => (n === from ? to : n));
  for (const r of await db.catalog.listRelationsOfSource(sourceId, tx)) {
    const fromHit = r.fromTableId === tableId && r.fromColumns.includes(from);
    const toHit = r.toTableId === tableId && r.toColumns.includes(from);
    if (!fromHit && !toHit) continue;
    await db.catalog.updateRelation(
      r.id,
      {
        ...(fromHit && { fromColumns: rename(r.fromColumns) }),
        ...(toHit && { toColumns: rename(r.toColumns) }),
        updatedBy: actorId,
      },
      tx
    );
  }
};

/**
 * Changes a managed column in place: `name`, `description`, `type`,
 * `nullable`, `unique`, `default` and `enum`, with `enumRenames` rewriting the
 * rows that hold a renamed value. The column keeps its id and grants. The
 * column as the change leaves it must fit its own rules (422
 * `invalid_column`); existing rows are checked first, in the same
 * transaction: a value that will not cast is `cast_failed` with the rows'
 * keys, a new not-null, unique or enum constraint they break is
 * `constraint_invalid`, a removed enum value they use is `enum_value_in_use`.
 */
export const changeManagedColumn = async (
  actor: Actor,
  sourceId: string,
  tableId: string,
  columnId: string,
  change: ManagedColumnChange
): Promise<ManagedColumnChangeResult> => {
  assertManagedOn();
  const { caller } = actor;
  const source = await findChangeable(caller, sourceId);
  const see = await valueVisibility(caller, source.ownerId, tableId);

  const result = await inSchemaChange(sourceId, [tableId], async (tx) => {
    await lockChangeable(tx, caller, sourceId);
    const { table, origin } = await loadManaged(sourceId, tableId, tx);
    const col = liveOf(table.columns).find((c) => c.id === columnId);
    if (!col) throw new NotFoundError("Column not found");
    const old = parseManagedColumnMeta(col.managed);
    if (old.system) throw new ReadOnlyColumnError(col.name);
    const isKey = origin.primaryKeyColumnId === col.id;

    const renames = change.enumRenames ?? {};
    const hasRenames = Object.keys(renames).length > 0;
    const type = change.type ?? old.type;
    const enumValues = change.enum !== undefined ? change.enum : old.enumValues;
    let def = change.default !== undefined ? change.default : old.default;
    if (
      change.default === undefined &&
      def !== null &&
      "value" in def &&
      renames[String(def.value)] !== undefined
    ) {
      def = { value: renames[String(def.value)]! };
    }
    const nullable = isKey ? false : (change.nullable ?? col.nullable);
    const unique = change.unique ?? old.unique;
    const name = change.name ?? col.name;
    const retype = type !== old.type;
    const enumChanged = !sameJson(enumValues, old.enumValues);

    if (retype || (old.unique && !unique)) {
      // A foreign key needs both ends of one type and its target unique.
      const enforced = (
        await db.catalog.listRelationsOfSource(sourceId, tx)
      ).find(
        (r) =>
          r.enforced &&
          ((r.fromTableId === tableId &&
            r.fromColumns.includes(col.name) &&
            retype) ||
            (r.toTableId === tableId &&
              r.toColumns.includes(col.name) &&
              (retype || (old.unique && !unique))))
      );
      if (enforced) {
        throw new ConflictError(
          `Relation "${enforced.name}" is a foreign key that uses this column; remove it first`,
          "column_referenced"
        );
      }
    }

    if (isKey) {
      if (
        retype ||
        change.nullable === true ||
        (change.unique !== undefined && change.unique !== old.unique) ||
        (change.default !== undefined && origin.keyStrategy !== "supplied")
      ) {
        throw new PrimaryKeyImmutableError();
      }
    }
    const problems = mergedColumnProblems({
      type,
      default: def,
      enum: enumValues,
    });
    if (hasRenames) {
      if (enumValues === null) {
        problems.push({
          path: "enumRenames",
          message: "enumRenames needs an enum",
        });
      } else {
        for (const [from, to] of Object.entries(renames)) {
          if (old.enumValues === null || !old.enumValues.includes(from)) {
            problems.push({
              path: `enumRenames.${from}`,
              message: "Not a value of the column's enum",
            });
          }
          if (!enumValues.includes(to)) {
            problems.push({
              path: `enumRenames.${from}`,
              message: "The new value must be in the enum",
            });
          }
        }
      }
    }
    if (problems.length > 0) {
      throw new InvalidColumnError(
        `Invalid column change. ${problems.map((p) => `${p.path}: ${p.message}`).join(", ")}`,
        problems
      );
    }

    if (name !== col.name) {
      await claimColumnName(
        tx,
        table.columns.filter((c) => c.id !== col.id),
        name
      );
    }
    const schema = table.schemaName;
    const tableName = table.name;
    const mayShow = see(col.id);

    // Checks that need the column as it is stored.
    if (retype && type !== "text") {
      const key = table.columns.find(
        (c) => c.id === origin.primaryKeyColumnId
      )!;
      const sql = castFailuresSql(
        schema,
        tableName,
        col.name,
        type,
        nullable,
        key.name
      );
      const failing = await countOf(sql.count, tx);
      if (failing > 0) {
        throw new ManagedCastFailedError(
          tableName,
          col.name,
          failing,
          see(origin.primaryKeyColumnId)
            ? await valuesOf(sql.keys, tx)
            : undefined
        );
      }
    }
    if (old.enumValues !== null && (enumChanged || hasRenames)) {
      const kept = new Set(enumValues ?? []);
      for (const value of old.enumValues) {
        if (kept.has(value) || renames[value] !== undefined) continue;
        const count = await countOf(
          valueCountCheck(schema, tableName, col.name, value),
          tx
        );
        if (count > 0) throw new EnumValueInUseError(col.name, value, count);
      }
    }

    // A unique column (or the key) a retype or a rename would make repeat
    // itself, checked before the change rather than failing it.
    const keepsUnique = (old.unique && unique) || isKey;
    if (keepsUnique && (retype || hasRenames)) {
      await requireNone(
        tx,
        expressionDuplicatesCheck(
          schema,
          tableName,
          retype
            ? retypeUsing(col.name, type)
            : renamedValueSql(col.name, renames)
        ),
        col.name,
        "unique",
        mayShow
      );
    }

    const dropEnum =
      old.enumValues !== null && (enumChanged || hasRenames || retype);
    const dropDefault = retype && old.default !== null;
    const dropUnique = old.unique && !unique;
    const before: string[] = [
      // A unique constraint going away goes first, so the rows the change
      // rewrites are not held to it.
      ...(dropUnique ? setUniqueSql(schema, tableName, col.name, false) : []),
      ...(dropDefault
        ? setDefaultSql(schema, tableName, col.name, old.type, null)
        : []),
      ...(dropEnum ? setEnumSql(schema, tableName, col.name, null) : []),
      ...(name !== col.name
        ? renameColumnSql(schema, tableName, col.name, name, {
            uuid: old.type === "uuid",
            enum: old.enumValues !== null && !dropEnum,
            unique: old.unique && !dropUnique,
          })
        : []),
      ...(retype
        ? retypeColumnSql(schema, tableName, name, type, old.type)
        : []),
    ];
    await db.uploadStorage.runStatements(before, tx);
    if (hasRenames) {
      await db.uploadStorage.runStatements(
        [renameEnumValuesSql(schema, tableName, name, renames)],
        tx
      );
    }

    // Constraints the change adds, checked against the rows as they now stand.
    const addEnum = enumValues !== null && (enumChanged || dropEnum);
    if (addEnum && old.enumValues === null) {
      await requireNone(
        tx,
        outsideEnumCheck(schema, tableName, name, enumValues),
        col.name,
        "enum",
        mayShow
      );
    }
    if (!nullable && col.nullable) {
      await requireNone(
        tx,
        nullsCheck(schema, tableName, name),
        col.name,
        "not_null",
        mayShow
      );
    }
    if (unique && !old.unique) {
      await requireNone(
        tx,
        duplicatesCheck(schema, tableName, name),
        col.name,
        "unique",
        mayShow
      );
    }

    const after: string[] = [
      ...(addEnum ? setEnumSql(schema, tableName, name, enumValues) : []),
      ...(nullable !== col.nullable
        ? setNullableSql(schema, tableName, name, nullable)
        : []),
      ...(unique && !old.unique
        ? setUniqueSql(schema, tableName, name, true)
        : []),
      ...(def !== null && (retype || !sameJson(def, old.default))
        ? setDefaultSql(schema, tableName, name, type, def)
        : def === null && old.default !== null && !dropDefault
          ? setDefaultSql(schema, tableName, name, type, null)
          : []),
    ];
    await db.uploadStorage.runStatements(after, tx);

    const meta: ManagedColumnMeta = {
      type,
      unique,
      default: def,
      enumValues,
      system: false,
    };
    const changed = [
      ...(name !== col.name ? ["name"] : []),
      ...(retype ? ["type"] : []),
      ...(nullable !== col.nullable ? ["nullable"] : []),
      ...(unique !== old.unique ? ["unique"] : []),
      ...(!sameJson(def, old.default) ? ["default"] : []),
      ...(enumChanged || hasRenames ? ["enum"] : []),
      ...(change.description !== undefined ? ["description"] : []),
    ];
    const column = await db.uploadSources.updateColumn(
      columnId,
      {
        name,
        type: catalogTypeOf(type),
        nativeType: nativeOf(type),
        nullable,
        managed: { ...meta },
        ...(change.description !== undefined && {
          description: change.description,
        }),
        updatedBy: caller.userId,
      },
      tx
    );
    if (name !== col.name) {
      await renameInRelations(
        tx,
        sourceId,
        tableId,
        col.name,
        name,
        caller.userId
      );
    }
    await db.uploadSources.updateTable(
      tableId,
      { updatedBy: caller.userId },
      tx
    );
    auditChange(tx, AUDIT_EVENTS.managedColumnUpdated, actor, sourceId, {
      tableId,
      columnId,
      name,
      changed,
      ...(name !== col.name && { previousName: col.name }),
      ...(retype && { type: { from: old.type, to: type } }),
    });
    return { table: await withColumns(tx, tableId), column };
  });
  await bumpGeneration(tableId);
  return result;
};
