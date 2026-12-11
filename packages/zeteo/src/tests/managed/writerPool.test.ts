// @module-tag int
// @module-tag platform
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { checkWriterRole, writerRoleName } from "../../managed/writerRole.js";
import { stopWriterPool, withWriter } from "../../managed/writerPool.js";
import { prisma } from "../../utils/db/prisma.js";
import { randomUUID } from "crypto";
import env from "../../env.js";

const schema = `zu_writertest_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
const asAdmin = (sql: string) => prisma.$executeRawUnsafe(sql);
const count = async (): Promise<number> => {
  const rows = await prisma.$queryRawUnsafe<Array<{ n: number }>>(
    `SELECT count(*)::int AS n FROM "${schema}"."t"`
  );
  return rows[0].n;
};

beforeAll(async () => {
  await asAdmin(`CREATE SCHEMA "${schema}"`);
  await asAdmin(`CREATE TABLE "${schema}"."t" (id int PRIMARY KEY)`);
  const role = `"${writerRoleName()}"`;
  await asAdmin(`GRANT USAGE ON SCHEMA "${schema}" TO ${role}`);
  await asAdmin(`GRANT SELECT, INSERT ON "${schema}"."t" TO ${role}`);
});

afterEach(() => asAdmin(`DELETE FROM "${schema}"."t"`));

afterAll(async () => {
  await stopWriterPool();
  await asAdmin(`DROP SCHEMA "${schema}" CASCADE`);
});

describe("withWriter", () => {
  it("commits what fn did when it returns", async () => {
    const result = await withWriter(async (client) => {
      await client.query(`INSERT INTO "${schema}"."t" VALUES (1)`);
      return "done";
    });
    expect(result).toBe("done");
    expect(await count()).toBe(1);
  });

  it("rolls back when fn throws, and rethrows", async () => {
    await expect(
      withWriter(async (client) => {
        await client.query(`INSERT INTO "${schema}"."t" VALUES (2)`);
        throw new Error("boom");
      })
    ).rejects.toThrow("boom");
    expect(await count()).toBe(0);
  });

  it("signs in as the writer role, which cannot read Zeteo's own schemas", async () => {
    const who = await withWriter(async (client) => {
      const { rows } = await client.query("SELECT current_user AS u");
      return rows[0].u;
    });
    expect(who).toBe(writerRoleName());
    await expect(
      withWriter((client) => client.query('SELECT 1 FROM "core"."core_outbox"'))
    ).rejects.toMatchObject({ code: "42501" });
  });
});

describe("checkWriterRole", () => {
  it("accepts the test database's writer", async () => {
    await expect(checkWriterRole()).resolves.toBeUndefined();
  });

  it("refuses the reader's login as the writer (the same role)", async () => {
    await expect(checkWriterRole(env.UPLOADS_READER_URL)).rejects.toThrow(
      /must not be the same role/
    );
  });
});
