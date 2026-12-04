import type { Source } from "../../prisma/generated/client/index.js";
import { AUDIT_EVENTS } from "../definitions/tereoDeclaration.js";
import { isUploadSource, storedType, typeOf } from "./types.js";
import { mapUniqueViolation } from "../utils/prismaErrors.js";
import { sealSettings } from "../utils/crypto/envelope.js";
import type { Prisma } from "../utils/db/prisma.js";
import { adapterFor } from "../adapters/index.js";
import { audit } from "../utils/transaction.js";
import { closeSourcePool } from "./pools.js";
import { logger } from "../utils/logger.js";
import { db } from "../utils/db/index.js";
import { randomUUID } from "crypto";
import type {
  LoginFinding,
  SourceAdapter,
  SourceConnection,
  Updateability,
} from "../adapters/types.js";
import {
  ConflictError,
  NotADatabaseSourceError,
  issuesOf,
  NotFoundError,
  NotSyncedError,
  SourceArchivedError,
  ValidationError,
  WritableLoginError,
} from "../utils/errors.js";
import {
  CHECK_POOL_SIZE,
  connectChecked,
  poolSizeFor,
  readSettings,
} from "./connect.js";

/** The fields a caller may set on a source, as the API names them. */
export interface SourceFields {
  name: string;
  description: string;
  settings: unknown;
  schemas: string[];
  allowWritableLogin: boolean;
  timeoutMs: number;
  rowCap: number;
  maxJoins: number;
  exportEnabled: boolean;
  exportRowCap: number;
  queryConcurrency: number;
  exportConcurrency: number;
}

export type CreateSourceInput = Pick<
  SourceFields,
  "name" | "settings" | "schemas"
> &
  Partial<Omit<SourceFields, "name" | "settings" | "schemas">> & {
    slug: string;
    type: "postgres" | "azure-sql";
  };

export type UpdateSourceInput = Partial<SourceFields> & {
  /** Minutes between syncs; an upload source only (`not_synced` otherwise). */
  syncIntervalMinutes?: number;
};

/** The per-source limits. */
const LIMIT_FIELDS: ReadonlySet<keyof SourceFields> = new Set([
  "timeoutMs",
  "rowCap",
  "maxJoins",
  "exportEnabled",
  "exportRowCap",
  "queryConcurrency",
  "exportConcurrency",
]);

/**
 * What an upload source's owner may change, as may an admin; an upload source
 * takes these and the limits, never settings or schemas.
 */
export const UPLOAD_SOURCE_FIELDS: ReadonlySet<keyof SourceFields> = new Set([
  "name",
  "description",
]);

/** Columns for the optional fields a caller gave. */
const optionalColumns = (input: Partial<SourceFields>) => ({
  ...(input.name !== undefined && { name: input.name }),
  ...(input.description !== undefined && { description: input.description }),
  ...(input.schemas !== undefined && { schemas: input.schemas }),
  ...(input.timeoutMs !== undefined && { timeoutMs: input.timeoutMs }),
  ...(input.rowCap !== undefined && { rowCap: input.rowCap }),
  ...(input.maxJoins !== undefined && { maxJoins: input.maxJoins }),
  ...(input.exportEnabled !== undefined && {
    exportEnabled: input.exportEnabled,
  }),
  ...(input.exportRowCap !== undefined && {
    exportRowCap: input.exportRowCap,
  }),
  ...(input.queryConcurrency !== undefined && {
    queryConcurrency: input.queryConcurrency,
  }),
  ...(input.exportConcurrency !== undefined && {
    exportConcurrency: input.exportConcurrency,
  }),
});

/** The source's limits as they stand, for its audit entries. */
const limitsMetadata = (row: Source) => ({
  timeoutMs: row.timeoutMs,
  rowCap: row.rowCap,
  maxJoins: row.maxJoins,
  exportEnabled: row.exportEnabled,
  exportRowCap: row.exportRowCap,
  queryConcurrency: row.queryConcurrency,
  exportConcurrency: row.exportConcurrency,
});

/** The adapter's own check of `settings`; the issues name `settings.<field>` and never carry values. */
const parseSettings = (adapter: SourceAdapter, settings: unknown): unknown => {
  const parsed = adapter.settingsSchema.safeParse(settings);
  if (parsed.success) return parsed.data;
  const issues = issuesOf(parsed.error).map((issue) => ({
    ...issue,
    path: issue.path ? `settings.${issue.path}` : "settings",
  }));
  throw new ValidationError(
    `Invalid request body. ${issues.map((i) => `${i.path}: ${i.message}`).join(", ")}`,
    issues
  );
};

