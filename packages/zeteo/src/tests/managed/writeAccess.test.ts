// @module-tag int
// @module-tag platform
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { addMembers, createGroup, createUser } from "../support/tereo.js";
import { newManagedTable, callerOf } from "../support/managed.js";
import { loadWriteAccess } from "../../managed/writeAccess.js";
import { removeUploadSourcesOf } from "../support/uploads.js";
import type { Caller } from "../../middleware/auth.js";
import { startV1Routes } from "../support/v1App.js";
import { prisma } from "../../utils/db/prisma.js";
import { randomUUID } from "crypto";
import {
  DATA_READ,
  DATA_WRITE,
  UPLOADS_WRITE,
} from "../../definitions/tereoDeclaration.js";

const ownerId = randomUUID();
const owner = callerOf(ownerId);
const keyName = `wa_${randomUUID().slice(0, 8)}`;
let keyId: string;
let sourceId: string;
let tableId: string;
let regionId: string;

let app: Awaited<ReturnType<typeof startV1Routes>>;
beforeAll(async () => {
  app = await startV1Routes();
  ({ sourceId, tableId } = await newManagedTable(owner, {
    name: "sales",
    columns: [{ name: "region", type: "text", nullable: true, unique: false }],
  }));
  regionId = (
    await prisma.sourceColumn.findFirstOrThrow({
      where: { tableId, name: "region" },
    })
  ).id;
  keyId = (
    await prisma.identityKey.create({
      data: {
        name: keyName,
        label: "Rep",
        createdBy: ownerId,
        updatedBy: ownerId,
      },
    })
  ).id;
});
afterEach(async () => {
  await prisma.grant.deleteMany({ where: { ownerGrant: false, tableId } });
  await prisma.identityValue.deleteMany({ where: { keyId } });
});
afterAll(async () => {
  await prisma.identityKey.deleteMany({ where: { id: keyId } });
  await removeUploadSourcesOf([ownerId]);
  await app.close();
});

/** A service account's caller (no groups to look up) who may write data. */
const writer = (extra: Partial<Caller> = {}): Caller =>
  callerOf(randomUUID(), {
    permissions: [DATA_READ, DATA_WRITE],
    isServiceAccount: true,
    ...extra,
  });

const grantTo = (
  caller: Caller | { userId: string },
  data: {
    canWrite?: boolean;
    rowAccess?: "unlimited_default" | "all" | "rule";
    rule?: unknown;
    principalType?: "user" | "group";
    principalId?: string;
  } = {}
) =>
  prisma.grant.create({
    data: {
      principalType: data.principalType ?? "user",
      principalId: data.principalId ?? caller.userId,
      tableId,
      allColumns: true,
      canWrite: data.canWrite ?? false,
      rowAccess: data.rowAccess ?? "unlimited_default",
      ...(data.rule !== undefined && { rowRule: data.rule as object }),
      identityKeyIds: [],
      createdBy: ownerId,
      updatedBy: ownerId,
    },
  });

const rule = (value: string) => ({ [regionId]: { eq: value } });

describe("loadWriteAccess", () => {
  it("is none without zeteo.data.write, whatever the grants", async () => {
    const caller = writer({ permissions: [DATA_READ] });
    await grantTo(caller, { canWrite: true });
    expect(await loadWriteAccess(caller, tableId)).toEqual({ kind: "none" });
  });

  it("is none with only read grants", async () => {
    const caller = writer();
    await grantTo(caller);
    expect(await loadWriteAccess(caller, tableId)).toEqual({ kind: "none" });
  });

  it("is every row for a write grant with no limit of its own", async () => {
    const caller = writer();
    await grantTo(caller, { canWrite: true });
    expect(await loadWriteAccess(caller, tableId)).toEqual({
      kind: "write",
      reach: undefined,
      readReach: undefined,
    });
  });

  it("a read grant with rule all does not widen write reach", async () => {
    const group = await createGroup({});
    const human = await createUser({ password: false });
    await addMembers(group.id, [human.id]);
    await grantTo(
      { userId: human.id },
      { canWrite: true, rowAccess: "rule", rule: rule("east") }
    );
    await grantTo(
      { userId: human.id },
      { principalType: "group", principalId: group.id, rowAccess: "all" }
    );
    const access = await loadWriteAccess(
      callerOf(human.id, { permissions: [DATA_WRITE] }),
      tableId
    );
    if (access.kind !== "write") throw new Error("expected write");
    expect(access.reach).toMatchObject({ kind: "filter" });
    expect(access.readReach).toBeUndefined();
  });

  it("two write grants OR their rules", async () => {
    const group = await createGroup({});
    const human = await createUser({ password: false });
    await addMembers(group.id, [human.id]);
    await grantTo(
      { userId: human.id },
      { canWrite: true, rowAccess: "rule", rule: rule("east") }
    );
    await grantTo(
      { userId: human.id },
      {
        canWrite: true,
        rowAccess: "rule",
        rule: rule("west"),
        principalType: "group",
        principalId: group.id,
      }
    );
    const access = await loadWriteAccess(
      callerOf(human.id, { permissions: [DATA_WRITE] }),
      tableId
    );
    if (access.kind !== "write" || access.reach?.kind !== "filter") {
      throw new Error("expected a filter");
    }
    expect(access.reach.filter).toHaveProperty("or");
    expect(JSON.stringify(access.reach.filter)).toContain("east");
    expect(JSON.stringify(access.reach.filter)).toContain("west");
  });

  it("any write grant with all gives every row", async () => {
    const group = await createGroup({});
    const human = await createUser({ password: false });
    await addMembers(group.id, [human.id]);
    await grantTo(
      { userId: human.id },
      { canWrite: true, rowAccess: "rule", rule: rule("east") }
    );
    await grantTo(
      { userId: human.id },
      {
        canWrite: true,
        principalType: "group",
        principalId: group.id,
        rowAccess: "all",
      }
    );
    const access = await loadWriteAccess(
      callerOf(human.id, { permissions: [DATA_WRITE] }),
      tableId
    );
    expect(access).toMatchObject({ kind: "write", reach: undefined });
  });

  it("a group write grant counts", async () => {
    const group = await createGroup({});
    const human = await createUser({ password: false });
    await addMembers(group.id, [human.id]);
    await grantTo(
      { userId: human.id },
      { canWrite: true, principalType: "group", principalId: group.id }
    );
    const access = await loadWriteAccess(
      callerOf(human.id, { permissions: [DATA_WRITE] }),
      tableId
    );
    expect(access.kind).toBe("write");
  });

  it("gives a service account's below its own values", async () => {
    const caller = writer();
    await prisma.identityValue.create({
      data: { keyId, userId: caller.userId, value: "east", createdBy: ownerId },
    });
    await grantTo(caller, {
      canWrite: true,
      rowAccess: "rule",
      rule: { [regionId]: { eq: { identity: keyId, below: true } } },
    });
    const access = await loadWriteAccess(caller, tableId);
    if (access.kind !== "write" || access.reach?.kind !== "filter") {
      throw new Error("expected a filter");
    }
    expect(access.reach.filter).toEqual({ [regionId]: { in: ["east"] } });
  });

  it("the owner's grant on a managed table writes every row", async () => {
    const caller = callerOf(ownerId, {
      permissions: [DATA_READ, DATA_WRITE, UPLOADS_WRITE],
      isServiceAccount: true,
    });
    expect(await loadWriteAccess(caller, tableId)).toEqual({
      kind: "write",
      reach: undefined,
      readReach: undefined,
    });
    expect(sourceId).toBeTruthy();
  });
});
