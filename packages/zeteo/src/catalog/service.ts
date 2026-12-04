import { AUDIT_EVENTS } from "../definitions/tereoDeclaration.js";
import { mapUniqueViolation } from "../utils/prismaErrors.js";
import type { Prisma } from "../utils/db/prisma.js";
import { audit } from "../utils/transaction.js";
import { lockSourceCatalog } from "./lock.js";
import { typeOf } from "../sources/types.js";
import { db } from "../utils/db/index.js";
import type {
  Relation,
  Source,
  SourceColumn,
  SourceTable,
} from "../../prisma/generated/client/index.js";
import {
  ConflictError,
  InvalidRelationError,
  NotFoundError,
  SourceArchivedError,
  ValidationError,
} from "../utils/errors.js";

export interface TableDetail {
  table: SourceTable;
  columns: SourceColumn[];
  relations: Relation[];
}

export interface DescribeTableInput {
  /** `null` clears the description. */
  description?: string | null;
  columns?: Array<{ name: string; description: string | null }>;
}

export interface DeclareRelationInput {
  name: string;
  fromTableId: string;
  fromColumns: string[];
  toTableId: string;
  toColumns: string[];
  toMany: boolean;
}

const requireActiveSource = async (
  tx: Prisma.TransactionClient,
  sourceId: string
): Promise<Source> => {
  const source = await db.sources.findById(sourceId, tx);
  if (!source) throw new NotFoundError("Source not found");
  if (source.archivedAt) throw new SourceArchivedError();
  return source;
};

const detailOf = async (
  tx: Prisma.TransactionClient,
  table: SourceTable
): Promise<TableDetail> => ({
  table,
  columns: await db.catalog.listColumns(table.id, tx),
  relations: await db.catalog.listRelationsFrom(table.id, tx),
});

