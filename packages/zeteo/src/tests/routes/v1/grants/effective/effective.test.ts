// @module-tag int
// @module-tag platform
import { UPLOADS_WRITE } from "../../../../../definitions/tereoDeclaration.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { saveMergedTable } from "../../../../../uploads/merged.js";
import type { Caller } from "../../../../../middleware/auth.js";
import { removeSources } from "../../../../support/sources.js";
import { startV1Routes } from "../../../../support/v1App.js";
import { sharedToken } from "../../../../support/callers.js";
import { prisma } from "../../../../../utils/db/prisma.js";
import { fetchJson } from "../../../../support/http.js";
import { randomUUID } from "crypto";
import {
  clearTestReports,
  failTestReports,
} from "../../../../support/hierarchy.js";
import {
  removeUploadSources,
  seedUploadSource,
} from "../../../../support/uploads.js";
import {
  columnsOf,
  grantsReadToken,
  grantsWriteToken,
  registerSource,
  tableOf,
} from "../../../../support/grants.js";
import {
  addOrganizationMember,
  createGroup,
  createOrganization,
  createUser,
  setReportsTo,
} from "../../../../support/tereo.js";

let grantsReadTok: string;
let grantsWriteTok: string;
beforeAll(async () => {
  grantsReadTok = await grantsReadToken();
  grantsWriteTok = await grantsWriteToken();
});

