// @module-tag unit
// @module-tag platform
import type { ManagedTableDef } from "../../managed/types.js";
import { describe, expect, it } from "vitest";
import {
  createTableSql,
  grantRolesSql,
  addForeignKeySql,
  constraintName,
  setEnumSql,
  retypeColumnSql,
  renameTableSql,
  renameColumnSql,
  dropIdentitySql,
  setUniqueSql,
} from "../../managed/ddl.js";

const def = (over: Partial<ManagedTableDef> = {}): ManagedTableDef => ({
  name: "orders",
  columns: [{ name: "note", type: "text", nullable: true, unique: false }],
  ...over,
});

describe("managed DDL", () => {
  it("creates the system columns first, in order", () => {
    const [sql] = createTableSql("zu_x", def());
    const at = (s: string) => sql.indexOf(s);
    expect(at('"id" bigint')).toBeLessThan(
      at('"version" integer NOT NULL DEFAULT 1')
    );
    expect(at('"version"')).toBeLessThan(
      at('"created_at" timestamp with time zone NOT NULL DEFAULT now()')
    );
    expect(at('"created_at"')).toBeLessThan(
      at('"updated_at" timestamp with time zone NOT NULL DEFAULT now()')
    );
    expect(at('"updated_at"')).toBeLessThan(at('"note"'));
  });

  it("uses GENERATED ALWAYS AS IDENTITY for an identity key", () => {
    const [sql] = createTableSql("zu_x", def());
    expect(sql).toContain('"id" bigint GENERATED ALWAYS AS IDENTITY');
    expect(sql).toContain('PRIMARY KEY ("id")');
    const [other] = createTableSql(
      "zu_x",
      def({
        primaryKey: "code",
        keyStrategy: "supplied",
        columns: [
          { name: "code", type: "text", nullable: false, unique: false },
        ],
      })
    );
    expect(other).toContain(
      '"id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL CONSTRAINT "orders_id_key" UNIQUE'
    );
    expect(other).toContain('PRIMARY KEY ("code")');
  });

  it("a uuid column is text with a format CHECK and gen_random_uuid()::text default", () => {
    const [sql] = createTableSql(
      "zu_x",
      def({
        columns: [
          {
            name: "ref",
            type: "uuid",
            nullable: false,
            unique: false,
            default: { uuid: true },
          },
        ],
      })
    );
    expect(sql).toContain(
      '"ref" text NOT NULL DEFAULT gen_random_uuid()::text'
    );
    expect(sql).toContain('CONSTRAINT "orders_ref_uuid" CHECK');
    expect(sql).toContain(
      "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
    );
  });

  it("quotes a name containing a double quote", () => {
    const [sql] = createTableSql(
      "zu_x",
      def({
        name: 'a"b',
        columns: [{ name: 'c"d', type: "text", nullable: true, unique: true }],
      })
    );
    expect(sql).toContain('"zu_x"."a""b"');
    expect(sql).toContain('"c""d" text');
    expect(sql).toContain('UNIQUE ("c""d")');
  });

  it("escapes a single quote in an enum value and a default", () => {
    const [sql] = createTableSql(
      "zu_x",
      def({
        columns: [
          {
            name: "s",
            type: "text",
            nullable: false,
            unique: false,
            enum: ["it's", "b"],
            default: { value: "it's" },
          },
        ],
      })
    );
    expect(sql).toContain("DEFAULT E'it''s'");
    expect(sql).toContain("IN (E'it''s', E'b')");
    expect(setEnumSql("zu_x", "orders", "s", ["o'k"]).join(" ")).toContain(
      "E'o''k'"
    );
  });

  it("foreign keys are ON DELETE RESTRICT ON UPDATE RESTRICT", () => {
    const sql = addForeignKeySql(
      "zu_x",
      "orders",
      "cid",
      "customers",
      "id",
      "orders_customer"
    );
    expect(sql).toContain('CONSTRAINT "orders_customer_fk"');
    expect(sql).toContain("ON DELETE RESTRICT ON UPDATE RESTRICT");
    // Deferrable, so a write's own reference check answers first (hidden == missing).
    expect(sql).toContain("DEFERRABLE INITIALLY IMMEDIATE");
  });

  it("a constraint name over 63 bytes is truncated with a hash", () => {
    const long = constraintName("t".repeat(40), "c".repeat(40), "key");
    expect(Buffer.byteLength(long)).toBeLessThanOrEqual(63);
    expect(constraintName("t".repeat(40), "c".repeat(41), "key")).not.toBe(
      long
    );
    expect(constraintName("t", "c", "key")).toBe("t_c_key");
  });

  it("grants the writer only what it needs", () => {
    const sql = grantRolesSql("zu_x", "orders", "rd", "wr").join("\n");
    expect(sql).toContain('GRANT SELECT ON "zu_x"."orders" TO "rd"');
    expect(sql).toContain('GRANT USAGE ON SCHEMA "zu_x" TO "wr"');
    expect(sql).toContain(
      'GRANT SELECT, INSERT, UPDATE, DELETE ON "zu_x"."orders" TO "wr"'
    );
    expect(sql).not.toMatch(/TRUNCATE|REFERENCES|TRIGGER/);
  });

  it("retypes through the upload casts", () => {
    expect(
      retypeColumnSql("zu_x", "orders", "n", "number").join(" ")
    ).toContain("TYPE numeric USING");
  });

  it("rename carries the column's constraints and a later setEnum matches", () => {
    const sql = renameColumnSql("zu_x", "orders", "a", "b", {
      enum: true,
      unique: true,
      uuid: true,
    }).join("\n");
    expect(sql).toContain(
      'RENAME CONSTRAINT "orders_a_enum" TO "orders_b_enum"'
    );
    expect(sql).toContain('RENAME CONSTRAINT "orders_a_key" TO "orders_b_key"');
    expect(sql).toContain(
      'RENAME CONSTRAINT "orders_a_uuid" TO "orders_b_uuid"'
    );
    expect(setEnumSql("zu_x", "orders", "b", ["x"])[0]).toContain(
      '"orders_b_enum"'
    );
    expect(renameColumnSql("zu_x", "orders", "a", "b")).toHaveLength(1);
  });

  it("retyping away from uuid drops the uuid check", () => {
    const sql = retypeColumnSql("zu_x", "orders", "u", "text", "uuid");
    expect(sql[0]).toContain('DROP CONSTRAINT "orders_u_uuid"');
    expect(
      retypeColumnSql("zu_x", "orders", "t", "uuid", "text").join(" ")
    ).toContain("ADD CONSTRAINT");
  });

  it("honours the key strategy on a named key", () => {
    const make = (
      keyStrategy: "identity" | "uuid" | "supplied",
      type: "number" | "uuid" | "text"
    ) =>
      createTableSql(
        "zu_x",
        def({
          primaryKey: "k",
          keyStrategy,
          columns: [{ name: "k", type, nullable: false, unique: false }],
        })
      )[0];
    expect(make("identity", "number")).toContain(
      '"k" bigint GENERATED ALWAYS AS IDENTITY NOT NULL'
    );
    expect(make("uuid", "uuid")).toContain(
      '"k" text NOT NULL DEFAULT gen_random_uuid()::text'
    );
    expect(make("supplied", "text")).toContain('"k" text NOT NULL,');
    expect(make("supplied", "text")).not.toContain('"k" text NOT NULL DEFAULT');
    expect(
      grantRolesSql("zu_x", "orders", "rd", "wr", "k").join("\n")
    ).toContain("'k'");
  });
});

