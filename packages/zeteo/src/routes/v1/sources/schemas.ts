import { storedType } from "../../../sources/types.js";
import { defineList } from "../../../utils/cursor.js";
import { IdSchema } from "../../../utils/idSchema.js";
import { noNul } from "../../../utils/text.js";
import { z } from "zod";
import {
  enumFilter,
  flag,
  idFilter,
  textFilter,
} from "../../../utils/listFilters.js";

/** The database CHECK on `sources.slug`. */
export const SLUG_PATTERN = /^[a-z][a-z0-9-]{1,62}$/;

/**
 * A database schema name as Zeteo accepts it: 1 to 63 bytes (Postgres's limit),
 * no control characters, no leading or trailing whitespace. Names reach the
 * source only as bound parameters; this keeps stray input out of the catalogue.
 */
const SchemaNameSchema = z
  .string()
  .refine((name) => Buffer.byteLength(name) >= 1, {
    message: "A schema name cannot be empty",
  })
  .refine((name) => Buffer.byteLength(name) <= 63, {
    message: "A schema name is at most 63 bytes",
  })
  .refine((name) => !/\p{Cc}/u.test(name), {
    message: "A schema name has no control characters",
  })
  .refine((name) => name === name.trim(), {
    message: "A schema name has no leading or trailing whitespace",
  });

/** The fields a create sets and an update may change, other than `slug` and `type`. */
export const SourceFieldsShape = {
  name: noNul(z.string().trim().min(1).max(255)),
  /** What the source holds, for the people and the AI that query it; empty clears it. */
  description: noNul(z.string().trim().max(500)),
  // The adapter of the source's type validates the contents.
  settings: z.record(z.string(), z.unknown()),
  schemas: z
    .array(SchemaNameSchema)
    .min(1)
    .max(20)
    .refine((names) => new Set(names).size === names.length, {
      message: "Schema names must be unique",
    }),
  allowWritableLogin: z.boolean(),
  timeoutMs: z.number().int().min(1000).max(120_000),
  rowCap: z.number().int().min(1).max(50_000),
  maxJoins: z.number().int().min(1).max(8),
  exportEnabled: z.boolean(),
  exportRowCap: z.number().int().min(0).max(1_000_000),
  queryConcurrency: z.number().int().min(1).max(50),
  exportConcurrency: z.number().int().min(1).max(10),
};

const SlugSchema = z.string().regex(SLUG_PATTERN, {
  message:
    "A slug is lower case letters, digits and hyphens, starting with a letter, 2 to 63 characters",
});

export const CreateSourceSchema = z.strictObject({
  slug: SlugSchema,
  type: z.enum(["postgres", "azure-sql"]),
  name: SourceFieldsShape.name,
  description: SourceFieldsShape.description.optional(),
  settings: SourceFieldsShape.settings,
  schemas: SourceFieldsShape.schemas,
  allowWritableLogin: SourceFieldsShape.allowWritableLogin.optional(),
  timeoutMs: SourceFieldsShape.timeoutMs.optional(),
  rowCap: SourceFieldsShape.rowCap.optional(),
  maxJoins: SourceFieldsShape.maxJoins.optional(),
  exportEnabled: SourceFieldsShape.exportEnabled.optional(),
  exportRowCap: SourceFieldsShape.exportRowCap.optional(),
  queryConcurrency: SourceFieldsShape.queryConcurrency.optional(),
  exportConcurrency: SourceFieldsShape.exportConcurrency.optional(),
});

// An upload source's tables, as a staging is turned into them.

const NAME = /^[a-z][a-z0-9_]{0,62}$/;
const NAME_MESSAGE =
  "A name is a lowercase letter, then lowercase letters, digits or _, at most 63";

export const ColumnNameSchema = z
  .string()
  .regex(NAME, { message: NAME_MESSAGE });

/** A table's name: as a column's, and never containing `__load_`, the mark of a load in progress. */
export const TableNameSchema = ColumnNameSchema.refine(
  (name) => !name.includes("__load_"),
  { message: "A table name cannot contain __load_" }
);

export const UploadColumnTypeSchema = z.enum([
  "text",
  "number",
  "boolean",
  "date",
  "timestamp",
]);

export const ColumnCorrectionSchema = z.strictObject({
  index: z.number().int().min(0).max(1600),
  name: ColumnNameSchema.optional(),
  type: UploadColumnTypeSchema.optional(),
});

/** The 0-based header row, or null for none. */
export const HeaderRowSchema = z.number().int().min(0).nullable();

export const TableKeySchema = z.string().min(1).max(1024);

export const TableCorrectionSchema = z.strictObject({
  key: TableKeySchema,
  name: TableNameSchema.optional(),
  headerRow: HeaderRowSchema.optional(),
  columns: z.array(ColumnCorrectionSchema).max(1600).optional(),
});

export const TablesSchema = z.array(TableCorrectionSchema).min(1).max(100);

/** Minutes between a Sheets source's syncs. */
export const SyncIntervalSchema = z.number().int().min(15).max(1440);

/**
 * An upload source, made from the caller's staging (of a file or a
 * spreadsheet); `syncIntervalMinutes` is used once it has Sheets tables.
 */
export const CreateUploadSourceSchema = z.strictObject({
  type: z.literal("upload"),
  stagingId: IdSchema,
  name: SourceFieldsShape.name,
  description: SourceFieldsShape.description.optional(),
  slug: SlugSchema.optional(),
  tables: TablesSchema,
  syncIntervalMinutes: SyncIntervalSchema.optional(),
});

const TYPES = ["postgres", "azure-sql", "upload"] as const;

export const sourcesList = defineList({
  sortFields: {
    createdAt: "createdAt",
    updatedAt: "updatedAt",
    name: "name",
    slug: "slug",
  },
  defaultSort: "createdAt",
  defaultDir: "asc",
  total: true,
  filters: {
    type: enumFilter(TYPES, {
      toWhere: (condition) => ({
        type: Object.fromEntries(
          Object.entries(condition).map(([op, v]) => [
            op,
            Array.isArray(v) ? v.map(storedType) : storedType(v as never),
          ])
        ),
      }),
    }),
    ownerId: idFilter(),
    name: textFilter(["equals", "contains", "startsWith"]),
    slug: textFilter(["equals", "contains", "startsWith"]),
  },
});

export const ListSourcesQuerySchema = sourcesList.schema({
  /** A flag, not a field: only the sources the caller owns. */
  mine: flag(),
  includeArchived: flag(),
});
