// @module-tag int
// @module-tag platform
import { grantsReadToken, grantsWriteToken } from "../../../support/grants.js";
import { newManagedTable, callerOf } from "../../../support/managed.js";
import { removeUploadSourcesOf } from "../../../support/uploads.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startV1Routes } from "../../../support/v1App.js";
import { prisma } from "../../../../utils/db/prisma.js";
import { fetchJson } from "../../../support/http.js";
import { randomUUID } from "crypto";

const ownerId = randomUUID();
const owner = callerOf(ownerId);

describe("write grants", () => {
  let app: Awaited<ReturnType<typeof startV1Routes>>;
  let writeTok: string;
  let readTok: string;
  let tableId: string;
  let regionId: string;
  let seedId: string;

  const grants = (method: string, path: string, body?: unknown) =>
    fetchJson(method, `${app.url}/v1/grants${path}`, writeTok, body);
  const create = (overrides: Record<string, unknown> = {}, table = tableId) =>
    grants("POST", "", {
      principalType: "user",
      principalId: randomUUID(),
      tableId: table,
      allColumns: true,
      ...overrides,
    });
  const effective = (userId: string) =>
    fetchJson(
      "GET",
      `${app.url}/v1/grants/effective?userId=${userId}&tableId=${tableId}`,
      readTok
    );

  beforeAll(async () => {
    app = await startV1Routes();
    writeTok = await grantsWriteToken();
    readTok = await grantsReadToken();
    const made = await newManagedTable(owner, {
      name: "sales",
      columns: [
        { name: "region", type: "text", nullable: true, unique: false },
      ],
    });
    tableId = made.tableId;
    regionId = (
      await prisma.sourceColumn.findFirstOrThrow({
        where: { tableId, name: "region" },
      })
    ).id;
    seedId = (
      await prisma.sourceTable.findFirstOrThrow({
        where: { sourceId: made.sourceId, name: "seed" },
      })
    ).id;
  });
  afterAll(async () => {
    await removeUploadSourcesOf([ownerId]);
    await app.close();
  });

  it("defaults canWrite to false and stores true on a managed table", async () => {
    const plain = await create();
    expect(plain.status).toBe(201);
    expect(plain.body.canWrite).toBe(false);
    const writer = await create({ canWrite: true });
    expect(writer.status).toBe(201);
    expect(writer.body.canWrite).toBe(true);
    const read = await grants("GET", `/${writer.body.id}`);
    expect(read.body.canWrite).toBe(true);
  });

  it("refuses canWrite without allColumns as 422 write_grant_needs_all_columns", async () => {
    const res = await create({
      canWrite: true,
      allColumns: false,
      columnIds: [regionId],
    });
    expect(res.status).toBe(422);
    expect(res.body.error).toBe("write_grant_needs_all_columns");
  });

  it("refuses canWrite on a table that is not managed as 422 table_not_writable", async () => {
    const res = await create({ canWrite: true }, seedId);
    expect(res.status).toBe(422);
    expect(res.body.error).toBe("table_not_writable");
  });

  it("replaces canWrite, and refuses narrowing a write grant to columns", async () => {
    const made = await create();
    const on = await grants("PUT", `/${made.body.id}`, {
      allColumns: true,
      rowAccess: "unlimited_default",
      canWrite: true,
    });
    expect(on.status).toBe(200);
    expect(on.body.canWrite).toBe(true);
    const narrowed = await grants("PUT", `/${made.body.id}`, {
      allColumns: false,
      columnIds: [regionId],
      rowAccess: "unlimited_default",
      canWrite: true,
    });
    expect(narrowed.status).toBe(422);
    expect(narrowed.body.error).toBe("write_grant_needs_all_columns");
    const off = await grants("PUT", `/${made.body.id}`, {
      allColumns: false,
      columnIds: [regionId],
      rowAccess: "unlimited_default",
    });
    expect(off.status).toBe(200);
    expect(off.body.canWrite).toBe(false);
  });

  it("keeps the owner's grant a write grant: it cannot lose canWrite", async () => {
    const list = await grants("GET", `?filter[tableId]=${tableId}&limit=100`);
    const ownerGrant = list.body.data.find(
      (g: { ownerGrant: boolean }) => g.ownerGrant
    );
    expect(ownerGrant.canWrite).toBe(true);
    const res = await grants("PUT", `/${ownerGrant.id}`, {
      allColumns: true,
      rowAccess: "unlimited_default",
    });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("owner_grant_locked");
  });

  it("effective shows canWrite and the write reach", async () => {
    const userId = randomUUID();
    const none = await effective(userId);
    expect(none.body).toMatchObject({ canWrite: false, writeReach: "none" });

    await create({ principalId: userId, rowAccess: "all" });
    const readOnly = await effective(userId);
    expect(readOnly.body).toMatchObject({
      rows: "all",
      canWrite: false,
      writeReach: "none",
    });

    await create({
      principalType: "user",
      principalId: userId,
      canWrite: true,
    }).then((r) => expect(r.status).toBe(409));
    const own = await grants("GET", `?filter[principalId]=${userId}`);
    await grants("PUT", `/${own.body.data[0].id}`, {
      allColumns: true,
      rowAccess: "rule",
      rowRule: { region: { eq: "east" } },
      canWrite: true,
    });
    const limited = await effective(userId);
    expect(limited.body).toMatchObject({
      rows: "limited",
      canWrite: true,
      writeReach: "limited",
    });
  });
});
