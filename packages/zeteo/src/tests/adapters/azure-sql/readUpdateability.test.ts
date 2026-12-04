// @module-tag int
// @module-tag platform
import { azureSqlAdapter } from "../../../adapters/azure-sql/index.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SourceConnection } from "../../../adapters/types.js";
import {
  asMssqlAdmin,
  MSSQL_FIXTURE_LOGINS,
  mssqlFixtureSettings,
  mssqlFixtureTarget,
  quoteMssqlIdent as q,
  quoteMssqlLiteral as lit,
} from "../../support/mssqlFixture.js";

// A read scale-out replica answers Updateability READ_ONLY. Azure's replica
// cannot run here, so a database of this file's own is set READ_ONLY: the
// login check and everything a refresh reads must find the same on it.
const DATABASE = "zeteo_read_only_check";
const options = { connectTimeoutMs: 5000, poolSize: 1, queryTimeoutMs: 10_000 };
const open: SourceConnection[] = [];

const dropDatabase = `
  IF DB_ID(${lit(DATABASE)}) IS NOT NULL
  BEGIN
    ALTER DATABASE ${q(DATABASE)} SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
    DROP DATABASE ${q(DATABASE)};
  END`;

const { ro, rw } = MSSQL_FIXTURE_LOGINS;

const connectAs = async (login: "ro" | "rw") => {
  const connection = await azureSqlAdapter.connect(
    mssqlFixtureSettings(login, {
      database: DATABASE,
      applicationIntent: "read-only",
    }),
    await mssqlFixtureTarget(),
    options
  );
  open.push(connection);
  return connection;
};

/** What the login check and a refresh read, as each login. */
const inspect = async () => {
  const reader = await connectAs("ro");
  const writer = await connectAs("rw");
  return {
    readerFindings: await reader.checkLogin(),
    writerFindings: await writer.checkLogin(),
    schema: await reader.readSchema(["sales"]),
    rowCounts: await reader.readRowCounts(["sales"]),
    updateability: await reader.readUpdateability?.(),
  };
};

const closeAll = async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
};

beforeAll(async () => {
  await asMssqlAdmin(
    [dropDatabase, `CREATE DATABASE ${q(DATABASE)}`],
    "master"
  );
  await asMssqlAdmin(
    [
      `CREATE USER ${q(ro.user)} FOR LOGIN ${q(ro.user)}`,
      `CREATE USER ${q(rw.user)} FOR LOGIN ${q(rw.user)}`,
      `ALTER ROLE db_datareader ADD MEMBER ${q(ro.user)}`,
      `ALTER ROLE db_datareader ADD MEMBER ${q(rw.user)}`,
      "CREATE SCHEMA sales",
      `CREATE TABLE sales.customers (id int PRIMARY KEY, name nvarchar(100) NOT NULL)`,
      `CREATE TABLE sales.orders (
         id int PRIMARY KEY,
         customer_id int NOT NULL REFERENCES sales.customers (id),
         amount decimal(12, 2) NOT NULL)`,
      `CREATE VIEW sales.big_orders AS SELECT id, amount FROM sales.orders WHERE amount > 100`,
      `INSERT INTO sales.customers VALUES (1, N'Ada'), (2, N'Grace')`,
      `INSERT INTO sales.orders VALUES (1, 1, 50.00), (2, 1, 250.50), (3, 2, 120.00)`,
      `GRANT INSERT, UPDATE ON sales.orders TO ${q(rw.user)}`,
    ],
    DATABASE
  );
});

afterAll(async () => {
  await closeAll();
  await asMssqlAdmin([dropDatabase], "master");
});

describe("azure-sql on a READ_ONLY database", () => {
  it("finds the same login rights and reads the same catalogue as on the database when it took writes", async () => {
    const writable = await inspect();
    await closeAll();
    await asMssqlAdmin(
      [`ALTER DATABASE ${q(DATABASE)} SET READ_ONLY WITH ROLLBACK IMMEDIATE`],
      "master"
    );
    const readOnly = await inspect();

    expect(writable.updateability).toBe("read_write");
    expect(readOnly.updateability).toBe("read_only");

    expect(writable.readerFindings).toEqual([]);
    expect(writable.writerFindings.map((f) => f.code)).toEqual([
      "can_write_tables",
    ]);
    expect(readOnly.readerFindings).toEqual(writable.readerFindings);
    expect(readOnly.writerFindings).toEqual(writable.writerFindings);

    expect(readOnly.schema.tables.map((t) => t.name).sort()).toEqual([
      "big_orders",
      "customers",
      "orders",
    ]);
    expect(readOnly.schema.foreignKeys).toHaveLength(1);
    expect(readOnly.schema).toEqual(writable.schema);
    expect(readOnly.rowCounts).toEqual(writable.rowCounts);
  });
});