/** Connects to the settings' destination for one login check and always closes the connection. */
const withCheckConnection = async <T>(
  adapter: SourceAdapter,
  settings: unknown,
  run: (connection: SourceConnection) => Promise<T>
): Promise<T> => {
  const connection = await connectChecked(adapter, settings, CHECK_POOL_SIZE);
  try {
    return await run(connection);
  } finally {
    await connection.close().catch((err: unknown) => {
      logger.warn({ err }, "closing a source check connection failed");
    });
  }
};

const inspectLogin = (
  adapter: SourceAdapter,
  settings: unknown
): Promise<LoginFinding[]> =>
  withCheckConnection(adapter, settings, (connection) =>
    connection.checkLogin()
  );

/**
 * What to record for a login check: refuses a login with findings unless the
 * caller allowed it, and says whether the override was used.
 */
const judgeLogin = (findings: LoginFinding[], allow: boolean) => {
  if (findings.length === 0) return { overridden: false, codes: [] };
  if (!allow) throw new WritableLoginError(findings);
  const codes = [...new Set(findings.map((f) => f.code))];
  return { overridden: true, codes };
};

const overrideMetadata = (verdict: ReturnType<typeof judgeLogin>) =>
  verdict.overridden
    ? { writableLoginAllowed: true, findings: verdict.codes }
    : {};

const slugTaken = () =>
  new ConflictError("A source with this slug already exists", "slug_taken");

/** What registering a source checks outside its transaction: the destination is allowed, the login connects and the check passes or is overridden. */
export interface PreparedCreate {
  id: string;
  adapter: SourceAdapter;
  settings: unknown;
  verdict: ReturnType<typeof judgeLogin>;
  sealed: unknown;
}

/** The checks before a create; nothing is stored unless they pass. Connects to the destination, so never inside a transaction. */
export const prepareCreateSource = async (
  input: CreateSourceInput
): Promise<PreparedCreate> => {
  const adapter = adapterFor(input.type);
  const settings = parseSettings(adapter, input.settings);
  if (await db.sources.findBySlug(input.slug)) throw slugTaken();

  const id = randomUUID();
  const findings = await inspectLogin(adapter, settings);
  const verdict = judgeLogin(findings, input.allowWritableLogin ?? false);
  const sealed = sealSettings(settings, id);
  return { id, adapter, settings, verdict, sealed };
};

/** Registers a source in `tx`, after `prepareCreateSource`. */
export const createSource = async (
  tx: Prisma.TransactionClient,
  { id, adapter, settings, verdict, sealed }: PreparedCreate,
  input: CreateSourceInput,
  actorId: string
): Promise<Source> => {
  const row = await mapUniqueViolation(
    () =>
      db.sources.create(
        {
          id,
          slug: input.slug,
          type: storedType(input.type),
          sealedSettings: sealed as unknown as Prisma.InputJsonObject,
          writableLoginAllowed: verdict.overridden,
          createdBy: actorId,
          updatedBy: actorId,
          ...optionalColumns(input),
          name: input.name,
          schemas: input.schemas,
        },
        tx
      ),
    slugTaken().message,
    "slug_taken"
  );
  audit(tx, {
    action: AUDIT_EVENTS.sourceCreated,
    resourceType: "source",
    resourceId: id,
    actorId,
    metadata: {
      slug: row.slug,
      type: input.type,
      settings: adapter.redact(settings),
      limits: limitsMetadata(row),
      ...overrideMetadata(verdict),
    },
  });
  return row;
};

/** Refuses an upload source: its uploads, not these routes, manage it. */
const refuseUploadSource = (row: Pick<Source, "type">): void => {
  if (isUploadSource(row)) throw new NotADatabaseSourceError();
};

/** An unarchived database source. */
const requireActive = async (id: string): Promise<Source> => {
  const row = await db.sources.findById(id);
  if (!row) throw new NotFoundError("Source not found");
  refuseUploadSource(row);
  if (row.archivedAt) throw new SourceArchivedError();
  return row;
};

/** What changing a source checks outside its transaction. */
export interface PreparedUpdate {
  /** The source as it stood when read. */
  row: Source;
  type: ReturnType<typeof typeOf>;
  settingsChange:
    | {
        sealed: unknown;
        redacted: Record<string, unknown>;
        verdict: ReturnType<typeof judgeLogin>;
      }
    | undefined;
}

/**
 * The checks before a change of a source. New settings go through the same
 * checks as a create and replace the old ones whole; a change that omits
 * them never contacts the source (which it does here, so never inside a
 * transaction).
 */
