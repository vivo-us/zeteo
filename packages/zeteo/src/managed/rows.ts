import type { SourceColumn } from "../../prisma/generated/client/index.js";
import { postgresDialect } from "../adapters/sql/dialects/postgres.js";
import { loadWriteAccess, type WriteAccess } from "./writeAccess.js";
import type { TableWithColumns } from "../utils/db/uploadSources.js";
import { loadAccess, type CallerAccess } from "../grants/access.js";
import { originOf, type TableOrigin } from "../uploads/origin.js";
import { CommitFailedError, withWriter } from "./writerPool.js";
import { parseKey, rowToWire, toParam } from "./rowValues.js";
import type { Calendar } from "../calendar/calendar.js";
import { loadCalendar } from "../calendar/service.js";
import { parseManagedColumnMeta } from "./schema.js";
import type { Caller } from "../middleware/auth.js";
import { NATIVE_TYPE } from "../uploads/loading.js";
import type { ManagedColumnMeta } from "./types.js";
import { bumpGeneration } from "./generations.js";
import { assertManagedOn } from "./writerRole.js";
import { reachCondition } from "./ruleSql.js";
import { sql, type RawBuilder } from "kysely";
import { mapPgError } from "./pgErrors.js";
import { db } from "../utils/db/index.js";
import { markWritten } from "./quota.js";
import env from "../env.js";
import type pg from "pg";
import {
  AppError,
  PreconditionFailedError,
  QuotaExceededError,
  ValidationError,
} from "../utils/errors.js";
import {
  checkReferences,
  incomingForeignKeys,
  prepareReferences,
} from "./references.js";
import {
  atIndex,
  InvalidKeyError,
  PrimaryKeyImmutableError,
  ReadOnlyColumnError,
  RequiredColumnError,
  RowNotFoundError,
  RowRuleViolationError,
  TableNotWritableError,
  UnknownColumnError,
} from "./errors.js";

/**
 * The rows of managed tables: insert, read, update and delete one table's
 * rows as a caller. Row rules apply on both sides of a write: an update or
 * delete reaches only rows of the caller's write reach, and the row an insert
 * or update leaves must still be in it, checked in the same transaction
 * before commit. A hidden row looks exactly like a missing one.
 *
 * Like `engine/record.ts`, this module opens its own transaction rather than
 * taking `tx`: every statement runs on the writer login (`withWriter`), which
 * cannot share a transaction with Zeteo's own connection or its outbox, so
 * row writes are not audited. Grants, identity values and the calendar are
 * resolved before the transaction opens.
 */

/** A row in the wire forms of query results, its columns those the caller may read. */
export type WireRow = Record<string, unknown>;

/** A row with the version its ETag is made from. */
export interface StoredRow {
  row: WireRow;
  version: number;
}

type Live = SourceColumn & { meta: ManagedColumnMeta };
type ManagedOrigin = Extract<TableOrigin, { kind: "managed" }>;

interface Target {
  table: TableWithColumns;
  origin: ManagedOrigin;
  columns: Live[];
  byName: Map<string, Live>;
  key: Live;
  /** The columns the caller's grants let them read, which responses carry. */
  readable: Live[];
  access: CallerAccess;
  context: { now: Date; calendar: Calendar };
  /** The owner is over their storage quota: inserts and updates are refused. */
  writesBlocked: boolean;
}

const INTEGER = /^-?\d+$/;
const BIGINT_MIN = -(2n ** 63n);
const BIGINT_MAX = 2n ** 63n - 1n;
/** The parameters one INSERT statement binds at most (Postgres allows 65,535). */
const MAX_PARAMETERS = 30_000;

/**
 * The table `tableId` of `sourceId` as the caller may reach it: a live table
 * of a live source the caller holds a grant on that reaches its key column
 * (else 404, the same for each cause: without the key a caller could probe
 * rows by it), and managed (else 409). Resolves the caller's grants, so call
 * it before opening a transaction.
 */
const loadTarget = async (
  caller: Caller,
  sourceId: string,
  tableId: string
): Promise<Target> => {
  assertManagedOn();
  const [source, table, access, calendar] = await Promise.all([
    db.sources.findById(sourceId),
    db.uploadSources.findLiveTableWithColumns(sourceId, tableId),
    loadAccess(caller),
    loadCalendar(),
  ]);
  if (!source || source.archivedAt || !table) {
    throw new RowNotFoundError("table");
  }
  const held = access.tableAccess(tableId);
  if (held === undefined) throw new RowNotFoundError("table");
  const origin = originOf(table);
  if (origin?.kind !== "managed") throw new TableNotWritableError(409);
  const columns: Live[] = table.columns
    .filter((c) => c.missingSince === null)
    .map((c) => ({ ...c, meta: parseManagedColumnMeta(c.managed) }));
  const key = columns.find((c) => c.id === origin.primaryKeyColumnId);
  if (!key) throw new Error("A managed table has lost its key column");
  const readable =
    held === "all" ? columns : columns.filter((c) => held.has(c.id));
  if (!readable.some((c) => c.id === key.id)) {
    throw new RowNotFoundError("table");
  }
  return {
    table: { ...table, columns },
    origin,
    columns,
    byName: new Map(columns.map((c) => [c.name, c])),
    key,
    readable,
    access,
    context: { now: new Date(), calendar },
    writesBlocked: source.writesBlockedAt !== null,
  };
};

