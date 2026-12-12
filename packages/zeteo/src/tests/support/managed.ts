import { createManagedTable } from "../../managed/service.js";
import type { ManagedTableDef } from "../../managed/types.js";
import { createUploadSource } from "../../uploads/service.js";
import type { Caller } from "../../middleware/auth.js";
import { schemaFor } from "../../uploads/storage.js";
import { prisma } from "../../utils/db/prisma.js";
import { csvOf, stageFile } from "./uploads.js";
import { randomUUID } from "crypto";
import {
  UPLOADS_WRITE,
  DATA_WRITE,
  DATA_READ,
  SOURCES_WRITE,
} from "../../definitions/tereoDeclaration.js";

export const callerOf = (
  userId: string,
  extra: Partial<Caller> = {}
): Caller => ({
  userId,
  organizationId: null,
  permissions: [DATA_READ, UPLOADS_WRITE],
  isServiceAccount: false,
  ...extra,
});

/** An admin who may change any upload source but is not its owner and holds no grant: a service account (no Tereo groups to look up). */
export const adminCaller = (): Caller =>
  callerOf(randomUUID(), {
    permissions: [DATA_READ, SOURCES_WRITE],
    isServiceAccount: true,
  });

/** A new upload source (with one seed table) owned by `owner`. */
export const newUploadSource = async (owner: Caller): Promise<string> => {
  const staged = await stageFile(owner.userId, csvOf(["a"], [["1"]]));
  const view = await createUploadSource(owner, {
    type: "upload",
    stagingId: staged.stagingId,
    name: "Managed host",
    tables: [{ key: "csv", name: "seed" }],
  });
  return view.id;
};

/** A managed table of `def` in a new source of `owner`. */
export const newManagedTable = async (
  owner: Caller,
  def: ManagedTableDef
): Promise<{ sourceId: string; tableId: string }> => {
  const sourceId = await newUploadSource(owner);
  const table = await createManagedTable(
    { actorId: owner.userId, caller: owner },
    sourceId,
    def
  );
  return { sourceId, tableId: table.id };
};

/** Inserts rows (as Zeteo's own role, bypassing the writer) into a managed table. */
export const insertRows = async (
  sourceId: string,
  table: string,
  rows: Record<string, string | number | null>[]
): Promise<void> => {
  for (const row of rows) {
    const names = Object.keys(row)
      .map((n) => `"${n}"`)
      .join(", ");
    const values = Object.values(row)
      .map((v) =>
        v === null
          ? "NULL"
          : typeof v === "number"
            ? String(v)
            : `'${v.replace(/'/g, "''")}'`
      )
      .join(", ");
    await prisma.$executeRawUnsafe(
      `INSERT INTO "${schemaFor(sourceId)}"."${table}" (${names}) VALUES (${values})`
    );
  }
};

export const selectAll = (
  sourceId: string,
  table: string,
  order = "id"
): Promise<Record<string, unknown>[]> =>
  prisma.$queryRawUnsafe(
    `SELECT * FROM "${schemaFor(sourceId)}"."${table}" ORDER BY "${order}"`
  );

/** A service account's caller (no groups to look up) who may read and write data. */
export const writerCaller = (extra: Partial<Caller> = {}): Caller =>
  callerOf(randomUUID(), {
    permissions: [DATA_READ, DATA_WRITE],
    isServiceAccount: true,
    ...extra,
  });

/** A user grant on `tableId` made directly (rules stored by column and key ids), by `createdBy`. */
export const grantOn = (
  tableId: string,
  userId: string,
  createdBy: string,
  data: {
    canWrite?: boolean;
    rowAccess?: "unlimited_default" | "all" | "rule";
    rule?: unknown;
    identityKeyIds?: string[];
  } = {}
) =>
  prisma.grant.create({
    data: {
      principalType: "user",
      principalId: userId,
      tableId,
      allColumns: true,
      canWrite: data.canWrite ?? false,
      rowAccess: data.rowAccess ?? "unlimited_default",
      ...(data.rule !== undefined && { rowRule: data.rule as object }),
      identityKeyIds: data.identityKeyIds ?? [],
      createdBy,
      updatedBy: createdBy,
    },
  });

/** The id of `tableId`'s column `name`. */
export const columnIdOf = async (
  tableId: string,
  name: string
): Promise<string> =>
  (
    await prisma.sourceColumn.findFirstOrThrow({
      where: { tableId, name },
    })
  ).id;
