// @module-tag unit
// @module-tag platform
import type { CatalogTable } from "../../uploads/mergedViews.js";
import { mapPgError } from "../../managed/pgErrors.js";
import { constraintName } from "../../managed/ddl.js";
import { describe, expect, it } from "vitest";

const col = (name: string, isPrimaryKey = false) => ({ name, isPrimaryKey });
const table = {
  name: "orders",
  columns: [
    col("id", true),
    col("sku"),
    col("status"),
    col("customer_id"),
    col("ref"),
  ],
} as unknown as CatalogTable;

const pg = (fields: Record<string, unknown>) =>
  Object.assign(new Error("secret database text: password=hunter2"), fields);

describe("mapPgError", () => {
  it("maps a unique violation to its column by constraint name", () => {
    const e = mapPgError(
      pg({ code: "23505", constraint: constraintName("orders", "sku", "key") }),
      table
    )!;
    expect(e.statusCode).toBe(409);
    expect(e.code).toBe("unique_violation");
    expect(e.details).toEqual({ column: "sku" });
  });

  it("maps the primary key's to its column", () => {
    const e = mapPgError(
      pg({ code: "23505", constraint: constraintName("orders", null, "pkey") }),
      table
    )!;
    expect(e.details).toEqual({ column: "id" });
  });

  it("falls back to the column in the detail, if the table has it", () => {
    const e = mapPgError(
      pg({
        code: "23505",
        constraint: "x",
        detail: "Key (ref)=(1) already exists.",
      }),
      table
    )!;
    expect(e.details).toEqual({ column: "ref" });
    const f = mapPgError(
      pg({
        code: "23505",
        constraint: "x",
        detail: "Key (zzz)=(1) already exists.",
      }),
      table
    )!;
    expect(f.details).toBeUndefined();
  });

  it("maps a foreign key violation by operation", () => {
    const w = mapPgError(
      pg({
        code: "23503",
        detail: 'Key (customer_id)=(5) is not present in table "c".',
      }),
      table
    )!;
    expect(w.statusCode).toBe(422);
    expect(w.code).toBe("reference_not_found");
    expect(w.details).toEqual({ column: "customer_id" });
    const d = mapPgError(pg({ code: "23503" }), table, "delete")!;
    expect(d.statusCode).toBe(409);
    expect(d.code).toBe("row_referenced");
  });

  it("maps a deferred foreign key failing at COMMIT to reference_not_found without a column", () => {
    const e = mapPgError(
      pg({
        code: "23503",
        detail: 'Key (customer_id)=(5) is not present in table "c".',
      }),
      table,
      "write",
      { atCommit: true }
    )!;
    expect(e.code).toBe("reference_not_found");
    expect(e.details).toBeUndefined();
  });

  it("maps an update of a value a foreign key into the table uses to row_referenced", () => {
    const into = constraintName("rel-1", null, "fk");
    const e = mapPgError(
      pg({
        code: "23503",
        constraint: into,
        detail: 'Key (ref)=(a) is still referenced from table "lines".',
      }),
      table,
      "write",
      { incoming: new Set([into]) }
    )!;
    expect(e.statusCode).toBe(409);
    expect(e.code).toBe("row_referenced");
  });

  it("maps a RESTRICT violation (23001) to row_referenced", () => {
    for (const op of ["write", "delete"] as const) {
      expect(mapPgError(pg({ code: "23001" }), table, op)!.code).toBe(
        "row_referenced"
      );
    }
  });

  it("maps a not-null violation", () => {
    const e = mapPgError(pg({ code: "23502", column: "sku" }), table)!;
    expect(e.statusCode).toBe(422);
    expect(e.code).toBe("required_column");
    expect(e.details).toEqual({ column: "sku" });
  });

  it("maps an enum check", () => {
    const e = mapPgError(
      pg({
        code: "23514",
        constraint: constraintName("orders", "status", "enum"),
      }),
      table
    )!;
    expect(e.statusCode).toBe(422);
    expect(e.code).toBe("enum_violation");
    expect(e.details).toEqual({ column: "status" });
  });

  it("maps lock timeout and cancel to a busy source", () => {
    for (const code of ["55P03", "57014"]) {
      const e = mapPgError(pg({ code }), table)!;
      expect(e.statusCode).toBe(503);
      expect(e.code).toBe("upload_source_busy");
    }
  });

  it("finds the error under a cause", () => {
    const e = mapPgError(
      new Error("wrapped", { cause: pg({ code: "23502", column: "sku" }) }),
      table
    )!;
    expect(e.code).toBe("required_column");
  });

  it("is undefined for an unknown SQLSTATE or a non-database error, and never carries database text", () => {
    expect(mapPgError(pg({ code: "42P01" }), table)).toBeUndefined();
    expect(mapPgError(new Error("x"), table)).toBeUndefined();
    for (const code of ["23505", "23503", "23502"]) {
      const e = mapPgError(pg({ code, detail: "password=hunter2" }), table)!;
      expect(JSON.stringify([e.message, e.details])).not.toMatch(/hunter2/);
    }
  });
});
