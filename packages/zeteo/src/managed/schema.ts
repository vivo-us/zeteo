import type { ColumnDefault, ManagedColumnMeta, ManagedType } from "./types.js";
import { DESCRIPTION_MAX, noNul } from "../utils/text.js";
import { checkTableName } from "../uploads/loading.js";
import { SYSTEM_COLUMNS } from "./types.js";
import { z } from "zod";

export const MAX_ENUM_VALUES = 500;
export const MAX_ENUM_VALUE_LENGTH = 200;

const MANAGED_TYPES = [
  "text",
  "number",
  "boolean",
  "date",
  "timestamp",
  "uuid",
] as const satisfies readonly ManagedType[];

const managedTypeSchema = z.enum(MANAGED_TYPES);
const keyStrategySchema = z.enum(["identity", "uuid", "supplied"]);
const KEY_TYPES: readonly ManagedType[] = ["text", "number", "uuid"];

const defaultSchema = z.union([
  z
    .object({ value: z.union([noNul(z.string()), z.number(), z.boolean()]) })
    .strict(),
  z.object({ now: z.literal(true) }).strict(),
  z.object({ uuid: z.literal(true) }).strict(),
]);

const enumSchema = z
  .array(noNul(z.string().min(1).max(MAX_ENUM_VALUE_LENGTH)))
  .min(1)
  .max(MAX_ENUM_VALUES);

const descriptionSchema = noNul(z.string().max(DESCRIPTION_MAX));

/** A table or column name by the upload rules, as a Zod issue rather than a thrown error. */
const nameSchema = z.string().superRefine((name, ctx) => {
  try {
    checkTableName(name, "name");
  } catch (err) {
    ctx.addIssue({
      code: "custom",
      message: err instanceof Error ? err.message : "Invalid name",
    });
  }
});

/** A table name by the upload rules. */
export const tableNameSchema = nameSchema;

const columnNameSchema = nameSchema.superRefine((name, ctx) => {
  if ((SYSTEM_COLUMNS as readonly string[]).includes(name)) {
    ctx.addIssue({
      code: "custom",
      message: `${name} is a system column and cannot be defined`,
    });
  }
});

const literalFits = (
  type: ManagedType,
  value: string | number | boolean
): boolean => {
  switch (type) {
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "boolean":
      return typeof value === "boolean";
    default:
      return typeof value === "string";
  }
};

/** The checks that tie a column's default and enum to its type. */
const checkTypeRules = (
  col: {
    type: ManagedType;
    default?: ColumnDefault | null;
    enum?: string[] | null;
  },
  ctx: z.RefinementCtx
) => {
  if (col.enum && col.type !== "text") {
    ctx.addIssue({
      code: "custom",
      path: ["enum"],
      message: "An enum is only for a text column",
    });
  }
  const d = col.default;
  if (!d) return;
  if ("now" in d && col.type !== "date" && col.type !== "timestamp") {
    ctx.addIssue({
      code: "custom",
      path: ["default"],
      message: "A now default is only for a date or timestamp column",
    });
  }
  if ("uuid" in d && col.type !== "uuid") {
    ctx.addIssue({
      code: "custom",
      path: ["default"],
      message: "A uuid default is only for a uuid column",
    });
  }
  if ("value" in d) {
    if (!literalFits(col.type, d.value)) {
      ctx.addIssue({
        code: "custom",
        path: ["default"],
        message: `The default value does not fit a ${col.type} column`,
      });
    } else if (col.enum && !col.enum.includes(String(d.value))) {
      ctx.addIssue({
        code: "custom",
        path: ["default"],
        message: "The default must be one of the enum values",
      });
    }
  }
};

export const managedColumnDefSchema = z
  .object({
    name: columnNameSchema,
    type: managedTypeSchema,
    nullable: z.boolean(),
    unique: z.boolean(),
    default: defaultSchema.optional(),
    enum: enumSchema.optional(),
    description: descriptionSchema.optional(),
  })
  .strict()
  .superRefine(checkTypeRules);

export const managedColumnChangeSchema = z
  .object({
    name: columnNameSchema.optional(),
    type: managedTypeSchema.optional(),
    nullable: z.boolean().optional(),
    unique: z.boolean().optional(),
    default: defaultSchema.nullable().optional(),
    enum: enumSchema.nullable().optional(),
    enumRenames: z.record(noNul(z.string()), noNul(z.string())).optional(),
    description: descriptionSchema.optional(),
  })
  .strict();

export type ManagedColumnChange = z.infer<typeof managedColumnChangeSchema>;

export const managedTableDefSchema = z
  .object({
    name: nameSchema,
    description: descriptionSchema.optional(),
    primaryKey: z.string().optional(),
    keyStrategy: keyStrategySchema.optional(),
    columns: z.array(managedColumnDefSchema),
  })
  .strict()
  .superRefine((table, ctx) => {
    const seen = new Set<string>();
    table.columns.forEach((c, i) => {
      if (seen.has(c.name)) {
        ctx.addIssue({
          code: "custom",
          path: ["columns", i, "name"],
          message: `Column ${c.name} is defined twice`,
        });
      }
      seen.add(c.name);
    });
    if (table.keyStrategy && !table.primaryKey) {
      ctx.addIssue({
        code: "custom",
        path: ["keyStrategy"],
        message: "keyStrategy needs a primaryKey",
      });
    }
    if (!table.primaryKey) return;
    const key = table.columns.find((c) => c.name === table.primaryKey);
    if (!key) {
      ctx.addIssue({
        code: "custom",
        path: ["primaryKey"],
        message: "primaryKey must name one of the columns",
      });
      return;
    }
    if (!KEY_TYPES.includes(key.type)) {
      ctx.addIssue({
        code: "custom",
        path: ["primaryKey"],
        message: "A primary key is a text, number or uuid column",
      });
    }
    if (table.keyStrategy === "identity" && key.type !== "number") {
      ctx.addIssue({
        code: "custom",
        path: ["keyStrategy"],
        message: "identity is only for a number key",
      });
    }
    if (table.keyStrategy === "uuid" && key.type !== "uuid") {
      ctx.addIssue({
        code: "custom",
        path: ["keyStrategy"],
        message: "uuid is only for a uuid key",
      });
    }
  });

const metaSchema = z.object({
  type: managedTypeSchema,
  unique: z.boolean(),
  default: defaultSchema.nullable(),
  enumValues: z.array(z.string()).nullable(),
  system: z.boolean(),
});

/** A column's stored managed definition; throws when it is not one (only Zeteo writes it). */
export const parseManagedColumnMeta = (json: unknown): ManagedColumnMeta =>
  metaSchema.parse(json);

const mergedColumnSchema = z
  .object({
    type: managedTypeSchema,
    default: z.unknown().nullable(),
    enum: z.array(z.string()).nullable(),
  })
  .superRefine((col, ctx) =>
    checkTypeRules(
      {
        type: col.type,
        default: col.default as ColumnDefault | null,
        enum: col.enum,
      },
      ctx
    )
  );

/**
 * The cross-field problems of a column as a change leaves it (the stored
 * definition with the change applied), as the checks of a new definition find
 * them: an enum on a number column, a default outside the enum.
 */
export const mergedColumnProblems = (col: {
  type: ManagedType;
  default: ColumnDefault | null;
  enum: string[] | null;
}): { path: string; message: string }[] => {
  const parsed = mergedColumnSchema.safeParse(col);
  if (parsed.success) return [];
  return parsed.error.issues.map((i) => ({
    path: i.path.join("."),
    message: i.message,
  }));
};
