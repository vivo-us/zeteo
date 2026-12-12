import { declareRelation, removeRelation } from "../catalog/service.js";
import type { Relation } from "../../prisma/generated/client/index.js";
import { AUDIT_EVENTS } from "../definitions/tereoDeclaration.js";
import type { DeclareRelationInput } from "../catalog/service.js";
import { withTransaction, audit } from "../utils/transaction.js";
import { addForeignKeySql, dropForeignKeySql } from "./ddl.js";
import { InvalidRelationError } from "../utils/errors.js";
import { parseManagedColumnMeta } from "./schema.js";
import type { Prisma } from "../utils/db/prisma.js";
import { assertManagedOn } from "./writerRole.js";
import { originOf } from "../uploads/origin.js";
import { inSchemaChange } from "./service.js";
import { orphansCheck } from "./checks.js";
import { db } from "../utils/db/index.js";
import {
  ForeignKeyTargetInvalidError,
  ConstraintInvalidError,
} from "./errors.js";

/**
 * Foreign keys between managed tables of one source. A relation between two
 * managed tables is a real constraint (`ON DELETE RESTRICT ON UPDATE
 * RESTRICT`, deferrable so a write's own reference check answers first) created with the declared relation in one transaction; between
 * any other tables it stays a declared relation. The constraint is named after
 * the relation's id, so renaming the relation leaves it alone.
 */

export interface ForeignKeyRelation {
  id: string;
  name: string;
  fromTableId: string;
  fromColumns: string[];
  toTableId: string;
  toColumns: string[];
}

const live = <T extends { missingSince: Date | null }>(rows: T[]) =>
  rows.filter((r) => r.missingSince === null);

/**
 * Creates the foreign key of `relation` and marks it `enforced`. Runs in the
 * caller's `inSchemaChange` transaction. The relation must join one column to
 * the target's primary key or a unique column of the same managed type, and
 * every existing row must already satisfy it.
 */
export const addForeignKey = async (
  tx: Prisma.TransactionClient,
  relation: ForeignKeyRelation,
  actorId: string
): Promise<void> => {
  if (relation.fromColumns.length !== 1 || relation.toColumns.length !== 1) {
    throw new InvalidRelationError(
      "A relation between managed tables joins one column to one column"
    );
  }
  const fromName = relation.fromColumns[0]!;
  const toName = relation.toColumns[0]!;
  const [from, to] = await Promise.all([
    db.uploadSources.findTableById(relation.fromTableId, tx),
    db.uploadSources.findTableById(relation.toTableId, tx),
  ]);
  const [fromColumns, toColumns] = await Promise.all([
    db.catalog.listColumns(from.id, tx),
    db.catalog.listColumns(to.id, tx),
  ]);
  const fromColumn = live(fromColumns).find((c) => c.name === fromName);
  const toColumn = live(toColumns).find((c) => c.name === toName);
  const toOrigin = originOf(to);
  if (originOf(from)?.kind !== "managed") {
    throw new InvalidRelationError("The from table is not a managed table");
  }
  if (!fromColumn || !toColumn || toOrigin?.kind !== "managed") {
    throw new InvalidRelationError("The relation's columns are not present");
  }
  const fromMeta = parseManagedColumnMeta(fromColumn.managed);
  const toMeta = parseManagedColumnMeta(toColumn.managed);
  if (fromMeta.type !== toMeta.type) {
    throw new InvalidRelationError(
      `${fromName} (${fromMeta.type}) and ${toName} (${toMeta.type}) are not of the same type`
    );
  }
  if (toOrigin.primaryKeyColumnId !== toColumn.id && !toMeta.unique) {
    throw new ForeignKeyTargetInvalidError(toName);
  }

  const orphans =
    (
      await db.uploadStorage.queryRows<{ n: number }>(
        orphansCheck(from.schemaName, from.name, fromName, to.name, toName),
        tx
      )
    )[0]?.n ?? 0;
  if (orphans > 0) {
    throw new ConstraintInvalidError(fromName, "foreign_key", orphans);
  }

  await db.uploadStorage.runStatements(
    [
      addForeignKeySql(
        from.schemaName,
        from.name,
        fromName,
        to.name,
        toName,
        relation.id
      ),
    ],
    tx
  );
  await db.catalog.updateRelation(
    relation.id,
    { enforced: true, updatedBy: actorId },
    tx
  );
  audit(tx, {
    action: AUDIT_EVENTS.managedRelationCreated,
    resourceType: "relation",
    resourceId: relation.id,
    actorId,
    metadata: {
      sourceId: from.sourceId,
      name: relation.name,
      fromTableId: from.id,
      toTableId: to.id,
      fromColumn: fromName,
      toColumn: toName,
    },
  });
};

/** Drops the foreign key of an enforced relation and clears `enforced`; a relation that is not enforced is left alone. */
export const dropForeignKey = async (
  tx: Prisma.TransactionClient,
  relationId: string,
  actorId: string
): Promise<void> => {
  const relation = await db.catalog.findRelationById(relationId, tx);
  if (!relation?.enforced) return;
  const from = await db.uploadSources.findTableById(relation.fromTableId, tx);
  // A table that has gone took its constraint with it.
  if (from.missingSince === null) {
    await db.uploadStorage.runStatements(
      [dropForeignKeySql(from.schemaName, from.name, relation.id)],
      tx
    );
  }
  await db.catalog.updateRelation(
    relation.id,
    { enforced: false, updatedBy: actorId },
    tx
  );
  audit(tx, {
    action: AUDIT_EVENTS.managedRelationDeleted,
    resourceType: "relation",
    resourceId: relation.id,
    actorId,
    metadata: {
      sourceId: relation.sourceId,
      name: relation.name,
      fromTableId: relation.fromTableId,
      toTableId: relation.toTableId,
    },
  });
};

const bothManaged = async (
  sourceId: string,
  tableIds: string[]
): Promise<boolean> => {
  const tables = await Promise.all(
    tableIds.map((id) => db.uploadSources.findTableWithColumns(sourceId, id))
  );
  return tables.every((t) => t !== null && originOf(t)?.kind === "managed");
};

/**
 * Declares a relation: between two managed tables of the source it also
 * creates the foreign key, in one schema-change transaction; otherwise it is
 * the declared relation alone.
 */
export const createRelation = async (
  sourceId: string,
  input: DeclareRelationInput,
  actorId: string
): Promise<Relation> => {
  if (!(await bothManaged(sourceId, [input.fromTableId, input.toTableId]))) {
    return withTransaction((tx) =>
      declareRelation(tx, sourceId, input, actorId)
    );
  }
  // A foreign key is made only while managed tables are on.
  assertManagedOn();
  return inSchemaChange(sourceId, [], async (tx) => {
    const declared = await declareRelation(tx, sourceId, input, actorId);
    await addForeignKey(tx, declared, actorId);
    return db.catalog.findRelationById(declared.id, tx) as Promise<Relation>;
  });
};

/** Removes a declared relation, dropping its foreign key when it has one. */
export const deleteRelation = async (
  sourceId: string,
  relationId: string,
  actorId: string
): Promise<void> => {
  const relation = await withTransaction((tx) =>
    db.catalog.findRelation(sourceId, relationId, tx)
  );
  if (!relation?.enforced) {
    await withTransaction((tx) =>
      removeRelation(tx, sourceId, relationId, actorId)
    );
    return;
  }
  await inSchemaChange(sourceId, [], async (tx) => {
    await dropForeignKey(tx, relationId, actorId);
    await removeRelation(tx, sourceId, relationId, actorId);
  });
};