export const prepareUpdateSource = async (
  id: string,
  input: UpdateSourceInput
): Promise<PreparedUpdate> => {
  const row = await db.sources.findById(id);
  if (!row) throw new NotFoundError("Source not found");
  // An upload source's name, description and limits are an admin's, as a
  // database source's; its settings and schemas are managed through its uploads.
  if (
    isUploadSource(row) &&
    Object.keys(input).some(
      (key) =>
        key !== "syncIntervalMinutes" &&
        !UPLOAD_SOURCE_FIELDS.has(key as keyof SourceFields) &&
        !LIMIT_FIELDS.has(key as keyof SourceFields)
    )
  ) {
    throw new NotADatabaseSourceError();
  }
  if (input.syncIntervalMinutes !== undefined && !isUploadSource(row)) {
    throw new NotSyncedError();
  }
  if (row.archivedAt) throw new SourceArchivedError();
  const type = typeOf(row);

  let settingsChange: PreparedUpdate["settingsChange"];
  if (input.settings !== undefined) {
    const adapter = adapterFor(type);
    const settings = parseSettings(adapter, input.settings);
    const findings = await inspectLogin(adapter, settings);
    const verdict = judgeLogin(findings, input.allowWritableLogin ?? false);
    settingsChange = {
      sealed: sealSettings(settings, id),
      redacted: adapter.redact(settings),
      verdict,
    };
  }
  return { row, type, settingsChange };
};

/** Changes a source in `tx`, after `prepareUpdateSource`. Call `retirePoolAfterUpdate` once it commits. */
export const updateSource = async (
  tx: Prisma.TransactionClient,
  { type, settingsChange }: PreparedUpdate,
  id: string,
  input: UpdateSourceInput,
  actorId: string
): Promise<Source> => {
  const count = await db.sources.updateActive(
    id,
    {
      updatedBy: actorId,
      ...optionalColumns(input),
      ...(input.syncIntervalMinutes !== undefined && {
        syncIntervalMinutes: input.syncIntervalMinutes,
      }),
      ...(settingsChange && {
        sealedSettings: settingsChange.sealed as Prisma.InputJsonObject,
        writableLoginAllowed: settingsChange.verdict.overridden,
      }),
    },
    tx
  );
  // Archived since it was read: the change must not land.
  if (count === 0) throw new SourceArchivedError();
  const current = await db.sources.findByIdOrThrow(id, tx);
  audit(tx, {
    action: AUDIT_EVENTS.sourceUpdated,
    resourceType: "source",
    resourceId: id,
    actorId,
    metadata: {
      slug: current.slug,
      type,
      changed: Object.keys(input).filter((key) => key !== "allowWritableLogin"),
      limits: limitsMetadata(current),
      ...(settingsChange && {
        settings: settingsChange.redacted,
        ...overrideMetadata(settingsChange.verdict),
      }),
    },
  });
  return current;
};

/** After an update commits: the pool is sized from the concurrency settings, so a new size or new settings retire it. */
export const retirePoolAfterUpdate = async (
  { row, settingsChange }: PreparedUpdate,
  updated: Source
): Promise<void> => {
  if (settingsChange || poolSizeFor(updated) !== poolSizeFor(row)) {
    await closeSourcePool(updated.id, updated.updatedAt);
  }
};

/** Archives a database source in `tx`. Call `closeSourcePool` once it commits. */
export const archiveSource = async (
  tx: Prisma.TransactionClient,
  id: string,
  actorId: string
): Promise<void> => {
  const row = await db.sources.findById(id, tx);
  if (!row) throw new NotFoundError("Source not found");
  // An upload source is archived by deleting it, which also drops its data.
  refuseUploadSource(row);
  const count = await db.sources.archive(id, new Date(), actorId, tx);
  if (count === 0) throw new SourceArchivedError();
  audit(tx, {
    action: AUDIT_EVENTS.sourceArchived,
    resourceType: "source",
    resourceId: id,
    actorId,
    metadata: { slug: row.slug, type: typeOf(row) },
  });
};

export interface SourceTestResult {
  findings: LoginFinding[];
  /** For a source that can reach a read-only replica: where the session landed. */
  updateability?: Updateability;
}

/** Runs the login check against the stored settings on a fresh connection; changes nothing. */
export const testSource = async (id: string): Promise<SourceTestResult> => {
  const row = await requireActive(id);
  const adapter = adapterFor(typeOf(row));
  return withCheckConnection(
    adapter,
    readSettings(adapter, row.id, row.sealedSettings),
    async (connection) => {
      const findings = await connection.checkLogin();
      const updateability = await connection.readUpdateability?.();
      return { findings, ...(updateability && { updateability }) };
    }
  );
};