describe("keyed tables and key moves", () => {
  it("names the unique constraint of id on a keyed table, so a rename of a long name finds it", () => {
    const name = "t".repeat(60);
    const sql = createTableSql(
      "zu_x",
      def({
        name,
        primaryKey: "k",
        keyStrategy: "supplied",
        columns: [{ name: "k", type: "text", nullable: false, unique: false }],
      })
    )[0]!;
    const unique = constraintName(name, "id", "key");
    expect(sql).toContain(`CONSTRAINT "${unique}" UNIQUE`);
    expect(
      renameTableSql("zu_x", name, "short", {
        columns: [{ name: "id", has: { unique: true } }],
      })
    ).toContain(
      `ALTER TABLE "zu_x"."short" RENAME CONSTRAINT "${unique}" TO "short_id_key"`
    );
  });

  it("dropping a unique constraint tolerates its absence", () => {
    expect(setUniqueSql("zu_x", "t", "c", false)[0]).toContain(
      'DROP CONSTRAINT IF EXISTS "t_c_key"'
    );
  });

  it("an identity column loses its generator and becomes numeric", () => {
    expect(dropIdentitySql("zu_x", "t", "n")).toEqual([
      'ALTER TABLE "zu_x"."t" ALTER COLUMN "n" DROP IDENTITY',
      'ALTER TABLE "zu_x"."t" ALTER COLUMN "n" TYPE numeric',
    ]);
  });
});

describe("renameTableSql and the text retype", () => {
  it("renames the table and each constraint named after it", () => {
    const sql = renameTableSql("zu_x", "deals", "opps", {
      columns: [
        { name: "t", has: { unique: true, enum: true } },
        { name: "u", has: { uuid: true } },
      ],
    });
    expect(sql[0]).toBe('ALTER TABLE "zu_x"."deals" RENAME TO "opps"');
    expect(sql.slice(1).join("\n")).toContain(
      'RENAME CONSTRAINT "deals_pkey" TO "opps_pkey"'
    );
    expect(sql).toContain(
      'ALTER TABLE "zu_x"."opps" RENAME CONSTRAINT "deals_t_enum" TO "opps_t_enum"'
    );
    expect(sql).toContain(
      'ALTER TABLE "zu_x"."opps" RENAME CONSTRAINT "deals_u_uuid" TO "opps_u_uuid"'
    );
    expect(sql).toHaveLength(5);
  });

  it("a retype to text is a plain cast that keeps empty strings", () => {
    const sql = retypeColumnSql("zu_x", "t", "c", "text", "number").join(" ");
    expect(sql).toContain('TYPE text USING "c"::text');
    expect(sql).not.toContain("NULLIF");
  });
});