/** `409 quota_exceeded` for an insert or update while the source's writes are blocked. */
const assertWritable = (t: Target): void => {
  if (t.writesBlocked) throw new QuotaExceededError(env.UPLOAD_QUOTA_BYTES);
};

/** `loadTarget` for a write: the caller's write access too, 404 when they have none. */
const loadWriteTarget = async (
  caller: Caller,
  sourceId: string,
  tableId: string
): Promise<WriteTarget> => {
  const target = await loadTarget(caller, sourceId, tableId);
  const write = await loadWriteAccess(caller, tableId);
  if (write.kind === "none") throw new RowNotFoundError("table");
  return { ...target, write };
};

type WriteTarget = Target & { write: Extract<WriteAccess, { kind: "write" }> };

const isLimited = (write: WriteTarget["write"]) =>
  write.reach !== undefined || write.readReach !== undefined;

/**
 * The rows a write may reach: those the write grants reach AND those every
 * grant lets the caller read, so a write never reaches or returns a row the
 * caller could not read. `never` in either is `never`; a rule that cannot be
 * applied in either throws `row_rule_unavailable`.
 */
const writeReachOf = (t: WriteTarget): RawBuilder<boolean> | "never" => {
  const write = reachCondition(
    t.write.reach,
    t.table.name,
    undefined,
    t.context
  );
  const read = reachCondition(
    t.write.readReach,
    t.table.name,
    undefined,
    t.context
  );
  if (write === "never" || read === "never") return "never";
  if (t.write.readReach === undefined) return write;
  if (t.write.reach === undefined) return read;
  return sql<boolean>`(${write}) AND (${read})`;
};

const isIdentityKey = (t: Target, c: Live) =>
  c.id === t.key.id && t.origin.keyStrategy === "identity";

/** The column's type in the database, from fixed names only (never request text). */
const physicalType = (t: Target, c: Live): string => {
  if (c.meta.system) return c.name === "version" ? "integer" : c.nativeType;
  if (isIdentityKey(t, c)) return "bigint";
  if (c.meta.type === "uuid") return "text";
  return NATIVE_TYPE[c.meta.type];
};

const typed = (t: Target, c: Live, value: unknown) =>
  sql`${value}::${sql.raw(physicalType(t, c))}`;

/** The URL's key (already decoded) as a parameter of the key column's type. */
const keyOf = (t: Target, raw: string): RawBuilder<unknown> => {
  const value = parseKey(t.key.meta, raw);
  if (isIdentityKey(t, t.key)) {
    if (typeof value !== "string" || !INTEGER.test(value)) {
      throw new InvalidKeyError("expected a whole number");
    }
    const n = BigInt(value);
    if (n < BIGINT_MIN || n > BIGINT_MAX) {
      throw new InvalidKeyError("out of range");
    }
  }
  return typed(t, t.key, value);
};

const table = (t: Target) => sql.id(t.table.schemaName, t.table.name);

/** Every live column as text, under its own name. */
const asText = (t: Target) =>
  sql.join(
    t.columns.map((c) => sql`${sql.id(c.name)}::text AS ${sql.id(c.name)}`)
  );

const run = async <R extends pg.QueryResultRow>(
  client: pg.PoolClient,
  query: RawBuilder<unknown>
): Promise<R[]> => {
  const compiled = query.compile(postgresDialect.kysely);
  return (await client.query<R>(compiled.sql, [...compiled.parameters])).rows;
};

/** A request value for column `name`, checked against the table. */
const valueFor = (
  t: Target,
  name: string,
  value: unknown,
  mode: "insert" | "update"
): unknown => {
  const column = t.byName.get(name);
  // A column the caller may not read is one they cannot name (a write grant
  // is of every column; this holds whatever the grants say).
  if (!column || !t.readable.some((c) => c.id === column.id)) {
    throw new UnknownColumnError(name);
  }
  if (column.meta.system || isIdentityKey(t, column)) {
    throw new ReadOnlyColumnError(name);
  }
  if (mode === "update" && column.id === t.key.id) {
    throw new PrimaryKeyImmutableError(
      "A row's key cannot be changed; delete the row and insert it again"
    );
  }
  if (value === null) {
    if (!column.nullable) throw new RequiredColumnError(name);
    return null;
  }
  return toParam(column.meta, value, name);
};

