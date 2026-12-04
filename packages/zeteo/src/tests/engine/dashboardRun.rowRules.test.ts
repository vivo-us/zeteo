// @module-tag int
// @module-tag platform
import { initializeTereo, stopTereo } from "../../utils/tereo.js";
import { clearHierarchyCache } from "../../grants/hierarchy.js";
import type { SourceConnection } from "../../adapters/types.js";
import { createUser, setReportsTo } from "../support/tereo.js";
import { closeAllSourcePools } from "../../sources/pools.js";
import { removeSources } from "../support/sources.js";
import { prisma } from "../../utils/db/prisma.js";
import { ENGINES } from "../support/engines.js";
import { randomUUID } from "node:crypto";
import {
  clearDashboardKeys,
  removeDashboardsOf,
  runOnDashboard,
  seedDashboardQuery,
  type SeededDashboardQuery,
} from "../support/dashboardRuns.js";
import {
  grantTo,
  humanQueryUser,
  newQueryUser,
  removeRunsOf,
  seedQuerySource,
  type SeededSource,
} from "../support/queries.js";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

// The dashboard cache and shared execution are keyed on the plan, which holds
// each viewer's resolved row rule: viewers share a result only when their
// rules resolve the same.

const opened = vi.hoisted(() => ({ count: 0 }));

vi.mock(import("../../sources/pools.js"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    withSourceConnection: <T>(
      id: string,
      fn: (conn: SourceConnection) => Promise<T>
    ) => {
      opened.count += 1;
      return actual.withSourceConnection(id, fn);
    },
  };
});

describe("a dashboard panel under row rules", () => {
  let source: SeededSource;
  let seeded: SeededDashboardQuery;
  let owner: Awaited<ReturnType<typeof newQueryUser>>;
  let paidA: Awaited<ReturnType<typeof newQueryUser>>;
  let paidB: Awaited<ReturnType<typeof newQueryUser>>;
  let shipped: Awaited<ReturnType<typeof newQueryUser>>;
  // The manager is a human: only a human has reporting lines. The reps are
  // users of Tereo who never sign in.
  let manager: Awaited<ReturnType<typeof humanQueryUser>>;
  let repA: { id: string };
  let repB: { id: string };
  const users = () => [owner, paidA, paidB, shipped, manager];
  let keyId: string;

  beforeAll(async () => {
    owner = await newQueryUser();
    paidA = await newQueryUser();
    paidB = await newQueryUser();
    shipped = await newQueryUser();
    manager = await humanQueryUser();
    repA = await createUser({ password: false });
    repB = await createUser({ password: false });
    await initializeTereo();
    source = await seedQuerySource(ENGINES[0]!, {}, "dashrules");
    const orders = source.tables.orders!;
    await grantTo(owner.principal, orders, ["id", "status"]);
    for (const u of [paidA, paidB]) {
      await grantTo(u.principal, orders, ["id", "status"], {
        access: "rule",
        rule: { status: { eq: "paid" } },
      });
    }
    await grantTo(shipped.principal, orders, ["id", "status"], {
      access: "rule",
      rule: { status: { eq: "shipped" } },
    });
    // The manager sees the orders whose id is a value of theirs or of
    // anyone below them: repA holds 2, repB holds 4.
    const key = await prisma.identityKey.create({
      data: {
        name: `dash_${randomUUID().slice(0, 8)}`,
        label: "Order",
        createdBy: owner.id,
        updatedBy: owner.id,
      },
    });
    keyId = key.id;
    await prisma.identityValue.createMany({
      data: [
        { keyId, userId: repA.id, value: "2", createdBy: owner.id },
        { keyId, userId: repB.id, value: "4", createdBy: owner.id },
      ],
    });
    await grantTo(manager.principal, orders, ["id", "status"], {
      access: "rule",
      rule: { id: { in: { identity: key.name, below: true } } },
    });
    seeded = await seedDashboardQuery(source, owner.id);
  });
  afterEach(async () => {
    await clearDashboardKeys();
    opened.count = 0;
  });
  afterAll(async () => {
    await removeRunsOf(users().map((u) => u.id));
    await removeDashboardsOf([owner.id]);
    await removeSources([source.id]);
    await prisma.identityValue.deleteMany({ where: { keyId } });
    await prisma.identityKey.deleteMany({ where: { id: keyId } });
    await closeAllSourcePools();
    await stopTereo();
  });

  it("gives viewers with different rules their own rows, the second not from the cache", async () => {
    const first = await runOnDashboard(paidA.id, seeded);
    const second = await runOnDashboard(shipped.id, seeded);
    expect(opened.count).toBe(2);
    expect(second.cachedAt).toBeUndefined();
    expect(first.rows.length).toBeGreaterThan(0);
    expect(second.rows.length).toBeGreaterThan(0);
    expect(first.rows.every((r) => r[1] === "paid")).toBe(true);
    expect(second.rows.every((r) => r[1] === "shipped")).toBe(true);
  });

  it("runs viewers with different rules apart when they run at the same time", async () => {
    const [paid, ship] = await Promise.all([
      runOnDashboard(paidA.id, seeded),
      runOnDashboard(shipped.id, seeded),
    ]);
    expect(opened.count).toBe(2);
    expect(paid.rows.length).toBeGreaterThan(0);
    expect(ship.rows.length).toBeGreaterThan(0);
    expect(paid.rows.every((r) => r[1] === "paid")).toBe(true);
    expect(ship.rows.every((r) => r[1] === "shipped")).toBe(true);
  });

  it("serves no viewer with a rule from an unlimited viewer's cached result", async () => {
    const all = await runOnDashboard(owner.id, seeded);
    const limited = await runOnDashboard(paidA.id, seeded);
    expect(opened.count).toBe(2);
    expect(limited.cachedAt).toBeUndefined();
    expect(limited.rows.length).toBeLessThan(all.rows.length);
  });

  it("shares one execution between viewers whose rules resolve the same", async () => {
    const [a, b] = await Promise.all([
      runOnDashboard(paidA.id, seeded),
      runOnDashboard(paidB.id, seeded),
    ]);
    expect(opened.count).toBe(1);
    expect(b.rows).toEqual(a.rows);
    expect(a.rows.every((r) => r[1] === "paid")).toBe(true);
  });

  it("serves no cached result of the old team after a reorganisation", async () => {
    await setReportsTo(repA.id, manager.id);
    clearHierarchyCache();
    const before = await runOnDashboard(manager.id, seeded);
    expect(before.rows.map((r) => Number(r[0]))).toEqual([2]);
    // repA moves away and repB comes in: the rule resolves to other values,
    // so the plan, and with it the cache key, differ.
    await setReportsTo(repA.id, (await createUser({ password: false })).id);
    await setReportsTo(repB.id, manager.id);
    clearHierarchyCache();
    const after = await runOnDashboard(manager.id, seeded);
    expect(opened.count).toBe(2);
    expect(after.cachedAt).toBeUndefined();
    expect(after.rows.map((r) => Number(r[0]))).toEqual([4]);
  });
});
