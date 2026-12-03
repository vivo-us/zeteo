// @module-tag unit
// @module-tag platform
import { readdirSync, readFileSync } from "fs";
import { describe, expect, it } from "vitest";
import { fileURLToPath } from "url";
import path from "path";

// Postgres is reached through `db` (utils/db/) and transactions open through
// `withTransaction` (utils/transaction.ts), standards 5.4 and 5.8. The
// `Prisma` namespace stays usable for types and its error classes, and the
// generated client's enums for their values.
const SRC = fileURLToPath(new URL("../..", import.meta.url));

const GENERATED_MODULE = /prisma\/generated\/client\/index\.js$/;
const IMPORT =
  /(?:import|export)\s+(type\s+)?\{([^}]*)\}\s+from\s+"([^"]+)"|import\s+(type\s+)?\*\s+as\s+\w+\s+from\s+"([^"]+)"/g;

const MODEL_OPS =
  "findUnique|findUniqueOrThrow|findFirst|findFirstOrThrow|findMany|create|createMany|createManyAndReturn|update|updateMany|updateManyAndReturn|upsert|delete|deleteMany|count|aggregate|groupBy";
const CALL = new RegExp(
  [
    String.raw`\.\$transaction\(`,
    String.raw`\$queryRaw`,
    String.raw`\$executeRaw`,
    String.raw`\bPrisma\.(sql|join|raw)\b`,
    String.raw`\b(tx|prisma|client)\.[a-z]\w*\.(${MODEL_OPS})\(`,
    String.raw`\bprisma\.\$\w+`,
  ].join("|")
);

/** The names a statement imports as values, `type` specifiers left out. */
const valueNames = (specifiers: string): string[] =>
  specifiers
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s !== "" && !s.startsWith("type "))
    .map((s) => s.split(/\s+as\s+/)[0]);

/** Why `file`'s text reaches Prisma itself, one line each; empty if it doesn't. */
const violations = (file: string, text: string): string[] => {
  const found: string[] = [];
  for (const m of text.matchAll(IMPORT)) {
    const typeOnly = Boolean(m[1] ?? m[4]);
    const from = m[3] ?? m[5];
    if (typeOnly) continue;
    const resolved = path.posix.join(path.posix.dirname(file), from);
    const names = m[2] === undefined ? ["*"] : valueNames(m[2]);
    const reachesClient = (
      resolved === "utils/db/prisma.js"
        ? names.filter((n) => n !== "Prisma")
        : []
    ).concat(
      GENERATED_MODULE.test(from)
        ? names.filter((n) => n === "PrismaClient" || n === "*")
        : []
    );
    if (reachesClient.length > 0) {
      const line = text.slice(0, m.index).split("\n").length;
      found.push(`${file}:${line} imports ${reachesClient.join(", ")}`);
    }
  }
  text.split("\n").forEach((line, i) => {
    if (/^\s*(\/\/|\/?\*)/.test(line)) return;
    const match = CALL.exec(line);
    if (match) found.push(`${file}:${i + 1} ${match[0]}`);
  });
  return found;
};

const files = readdirSync(SRC, { recursive: true, encoding: "utf8" })
  .map((f) => f.split(path.sep).join("/"))
  .filter(
    (f) =>
      f.endsWith(".ts") &&
      !f.startsWith("tests/") &&
      !f.startsWith("utils/db/") &&
      f !== "utils/transaction.ts"
  );

describe("the db boundary", () => {
  it("finds the source files", () => {
    expect(files.length).toBeGreaterThan(100);
  });

  it.each([
    'import { prisma } from "../utils/db/prisma.js";',
    'import { prisma, type Prisma } from "./db/prisma.js";',
    'import { withStatementTimeout } from "./db/prisma.js";',
    'import { PrismaClient } from "../../prisma/generated/client/index.js";',
    "await db.$transaction(async (tx) => {",
    "await prisma.$transaction(async (tx) => {",
    "await tx.$queryRaw`SELECT 1`;",
    "await tx.$executeRawUnsafe(sql);",
    "const where = Prisma.sql`id = ${id}`;",
    "await tx.user.findMany({ where });",
    "await tx.oAuthClient.update({ where, data });",
    "await client.bucket.findFirst({ where });",
    "await prisma.user.findFirst({ where });",
    "await prisma.$disconnect();",
    'export { prisma } from "./db/prisma.js";',
  ])("catches %j", (code) => {
    expect(violations("utils/example.ts", code)).not.toEqual([]);
  });

  it.each([
    'import type { Prisma } from "../utils/db/prisma.js";',
    'import { type Prisma } from "./db/prisma.js";',
    'import { Prisma } from "../../prisma/generated/client/index.js";',
    'import { UserType } from "../../prisma/generated/client/index.js";',
    'import { prisma } from "./prisma.js";',
    "if (err instanceof Prisma.PrismaClientKnownRequestError) throw err;",
    "await withTransaction(async (tx) => {",
    "await db.users.update(id, data, tx);",
    "const tx = await lockForWrite(req, id);",
  ])("ignores %j", (code) => {
    expect(violations("utils/example.ts", code)).toEqual([]);
  });

  it("no file outside utils/db reaches Prisma", () => {
    const found = files.flatMap((f) =>
      violations(f, readFileSync(path.join(SRC, f), "utf8"))
    );
    expect(found).toEqual([]);
  });
});