/** A row to insert: its values by column name, every required column present. */
const insertValues = (
  t: Target,
  row: Record<string, unknown>
): Map<string, unknown> => {
  const values = new Map<string, unknown>();
  for (const [name, value] of Object.entries(row)) {
    values.set(name, valueFor(t, name, value, "insert"));
  }
  for (const c of t.columns) {
    if (c.meta.system || isIdentityKey(t, c) || c.nullable) continue;
    if (c.meta.default === null && !values.has(c.name)) {
      throw new RequiredColumnError(c.name);
    }
  }
  return values;
};

const versionsOf = (
  expected: number | readonly number[] | undefined
): number[] | undefined =>
  expected === undefined
    ? undefined
    : typeof expected === "number"
      ? [expected]
      : [...expected];

/** Runs `fn` on the writer, a database error answered as Zeteo's (no database text reaches a caller). */
const writing = async <T>(
  t: Target,
  operation: "write" | "delete",
  fn: (client: pg.PoolClient) => Promise<T>,
  incoming?: ReadonlySet<string>
): Promise<T> => {
  try {
    return await withWriter(fn);
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw (
      mapPgError(err, t.table, operation, {
        atCommit: err instanceof CommitFailedError,
        incoming,
      }) ?? err
    );
  }
};

const present = (t: Target, row: Record<string, string | null>): WireRow =>
  rowToWire(
    row,
    t.readable.map((c) => ({ name: c.name, managed: c.meta }))
  );

/** The row of `key` in reach, when an UPDATE or DELETE found none: 412 if it is there (its version differs), else 404. */
const missingOrStale = async (
  client: pg.PoolClient,
  t: Target,
  key: RawBuilder<unknown>,
  reach: RawBuilder<boolean>,
  versions: number[] | undefined
): Promise<never> => {
  if (versions) {
    const found = await run(
      client,
      sql`SELECT 1 FROM ${table(t)} WHERE ${sql.id(t.key.name)} = ${key} AND (${reach})`
    );
    if (found.length > 0) throw new PreconditionFailedError();
  }
  throw new RowNotFoundError("row");
};

/**
 * Inserts `rows` into a managed table in one transaction, all or none: each
 * row checked first (an error names the row's 0-based `index`), the foreign
 * keys checked as the caller, and every row inserted checked against the
 * write reach before commit. Returns the rows as stored, defaults and keys
 * filled.
 */
export const insertRows = async (
  caller: Caller,
  sourceId: string,
  tableId: string,
  rows: Record<string, unknown>[]
): Promise<WireRow[]> => {
  if (rows.length === 0) throw new ValidationError("No rows to insert");
  const t = await loadWriteTarget(caller, sourceId, tableId);
  assertWritable(t);
  const reach = writeReachOf(t);
  if (reach === "never") throw new RowRuleViolationError();
  const values = rows.map((row, i) => {
    try {
      return insertValues(t, row);
    } catch (err) {
      throw atIndex(err, i);
    }
  });
  const references = await prepareReferences(t.access, t.table, t.context);

  const used = new Set(values.flatMap((v) => [...v.keys()]));
  const named = t.columns.filter((c) => used.has(c.name));
  // With no column given, a row is all defaults: name one column and let it take its default.
  const columns = named.length > 0 ? named : [t.byName.get("version")!];
  const perStatement = Math.max(1, Math.floor(MAX_PARAMETERS / columns.length));

  const stored = await writing(t, "write", async (client) => {
    const inserted: Record<string, string | null>[] = [];
    for (let at = 0; at < values.length; at += perStatement) {
      const tuples = values
        .slice(at, at + perStatement)
        .map(
          (v) =>
            sql`(${sql.join(
              columns.map((c) =>
                v.has(c.name) ? typed(t, c, v.get(c.name)) : sql`DEFAULT`
              )
            )})`
        );
      inserted.push(
        ...(await run<Record<string, string | null>>(
          client,
          sql`INSERT INTO ${table(t)} (${sql.join(columns.map((c) => sql.id(c.name)))})
            VALUES ${sql.join(tuples)} RETURNING ${asText(t)}`
        ))
      );
    }
    await checkReferences(client, references, inserted);
    if (isLimited(t.write)) {
      const ids = inserted.map((r) => r.id!);
      const kept = new Set(
        (
          await run<{ id: string }>(
            client,
            sql`SELECT "id"::text AS "id" FROM ${table(t)}
              WHERE "id" = ANY(${ids}::bigint[]) AND (${reach})`
          )
        ).map((r) => r.id)
      );
      const outside = inserted.findIndex((r) => !kept.has(r.id!));
      if (outside !== -1) throw atIndex(new RowRuleViolationError(), outside);
    }
    return inserted;
  });
  await markWritten(sourceId);
  await bumpGeneration(tableId);
  return stored.map((r) => present(t, r));
};