describe("GET /v1/grants/effective", () => {
  let app: Awaited<ReturnType<typeof startV1Routes>>;
  let sourceId: string;
  let orders: Awaited<ReturnType<typeof tableOf>>;
  let columnId: (name: string) => string;
  const keyName = `eff_${randomUUID().slice(0, 8)}`;
  let keyId: string;
  const uploadIds: string[] = [];
  const reporting: string[] = [];

  const effective = (
    userId: string,
    tableId = orders.id,
    token = grantsReadTok
  ) =>
    fetchJson(
      "GET",
      `${app.url}/v1/grants/effective?userId=${userId}&tableId=${tableId}`,
      token
    );

  const grant = async (body: Record<string, unknown>) => {
    const res = await fetchJson(
      "POST",
      `${app.url}/v1/grants`,
      grantsWriteTok,
      {
        principalType: "user",
        principalId: randomUUID(),
        tableId: orders.id,
        allColumns: true,
        ...body,
      }
    );
    expect(res.status).toBe(201);
    return res.body as { id: string; principalId: string };
  };

  beforeAll(async () => {
    app = await startV1Routes();
    sourceId = await registerSource(app.url);
    orders = await tableOf(sourceId, "orders");
    const columns = await columnsOf(orders.id);
    columnId = (name) => columns.find((c) => c.name === name)!.id;
    keyId = (
      await prisma.identityKey.create({
        data: {
          name: keyName,
          label: "Rep",
          createdBy: randomUUID(),
          updatedBy: randomUUID(),
        },
      })
    ).id;
  });
  afterAll(async () => {
    for (const userId of reporting) await clearTestReports(userId);
    await removeSources([sourceId]);
    await removeUploadSources(uploadIds);
    await prisma.identityValue.deleteMany({ where: { keyId } });
    await prisma.identityKey.deleteMany({ where: { id: keyId } });
    await app.close();
  });

  it("gives the columns, the rows in words and the grant of a rule", async () => {
    const userId = randomUUID();
    const g = await grant({
      principalId: userId,
      allColumns: false,
      columnIds: [columnId("id"), columnId("status")],
      rowAccess: "rule",
      rowRule: { status: { in: ["paid", "shipped"] } },
    });
    const res = await effective(userId);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      columns: ["id", "status"],
      rows: "limited",
      ruleSummary: "status is one of paid, shipped",
      canWrite: false,
      writeReach: "none",
      grants: [
        {
          grantId: g.id,
          principalType: "user",
          principalId: userId,
          rowAccess: "rule",
          canWrite: false,
        },
      ],
      warnings: [],
      organizations: [],
    });
  });

  it("describes a rule on a column the user is not granted, as the admin sees it", async () => {
    const userId = randomUUID();
    await grant({
      principalId: userId,
      allColumns: false,
      columnIds: [columnId("id")],
      rowAccess: "rule",
      rowRule: { status: { eq: "paid" } },
    });
    const res = await effective(userId);
    expect(res.body).toMatchObject({
      columns: ["id"],
      rows: "limited",
      ruleSummary: "status is paid",
    });
  });

  it("warns that a group's all-rows grant overrides the user's rule", async () => {
    const userId = (await createUser({ password: false })).id;
    const groupId = (await createGroup({ members: [userId] })).id;
    const own = await grant({
      principalId: userId,
      rowAccess: "rule",
      rowRule: { status: { eq: "paid" } },
    });
    const group = await grant({
      principalType: "group",
      principalId: groupId,
      rowAccess: "all",
    });
    const res = await effective(userId);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      columns: "all",
      rows: "all",
      ruleSummary: null,
      warnings: [{ code: "all_rows_overrides", grantId: group.id }],
    });
    expect(
      (res.body.grants as { grantId: string }[]).map((g) => g.grantId).sort()
    ).toEqual([own.id, group.id].sort());
  });

  it("warns that an organization's group's rule does not apply under a sign-in to another organization or none", async () => {
    const userId = (await createUser({ password: false })).id;
    const acme = await createOrganization();
    const org = acme.id;
    await addOrganizationMember(org, userId);
    const reps = (
      await createGroup({
        name: "Reps",
        organizationId: org,
        members: [userId],
      })
    ).id;
    const everyone = (
      await createGroup({ name: "Everyone", members: [userId] })
    ).id;
    await grant({
      principalType: "group",
      principalId: reps,
      rowAccess: "rule",
      rowRule: { status: { eq: "paid" } },
    });
    await grant({ principalType: "group", principalId: everyone });
    const inactive = {
      code: "org_scoped_rule_inactive",
      groupId: reps,
      groupName: "Reps",
      organizationId: org,
      organizationName: acme.name,
    };
    const as = (organizationId?: string) =>
      fetchJson(
        "GET",
        `${app.url}/v1/grants/effective?userId=${userId}&tableId=${orders.id}${
          organizationId ? `&organizationId=${organizationId}` : ""
        }`,
        grantsReadTok
      );

    const none = await as();
    expect(none.status).toBe(200);
    expect(none.body).toMatchObject({
      rows: "all",
      warnings: [inactive],
      organizations: [{ id: org, name: acme.name }],
    });
    const other = await as(randomUUID());
    expect(other.body).toMatchObject({ rows: "all", warnings: [inactive] });
    const signedIn = await as(org);
    expect(signedIn.body).toMatchObject({ rows: "limited", warnings: [] });
  });

  it("gives no rows and warns when the user has no value under a rule's key", async () => {
    const userId = randomUUID();
    await grant({
      principalId: userId,
      rowAccess: "rule",
      rowRule: { notes: { in: { identity: keyName } } },
    });
    const res = await effective(userId);
    expect(res.body).toMatchObject({
      rows: "none",
      ruleSummary: "notes is your Rep",
      warnings: [{ code: "missing_identity_value", key: keyName }],
    });
  });

  it("is limited, with no warning, once the user holds a value", async () => {
    const userId = randomUUID();
    await grant({
      principalId: userId,
      rowAccess: "rule",
      rowRule: { notes: { in: { identity: keyName } } },
    });
    await prisma.identityValue.create({
      data: { keyId, userId, value: "R-1", createdBy: userId },
    });
    const res = await effective(userId);
    expect(res.body).toMatchObject({
      rows: "limited",
      ruleSummary: "notes is your Rep",
      warnings: [],
    });
    expect(JSON.stringify(res.body)).not.toContain("R-1");
  });

  it("describes a below rule without naming anyone, limited by a report's value", async () => {
    const userId = (await createUser({ password: false })).id;
    const reportId = (await createUser({ password: false })).id;
    await setReportsTo(reportId, userId);
    await grant({
      principalId: userId,
      rowAccess: "rule",
      rowRule: { notes: { in: { identity: keyName, below: true } } },
    });
    await prisma.identityValue.create({
      data: { keyId, userId: reportId, value: "R-below", createdBy: userId },
    });
    const res = await effective(userId);
    expect(res.body).toMatchObject({
      rows: "limited",
      ruleSummary: "notes is your Rep or that of anyone who reports to you",
      warnings: [],
    });
    const text = JSON.stringify(res.body);
    expect(text).not.toContain(reportId);
    expect(text).not.toContain("R-below");
  });

  it("warns of a missing value when no one below holds one either", async () => {
    const userId = (await createUser({ password: false })).id;
    await setReportsTo((await createUser({ password: false })).id, userId);
    await grant({
      principalId: userId,
      rowAccess: "rule",
      rowRule: { notes: { in: { identity: keyName, below: true } } },
    });
    const res = await effective(userId);
    expect(res.body).toMatchObject({
      rows: "none",
      warnings: [{ code: "missing_identity_value", key: keyName }],
    });
  });

  it("warns that a below rule cannot be applied when tereo cannot say who is below", async () => {
    const userId = randomUUID();
    reporting.push(userId);
    await failTestReports(userId, "unavailable");
    await grant({
      principalId: userId,
      rowAccess: "rule",
      rowRule: { notes: { in: { identity: keyName, below: true } } },
    });
    const res = await effective(userId);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      rows: "none",
      ruleSummary: "notes is your Rep or that of anyone who reports to you",
      // Whether anyone below holds a value is unknown: no missing value.
      warnings: [
        { code: "row_rule_unavailable", reason: "hierarchy_unavailable" },
      ],
    });
  });

  it("gives no rows and nothing else when no grant reaches the user", async () => {
    const res = await effective(randomUUID());
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      columns: [],
      rows: "none",
      ruleSummary: null,
      canWrite: false,
      writeReach: "none",
      grants: [],
      warnings: [],
      organizations: [],
    });
  });

  it("warns that a rule cannot be applied when its column has gone missing", async () => {
    const userId = randomUUID();
    await grant({
      principalId: userId,
      rowAccess: "rule",
      rowRule: { external_ref: { gt: 5 } },
    });
    await prisma.sourceColumn.update({
      where: { id: columnId("external_ref") },
      data: { missingSince: new Date() },
    });
    try {
      const res = await effective(userId);
      expect(res.body).toMatchObject({
        rows: "none",
        warnings: [{ code: "row_rule_unavailable", reason: "column_missing" }],
      });
    } finally {
      await prisma.sourceColumn.update({
        where: { id: columnId("external_ref") },
        data: { missingSince: null },
      });
    }
  });

  /** An upload source with tables east and west (sku x and y each), merged as both. */
  const mergedEastWest = async () => {
    const ownerId = randomUUID();
    const owner: Caller = {
      userId: ownerId,
      organizationId: null,
      permissions: [UPLOADS_WRITE],
      isServiceAccount: false,
    };
    const spec = (name: string) => ({
      name,
      columns: [{ name: "sku", type: "text" as const }],
      rows: [["x"], ["y"]],
    });
    const seeded = await seedUploadSource({
      ownerId,
      tables: [spec("east"), spec("west")],
    });
    uploadIds.push(seeded.id);
    const east = seeded.tables.east!;
    const west = seeded.tables.west!;
    await saveMergedTable(owner, seeded.id, {
      name: "both",
      labelColumn: "region",
      members: [
        { tableId: east.id, label: "East" },
        { tableId: west.id, label: "West" },
      ],
      columns: [{ name: "sku", fromName: "sku", include: true }],
    });
    const merged = await prisma.sourceTable.findFirstOrThrow({
      where: { sourceId: seeded.id, name: "both" },
      include: { columns: true },
    });
    const mergedSku = merged.columns.find((c) => c.name === "sku")!.id;
    return { ownerId, east, west, merged, mergedSku };
  };

  it("warns when a merged table shows every row but a member's rows are limited", async () => {
    const { ownerId, east, west, merged } = await mergedEastWest();
    const userId = randomUUID();
    await prisma.grant.createMany({
      data: [
        {
          principalType: "user",
          principalId: userId,
          tableId: merged.id,
          allColumns: true,
          createdBy: ownerId,
          updatedBy: ownerId,
        },
        {
          principalType: "user",
          principalId: userId,
          tableId: east.id,
          allColumns: true,
          rowAccess: "rule",
          rowRule: { [east.columns.sku!]: { eq: "x" } },
          createdBy: ownerId,
          updatedBy: ownerId,
        },
        {
          principalType: "user",
          principalId: userId,
          tableId: west.id,
          allColumns: true,
          createdBy: ownerId,
          updatedBy: ownerId,
        },
      ],
    });
    const res = await effective(userId, merged.id);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      rows: "all",
      warnings: [{ code: "merged_members_limited", memberTableIds: [east.id] }],
    });
  });

  it("warns when a merged table's rule differs from a member's rule", async () => {
    const { ownerId, east, west, merged, mergedSku } = await mergedEastWest();
    const userId = randomUUID();
    await prisma.grant.createMany({
      data: [
        {
          principalType: "user",
          principalId: userId,
          tableId: merged.id,
          allColumns: true,
          rowAccess: "rule",
          rowRule: { [mergedSku]: { in: ["x", "y"] } },
          createdBy: ownerId,
          updatedBy: ownerId,
        },
        {
          principalType: "user",
          principalId: userId,
          tableId: east.id,
          allColumns: true,
          rowAccess: "rule",
          rowRule: { [east.columns.sku!]: { eq: "x" } },
          createdBy: ownerId,
          updatedBy: ownerId,
        },
        {
          principalType: "user",
          principalId: userId,
          tableId: west.id,
          allColumns: true,
          rowAccess: "rule",
          rowRule: { [west.columns.sku!]: { in: ["x", "y"] } },
          createdBy: ownerId,
          updatedBy: ownerId,
        },
      ],
    });
    const res = await effective(userId, merged.id);
    expect(res.status).toBe(200);
    // West's rule is the merged table's, by column name: no warning for it.
    expect(res.body).toMatchObject({
      rows: "limited",
      warnings: [{ code: "merged_members_limited", memberTableIds: [east.id] }],
    });
  });

  it("does not warn when every member's rule is the merged table's", async () => {
    const { ownerId, east, west, merged, mergedSku } = await mergedEastWest();
    const userId = randomUUID();
    await prisma.grant.createMany({
      data: [merged.id, east.id, west.id].map((tableId) => ({
        principalType: "user" as const,
        principalId: userId,
        tableId,
        allColumns: true,
        rowAccess: "rule" as const,
        rowRule: {
          [tableId === merged.id
            ? mergedSku
            : tableId === east.id
              ? east.columns.sku!
              : west.columns.sku!]: { eq: "x" },
        },
        createdBy: ownerId,
        updatedBy: ownerId,
      })),
    });
    const res = await effective(userId, merged.id);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ rows: "limited", warnings: [] });
  });

  it("is 404 for a table that does not exist", async () => {
    const res = await effective(randomUUID(), randomUUID());
    expect(res.status).toBe(404);
  });

  it("is 400 without a user", async () => {
    const res = await fetchJson(
      "GET",
      `${app.url}/v1/grants/effective?tableId=${orders.id}`,
      grantsReadTok
    );
    expect(res.status).toBe(400);
  });

  it("is 403 without zeteo.grants.read", async () => {
    const res = await effective(
      randomUUID(),
      orders.id,
      await sharedToken([UPLOADS_WRITE])
    );
    expect(res.status).toBe(403);
  });
});
