import type { CalcExpr, Filter } from "../../adapters/sql/language.js";
import type { MeasureRow } from "../../grants/visibleCatalog.js";
import { prisma, type Prisma } from "./prisma.js";
import {
  Prisma as PrismaRuntime,
  type Measure,
  type MeasureEditor,
  type PrincipalType,
} from "../../../prisma/generated/client/index.js";

/** The stored JSON, read as the language's types: validated when saved, and again by `visibleMeasures` when loaded. */
export const toRow = (m: Measure): MeasureRow => ({
  id: m.id,
  sourceId: m.sourceId,
  tableId: m.tableId,
  name: m.name,
  description: m.description,
  formula: m.formula as unknown as CalcExpr,
  where: (m.where ?? null) as unknown as Filter | null,
  fixed: m.fixed,
  dateColumn: m.dateColumn,
});

/** Every measure of a source, by name. */
export const listBySource = async (sourceId: string): Promise<MeasureRow[]> =>
  (
    await prisma.measure.findMany({
      where: { sourceId },
      orderBy: { name: "asc" },
    })
  ).map(toRow);

/** Every stored measure of a source, by name, with who wrote it and when; through `client` when given (a transaction). */
export const listRecordsBySource = (
  sourceId: string,
  client: Prisma.TransactionClient | typeof prisma = prisma
): Promise<Measure[]> =>
  client.measure.findMany({
    where: { sourceId },
    orderBy: { name: "asc" },
  });

/** One measure of a source; null when there is none. */
export const findById = async (
  sourceId: string,
  id: string
): Promise<MeasureRow | null> => {
  const row = await prisma.measure.findFirst({ where: { sourceId, id } });
  return row ? toRow(row) : null;
};

/** The principals allowed to change a source's measures besides the admins. */
export const listEditors = (sourceId: string): Promise<MeasureEditor[]> =>
  prisma.measureEditor.findMany({
    where: { sourceId },
    orderBy: [{ principalType: "asc" }, { createdAt: "asc" }],
  });

/** What a measure is stored as; `where` is the language's filter, stored as JSON. */
export interface MeasureData {
  tableId: string;
  name: string;
  description: string;
  formula: unknown;
  where: unknown | null;
  fixed: boolean;
  dateColumn: string | null;
}

/** Takes the transaction-scoped lock every change to a source's measures or their editors holds. */
export const lockSource = async (
  tx: Prisma.TransactionClient,
  sourceId: string
): Promise<void> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`zeteo:measures:${sourceId}`}, 0))`;
};

export const create = (
  sourceId: string,
  data: MeasureData,
  actorId: string,
  tx: Prisma.TransactionClient
): Promise<Measure> =>
  tx.measure.create({
    data: {
      sourceId,
      tableId: data.tableId,
      name: data.name,
      description: data.description,
      formula: data.formula as Prisma.InputJsonValue,
      ...(data.where !== null &&
        data.where !== undefined && {
          where: data.where as Prisma.InputJsonValue,
        }),
      fixed: data.fixed,
      dateColumn: data.dateColumn,
      createdBy: actorId,
      updatedBy: actorId,
    },
  });

export const update = (
  id: string,
  data: MeasureData,
  actorId: string,
  tx: Prisma.TransactionClient
): Promise<Measure> =>
  tx.measure.update({
    where: { id },
    data: {
      name: data.name,
      description: data.description,
      tableId: data.tableId,
      formula: data.formula as Prisma.InputJsonValue,
      where:
        data.where === null
          ? PrismaRuntime.DbNull
          : (data.where as Prisma.InputJsonValue),
      fixed: data.fixed,
      dateColumn: data.dateColumn,
      updatedBy: actorId,
    },
  });

export const remove = async (
  id: string,
  tx: Prisma.TransactionClient
): Promise<void> => {
  await tx.measure.delete({ where: { id } });
};

/** The source's editors as stored, through `tx`. */
export const listEditorsIn = (
  sourceId: string,
  tx: Prisma.TransactionClient
): Promise<MeasureEditor[]> =>
  tx.measureEditor.findMany({ where: { sourceId } });

export const removeEditor = async (
  sourceId: string,
  principal: { type: PrincipalType; id: string },
  tx: Prisma.TransactionClient
): Promise<void> => {
  await tx.measureEditor.delete({
    where: {
      sourceId_principalType_principalId: {
        sourceId,
        principalType: principal.type,
        principalId: principal.id,
      },
    },
  });
};

export const addEditors = async (
  sourceId: string,
  principals: { type: PrincipalType; id: string }[],
  actorId: string,
  tx: Prisma.TransactionClient
): Promise<void> => {
  await tx.measureEditor.createMany({
    data: principals.map((p) => ({
      sourceId,
      principalType: p.type,
      principalId: p.id,
      createdBy: actorId,
    })),
  });
};

/** The saved queries' JSON conditions for a use of a measure or a metric named `n`. */
const IN_METRICS = `$.metrics[*] ? (@ == $n)`;
const AS_MEASURE = `$.** ? (@.measure == $n)`;

/**
 * The saved queries of the source whose JSON uses the measure or metric
 * `name` (a measure anywhere as `{ measure }` or by name in a metric query's
 * `metrics`; a metric in `metrics`), and the dashboard panels showing one of
 * them, directly or through a saved panel.
 */
export const usedBy = async (
  sourceId: string,
  name: string,
  kind: "measure" | "metric"
): Promise<{ savedQueries: number; panels: number }> => {
  const asMeasure = kind === "measure";
  const [row] = await prisma.$queryRaw<
    { savedQueries: number; panels: number }[]
  >`
    WITH used AS (
      SELECT q."id" FROM "saved_queries"."saved_queries" q
       WHERE q."source_id" = ${sourceId}::uuid
         AND (
           jsonb_path_exists(
             q."query",
             ${IN_METRICS}::jsonpath,
             jsonb_build_object('n', ${name}::text)
           )
           OR (${asMeasure} AND jsonb_path_exists(
             q."query",
             ${AS_MEASURE}::jsonpath,
             jsonb_build_object('n', ${name}::text)
           ))
         )
    )
    SELECT
      (SELECT count(*)::int FROM used) AS "savedQueries",
      (SELECT count(*)::int FROM "dashboards"."dashboard_panels" p
        WHERE p."saved_query_id" IN (SELECT "id" FROM used)
           OR p."saved_panel_id" IN (
             SELECT sp."id" FROM "dashboards"."saved_panels" sp
              WHERE sp."saved_query_id" IN (SELECT "id" FROM used)
           )) AS "panels"`;
  return row ?? { savedQueries: 0, panels: 0 };
};