/** Reads one row by its key, within the caller's read reach (outside it is 404, as a missing row). */
export const getRow = async (
  caller: Caller,
  sourceId: string,
  tableId: string,
  rawKey: string
): Promise<StoredRow> => {
  const t = await loadTarget(caller, sourceId, tableId);
  const key = keyOf(t, rawKey);
  const reach = reachCondition(
    t.access.rowRule(tableId),
    t.table.name,
    undefined,
    t.context
  );
  if (reach === "never") throw new RowNotFoundError("row");
  const [row] = await writing(t, "write", (client) =>
    run<Record<string, string | null>>(
      client,
      sql`SELECT ${asText(t)} FROM ${table(t)}
        WHERE ${sql.id(t.key.name)} = ${key} AND (${reach})`
    )
  );
  if (!row) throw new RowNotFoundError("row");
  return { row: present(t, row), version: Number(row.version) };
};

/**
 * Changes the columns `patch` names of the row of `key`, in one transaction:
 * the UPDATE reaches only a row in the caller's write reach (and of an
 * expected version, when given), bumps `version` and `updated_at`; then the
 * foreign keys it writes are checked as the caller, and the row it leaves
 * must still be in the write reach, else nothing is changed (403).
 */
export const updateRow = async (
  caller: Caller,
  sourceId: string,
  tableId: string,
  rawKey: string,
  patch: Record<string, unknown>,
  expectedVersion?: number | readonly number[]
): Promise<StoredRow> => {
  const t = await loadWriteTarget(caller, sourceId, tableId);
  assertWritable(t);
  const key = keyOf(t, rawKey);
  const entries = Object.entries(patch).map(
    ([name, value]) =>
      [t.byName.get(name), valueFor(t, name, value, "update")] as const
  );
  if (entries.length === 0) throw new ValidationError("Nothing to change");
  const reach = writeReachOf(t);
  if (reach === "never") throw new RowNotFoundError("row");
  const versions = versionsOf(expectedVersion);
  const references = await prepareReferences(t.access, t.table, t.context);
  const incoming = await incomingForeignKeys(tableId);
  const written = new Set(entries.map(([c]) => c!.name));

  const row = await writing(
    t,
    "write",
    async (client) => {
      const sets = entries.map(
        ([c, value]) => sql`${sql.id(c!.name)} = ${typed(t, c!, value)}`
      );
      const [updated] = await run<Record<string, string | null>>(
        client,
        sql`UPDATE ${table(t)}
        SET ${sql.join(sets)}, "version" = "version" + 1, "updated_at" = now()
        WHERE ${sql.id(t.key.name)} = ${key} AND (${reach})
        ${versions ? sql`AND "version" = ANY(${versions}::integer[])` : sql``}
        RETURNING ${asText(t)}`
      );
      if (!updated) return missingOrStale(client, t, key, reach, versions);
      await checkReferences(client, references, [updated], written);
      if (isLimited(t.write)) {
        const kept = await run(
          client,
          sql`SELECT 1 FROM ${table(t)}
          WHERE ${sql.id(t.key.name)} = ${key} AND (${reach})`
        );
        if (kept.length === 0) throw new RowRuleViolationError();
      }
      return updated;
    },
    incoming
  );
  await markWritten(sourceId);
  await bumpGeneration(tableId);
  return { row: present(t, row), version: Number(row.version) };
};

/**
 * Deletes the row of `key` when it is in the caller's write reach (and of an
 * expected version, when given). A row other rows still refer to is `409
 * row_referenced`.
 */
export const deleteRow = async (
  caller: Caller,
  sourceId: string,
  tableId: string,
  rawKey: string,
  expectedVersion?: number | readonly number[]
): Promise<void> => {
  const t = await loadWriteTarget(caller, sourceId, tableId);
  const key = keyOf(t, rawKey);
  const reach = writeReachOf(t);
  if (reach === "never") throw new RowNotFoundError("row");
  const versions = versionsOf(expectedVersion);
  await writing(t, "delete", async (client) => {
    const deleted = await run(
      client,
      sql`DELETE FROM ${table(t)}
        WHERE ${sql.id(t.key.name)} = ${key} AND (${reach})
        ${versions ? sql`AND "version" = ANY(${versions}::integer[])` : sql``}
        RETURNING 1`
    );
    if (deleted.length === 0) {
      await missingOrStale(client, t, key, reach, versions);
    }
  });
  await markWritten(sourceId);
  await bumpGeneration(tableId);
};