/** Sets descriptions on a table and its columns; anything the input leaves out stays as it is. */
export const describeTable = async (
  tx: Prisma.TransactionClient,
  sourceId: string,
  tableId: string,
  input: DescribeTableInput,
  actorId: string
): Promise<TableDetail> => {
  const source = await requireActiveSource(tx, sourceId);
  const found = await db.catalog.findTable(sourceId, tableId, tx);
  if (!found) throw new NotFoundError("Table not found");

  if (input.columns) {
    const known = await db.catalog.columnIdsByName(
      tableId,
      input.columns.map((c) => c.name),
      tx
    );
    const idByName = new Map(known.map((c) => [c.name, c.id]));
    const issues = input.columns.flatMap((c, i) =>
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
    for (const column of input.columns) {
      await db.catalog.setColumnDescription(
        idByName.get(column.name)!,
        column.description,
        actorId,
        tx
      );
    }
  }
  const table =
    input.description === undefined
      ? found
      : await db.catalog.setTableDescription(
          tableId,
          input.description,
          actorId,
          tx
        );

  audit(tx, {
    action: AUDIT_EVENTS.sourceUpdated,
    resourceType: "source",
    resourceId: sourceId,
    actorId,
    metadata: {
      slug: source.slug,
      type: typeOf(source),
      tableId,
      table: `${found.schemaName}.${found.name}`,
      changed: [
        ...(input.description !== undefined ? ["description"] : []),
        ...(input.columns ? ["columns"] : []),
      ],
    },
  });
  return detailOf(tx, table);
};

/** Columns a relation may join on: present, and of one comparable type on both sides. */
const checkJoin = (
  input: DeclareRelationInput,
  fromColumns: SourceColumn[],
  toColumns: SourceColumn[]
): void => {
  if (input.fromColumns.length !== input.toColumns.length) {
    throw new InvalidRelationError(
      "fromColumns and toColumns must have the same number of columns"
    );
  }
  for (const [side, names] of [
    ["fromColumns", input.fromColumns],
    ["toColumns", input.toColumns],
  ] as const) {
    if (new Set(names).size !== names.length) {
      throw new InvalidRelationError(`${side} lists a column twice`);
    }
  }
  input.fromColumns.forEach((fromName, i) => {
    const toName = input.toColumns[i];
    const from = fromColumns.find((c) => c.name === fromName);
    const to = toColumns.find((c) => c.name === toName);
    if (!from || from.missingSince) {
      throw new InvalidRelationError(
        `fromColumns: ${fromName} is not a column of the from table that is present in the source`
      );
    }
    if (!to || to.missingSince) {
      throw new InvalidRelationError(
        `toColumns: ${toName} is not a column of the to table that is present in the source`
      );
    }
    if (from.type !== to.type) {
      throw new InvalidRelationError(
        `${fromName} (${from.type}) and ${toName} (${to.type}) have different types`
      );
    }
    if (from.type === "other" || from.type === "json") {
      throw new InvalidRelationError(
        `${fromName} and ${toName} have type ${from.type}, which cannot be joined on`
      );
    }
  });
};

export const declareRelation = async (
  tx: Prisma.TransactionClient,
  sourceId: string,
  input: DeclareRelationInput,
  actorId: string
): Promise<Relation> => {
  await lockSourceCatalog(tx, sourceId);
  const source = await requireActiveSource(tx, sourceId);
  const tables = await db.catalog.tableIdsOfSource(
    sourceId,
    [input.fromTableId, input.toTableId],
    tx
  );
  const has = (id: string) => tables.includes(id);
  if (!has(input.fromTableId)) {
    throw new InvalidRelationError("fromTableId is not a table of this source");
  }
  if (!has(input.toTableId)) {
    throw new InvalidRelationError("toTableId is not a table of this source");
  }
  const [fromColumns, toColumns] = await Promise.all([
    db.catalog.listColumns(input.fromTableId, tx),
    db.catalog.listColumns(input.toTableId, tx),
  ]);
  checkJoin(input, fromColumns, toColumns);

  const taken = () =>
    new ConflictError(
      "The from table already has a relation with this name",
      "relation_name_taken"
    );
  if (await db.catalog.relationNameTaken(input.fromTableId, input.name, tx)) {
    throw taken();
  }
  const relation = await mapUniqueViolation(
    () =>
      db.catalog.createRelation(
        {
          sourceId,
          name: input.name,
          fromTableId: input.fromTableId,
          fromColumns: input.fromColumns,
          toTableId: input.toTableId,
          toColumns: input.toColumns,
          toMany: input.toMany,
          origin: "declared",
          createdBy: actorId,
          updatedBy: actorId,
        },
        tx
      ),
    taken().message,
    "relation_name_taken"
  );
  audit(tx, {
    action: AUDIT_EVENTS.relationDeclared,
    resourceType: "relation",
    resourceId: relation.id,
    actorId,
    metadata: {
      sourceId,
      slug: source.slug,
      name: relation.name,
      fromTableId: relation.fromTableId,
      toTableId: relation.toTableId,
    },
  });
  return relation;
};

/** Removes a declared relation; a discovered one comes from a foreign key and stays. */
export const removeRelation = async (
  tx: Prisma.TransactionClient,
  sourceId: string,
  relationId: string,
  actorId: string
): Promise<void> => {
  await lockSourceCatalog(tx, sourceId);
  const source = await requireActiveSource(tx, sourceId);
  const relation = await db.catalog.findRelation(sourceId, relationId, tx);
  if (!relation) throw new NotFoundError("Relation not found");
  if (relation.origin !== "declared") {
    throw new ConflictError(
      "A discovered relation comes from a foreign key and cannot be removed",
      "relation_discovered"
    );
  }
  const count = await db.catalog.deleteDeclaredRelation(relationId, tx);
  if (count === 0) throw new NotFoundError("Relation not found");
  audit(tx, {
    action: AUDIT_EVENTS.relationRemoved,
    resourceType: "relation",
    resourceId: relationId,
    actorId,
    metadata: {
      sourceId,
      slug: source.slug,
      name: relation.name,
    },
  });
};

/**
 * Renames a relation. A discovered relation is marked as named by an admin,
 * which keeps refreshes from giving it the rule-derived name again.
 */
export const renameRelation = async (
  tx: Prisma.TransactionClient,
  sourceId: string,
  relationId: string,
  name: string,
  actorId: string
): Promise<Relation> => {
  await lockSourceCatalog(tx, sourceId);
  const source = await requireActiveSource(tx, sourceId);
  const relation = await db.catalog.findRelation(sourceId, relationId, tx);
  if (!relation) throw new NotFoundError("Relation not found");
  const message = "The from table already has a relation with this name";
  if (
    await db.catalog.relationNameTaken(
      relation.fromTableId,
      name,
      tx,
      relation.id
    )
  ) {
    throw new ConflictError(message, "relation_name_taken");
  }
  const renamed = await mapUniqueViolation(
    () =>
      db.catalog.updateRelation(
        relation.id,
        {
          name,
          updatedBy: actorId,
          ...(relation.origin === "discovered" ? { nameLocked: true } : {}),
        },
        tx
      ),
    message,
    "relation_name_taken"
  );
  audit(tx, {
    action: AUDIT_EVENTS.relationRenamed,
    resourceType: "relation",
    resourceId: relation.id,
    actorId,
    metadata: {
      sourceId,
      slug: source.slug,
      name: renamed.name,
      previousName: relation.name,
    },
  });
  return renamed;
};
