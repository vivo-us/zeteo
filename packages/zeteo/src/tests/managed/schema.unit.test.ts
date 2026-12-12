// @module-tag unit
// @module-tag platform
import { describe, expect, it } from "vitest";
import {
  managedColumnChangeSchema,
  managedTableDefSchema,
  parseManagedColumnMeta,
} from "../../managed/schema.js";

const table = (columns: unknown[], extra: Record<string, unknown> = {}) => ({
  name: "deals",
  columns,
  ...extra,
});
const col = (extra: Record<string, unknown> = {}) => ({
  name: "status",
  type: "text",
  nullable: false,
  unique: false,
  ...extra,
});
const issuesOf = (input: unknown) => {
  const r = managedTableDefSchema.safeParse(input);
  return r.success ? [] : r.error.issues;
};

describe("managedTableDefSchema", () => {
  it("refuses a system column name", () => {
    for (const name of ["id", "created_at"]) {
      const issues = issuesOf(table([col({ name })]));
      expect(issues.map((i) => i.path.join("."))).toContain("columns.0.name");
    }
  });

  it("refuses enum on a non-text column", () => {
    const issues = issuesOf(table([col({ type: "number", enum: ["1"] })]));
    expect(issues.map((i) => i.path.join("."))).toContain("columns.0.enum");
  });

  it("refuses more than 500 enum values or one over 200 characters", () => {
    const many = Array.from({ length: 501 }, (_, i) => `v${i}`);
    expect(issuesOf(table([col({ enum: many })]))).not.toHaveLength(0);
    expect(
      issuesOf(table([col({ enum: ["x".repeat(201)] })]))
    ).not.toHaveLength(0);
    expect(issuesOf(table([col({ enum: ["x".repeat(200)] })]))).toHaveLength(0);
  });

  it("refuses keyStrategy identity on a text key", () => {
    const issues = issuesOf(
      table([col({ name: "code" })], {
        primaryKey: "code",
        keyStrategy: "identity",
      })
    );
    expect(issues).not.toHaveLength(0);
  });

  it("refuses uuid strategy on a number key", () => {
    const issues = issuesOf(
      table([col({ name: "n", type: "number" })], {
        primaryKey: "n",
        keyStrategy: "uuid",
      })
    );
    expect(issues).not.toHaveLength(0);
  });

  it("refuses a primaryKey naming no column", () => {
    const issues = issuesOf(table([col()], { primaryKey: "nope" }));
    expect(issues.map((i) => i.path.join("."))).toContain("primaryKey");
  });

  it("refuses default {now} on text and {uuid} on number", () => {
    expect(issuesOf(table([col({ default: { now: true } })]))).not.toHaveLength(
      0
    );
    expect(
      issuesOf(table([col({ type: "number", default: { uuid: true } })]))
    ).not.toHaveLength(0);
  });

  it("refuses a default not in the enum", () => {
    const issues = issuesOf(
      table([col({ enum: ["open", "won"], default: { value: "lost" } })])
    );
    expect(issues).not.toHaveLength(0);
  });

  it("accepts the spec's status example", () => {
    const r = managedTableDefSchema.safeParse(
      table([
        {
          name: "status",
          type: "text",
          nullable: false,
          unique: false,
          default: { value: "open" },
          enum: ["open", "won", "lost"],
          description: "Where the deal stands",
        },
      ])
    );
    expect(r.success).toBe(true);
  });
});

describe("NUL and description lengths", () => {
  const NUL = "a\u0000b";
  it("refuses NUL in an enum value, a string default and descriptions", () => {
    expect(issuesOf(table([col({ enum: [NUL] })]))).not.toEqual([]);
    expect(issuesOf(table([col({ default: { value: NUL } })]))).not.toEqual([]);
    expect(issuesOf(table([col({ description: NUL })]))).not.toEqual([]);
    expect(issuesOf(table([col()], { description: NUL }))).not.toEqual([]);
    for (const change of [
      { enum: [NUL] },
      { default: { value: NUL } },
      { description: NUL },
      { enumRenames: { [NUL]: "x" } },
      { enumRenames: { x: NUL } },
    ]) {
      expect(managedColumnChangeSchema.safeParse(change).success).toBe(false);
    }
  });

  it("takes descriptions up to 2,000 characters, as the catalogue does", () => {
    const at = "d".repeat(2000);
    expect(
      issuesOf(table([col({ description: at })], { description: at }))
    ).toEqual([]);
    expect(issuesOf(table([col({ description: `${at}d` })]))).not.toEqual([]);
  });
});

describe("managedColumnChangeSchema", () => {
  it("accepts nulls to clear a default and an enum, and renames", () => {
    expect(
      managedColumnChangeSchema.safeParse({
        default: null,
        enum: null,
        enumRenames: { a: "b" },
      }).success
    ).toBe(true);
  });
});

describe("parseManagedColumnMeta", () => {
  it("parses a stored meta", () => {
    const meta = {
      type: "uuid",
      unique: true,
      default: { uuid: true },
      enumValues: null,
      system: false,
    };
    expect(parseManagedColumnMeta(meta)).toEqual(meta);
  });
  it("throws on a malformed value", () => {
    expect(() => parseManagedColumnMeta({ type: "x" })).toThrow();
  });
});
