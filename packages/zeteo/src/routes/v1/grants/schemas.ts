import { enumFilter, idFilter } from "../../../utils/listFilters.js";
import type { GrantAccess } from "../../../grants/service.js";
import type { RuleFilter } from "../../../row-rules/types.js";
import { IdSchema } from "../../../utils/idSchema.js";
import { defineList } from "../../../utils/cursor.js";
import { noNul } from "../../../utils/text.js";
import { z } from "zod";
import {
  RowAccessSchema,
  RowRuleInputSchema,
} from "../../../row-rules/schema.js";

export const PrincipalTypeSchema = z.enum(["user", "group"]);

/** 1 to 500 distinct column ids. */
const ColumnIdsSchema = z
  .array(IdSchema)
  .min(1)
  .max(500)
  .refine((ids) => new Set(ids).size === ids.length, {
    message: "columnIds must be distinct",
  });

/** The columns a grant covers: all of them, or a list. A create adds the principal and table to either. */
export const GrantColumnsShape = {
  all: { allColumns: z.literal(true) },
  list: { allColumns: z.literal(false), columnIds: ColumnIdsSchema },
};

/**
 * A grant's rows: `rowAccess`, and with `rule` (only) its `rowRule` and
 * optional `rowRuleDescription`. A null rule, and a null or blank
 * description, are taken as not given.
 */
export const GrantRowsShape = {
  rowAccess: RowAccessSchema.default("unlimited_default"),
  rowRule: RowRuleInputSchema.nullish().transform((v) => v ?? undefined),
  rowRuleDescription: noNul(z.string().trim().max(200))
    .nullish()
    .transform((v) => (v ? v : undefined)),
};

/** Whether the grant may write the table's rows (a managed table's, every column). */
export const CanWriteShape = { canWrite: z.boolean().default(false) };

type RowsBody = {
  canWrite: boolean;
  rowAccess: z.infer<typeof RowAccessSchema>;
  rowRule?: unknown;
  rowRuleDescription?: string;
};

/** `rowRule` is given exactly when `rowAccess` is `rule`, and a description only with a rule. */
export const checkRows = (body: RowsBody, ctx: z.RefinementCtx) => {
  const rule = body.rowAccess === "rule";
  if (rule && body.rowRule === undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["rowRule"],
      message: 'rowRule is required when rowAccess is "rule"',
    });
  }
  if (!rule && body.rowRule !== undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["rowRule"],
      message: 'rowRule is only for rowAccess "rule"',
    });
  }
  if (!rule && body.rowRuleDescription !== undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["rowRuleDescription"],
      message: 'rowRuleDescription is only for rowAccess "rule"',
    });
  }
};

/** The service's columns and rows from a checked create or replace body. */
export const accessOf = (
  body: RowsBody &
    ({ allColumns: true } | { allColumns: false; columnIds: string[] })
): GrantAccess => ({
  canWrite: body.canWrite,
  columns: body.allColumns
    ? { allColumns: true }
    : { allColumns: false, columnIds: body.columnIds },
  rows:
    body.rowAccess === "rule"
      ? {
          access: "rule",
          rule: body.rowRule as RuleFilter,
          description: body.rowRuleDescription,
        }
      : { access: body.rowAccess },
});

const CreateShape = {
  principalType: PrincipalTypeSchema,
  principalId: IdSchema,
  tableId: IdSchema,
};

export const CreateGrantSchema = z
  .discriminatedUnion("allColumns", [
    z.strictObject({
      ...CreateShape,
      ...GrantColumnsShape.all,
      ...GrantRowsShape,
      ...CanWriteShape,
    }),
    z.strictObject({
      ...CreateShape,
      ...GrantColumnsShape.list,
      ...GrantRowsShape,
      ...CanWriteShape,
    }),
  ])
  .superRefine(checkRows);

/** Ids are time-ordered, so `createdAt` sorts by id. */
export const grantsList = defineList({
  sortFields: { createdAt: "id", updatedAt: "updatedAt" },
  defaultSort: "createdAt",
  defaultDir: "asc",
  total: true,
  filters: {
    principalType: enumFilter(["user", "group"]),
    principalId: idFilter(),
    tableId: idFilter(),
    sourceId: idFilter({
      toWhere: (condition) => ({ table: { sourceId: condition } }),
    }),
  },
});

export const ListGrantsQuerySchema = grantsList.schema();
