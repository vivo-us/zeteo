// @module-tag int
// @module-tag platform
import { createUser, deactivateUser, setReportsTo } from "../support/tereo.js";
import { clearTestReports, failTestReports } from "../support/hierarchy.js";
import { EXPORTS_READ } from "../../definitions/tereoDeclaration.js";
import { ndjsonLines, postExport } from "../support/exports.js";
import { savedQueriesCall } from "../support/savedQueries.js";
import { closeAllSourcePools } from "../../sources/pools.js";
import { describeEachEngine } from "../support/engines.js";
import { afterAll, beforeAll, expect, it } from "vitest";
import { removeSources } from "../support/sources.js";
import { prisma } from "../../utils/db/prisma.js";
import { TABLE } from "../support/dashboards.js";
import { randomUUID } from "node:crypto";
import {
  dashboardWith,
  removeDashboardsOf,
} from "../support/panelDecisions.js";
import {
  grantTo,
  humanQueryUser,
  newQueryUser,
  postQuery,
  removeRunsOf,
  seedQuerySource,
  type SeededSource,
} from "../support/queries.js";

// A rule with `below` keeps the rows of the caller's values and of the values
// of everyone below them in tereo's reporting lines (set in Tereo), deactivated users included. When tereo cannot say who is
// below, the query is refused: never the caller's own rows, never every row.

// Only a human has reporting lines, and a login takes a moment: the humans
// are made once for the file, one after another (Tereo limits logins).
type Person = Awaited<ReturnType<typeof humanQueryUser>>;
let made: Promise<Record<string, Person | string>> | undefined;
const people = () => {
  made ??= (async () => {
    const out: Record<string, Person | string> = {};
    for (const name of ["director", "noOwn", "nobody", "down", "tooMany"]) {
      out[name] = await humanQueryUser(name === "down" ? [EXPORTS_READ] : []);
    }
    for (const name of ["lone", "plain"]) out[name] = await newQueryUser();
    // director > manager (deactivated), noOwn > rep; nobody > valueless.
    // Set once: reporting lines are cached in the server for 30 seconds.
    const [manager, rep, valueless] = await Promise.all([
      createUser({ password: false }),
      createUser({ password: false }),
      createUser({ password: false }),
    ]);
    const { director, noOwn, nobody } = out as Record<string, Person>;
    await setReportsTo(manager.id, director!.id);
    await setReportsTo(noOwn!.id, director!.id);
    await setReportsTo(rep.id, noOwn!.id);
    await setReportsTo(valueless.id, nobody!.id);
    await deactivateUser(manager.id);
    out.managerId = manager.id;
    out.repId = rep.id;
    return out;
  })();
  return made as Promise<{
    managerId: string;
    repId: string;
    director: Person;
    noOwn: Person;
    nobody: Person;
    lone: Person;
    down: Person;
    tooMany: Person;
    plain: Person;
  }>;
};

describeEachEngine("row rules with below", (engine) => {
  let source: SeededSource;
  let keyName: string;
  let keyId: string;
  let savedId: string;
  let dashboardId: string;
  let panelId: string;

  // The callers are humans: only a human has reporting lines. The people who
  // are only below someone are users of Tereo who never sign in.
  let director: Person;
  let noOwn: Person;
  let nobody: Person;
  let lone: Person;
  let down: Person;
  let tooMany: Person;
  let plain: Person;
  let users: Person[];
  let managerId: string;
  let repId: string;

  const query = (token: string) =>
    postQuery(token, { source: source.slug, from: "orders", select: ["id"] });
  const ids = async (token: string) => {
    const res = await query(token);
    if (res.status !== 200) {
      throw new Error(`${res.status} ${JSON.stringify(res.body)}`);
    }
    return (res.body.rows as unknown[][])
      .map((r) => Number(r[0]))
      .sort((a, b) => a - b);
  };

  beforeAll(async () => {
    ({ director, noOwn, nobody, lone, down, tooMany, plain, managerId, repId } =
      await people());
    users = [director, noOwn, nobody, lone, down, tooMany, plain];
    source = await seedQuerySource(
      engine,
      { exportEnabled: true, exportRowCap: 1_000_000 },
      "rowbelow"
    );
    const orders = source.tables.orders!;
    keyName = `order_${randomUUID().slice(0, 8)}`;
    keyId = (
      await prisma.identityKey.create({
        data: {
          name: keyName,
          label: "Order",
          createdBy: director.id,
          updatedBy: director.id,
        },
      })
    ).id;
    // A value means one person within its key: each order id held by one user.
    const held: Array<[{ id: string }, string]> = [
      [director, "1"],
      [{ id: repId }, "2"],
      [{ id: managerId }, "5"],
      [lone, "6"],
      [plain, "7"],
      [down, "8"],
      [tooMany, "9"],
    ];
    await prisma.identityValue.createMany({
      data: held.map(([user, value]) => ({
        keyId,
        userId: user.id,
        value,
        createdBy: director.id,
      })),
    });

    const below = { id: { in: { identity: keyName, below: true } } };
    for (const user of [director, lone, noOwn, nobody, down, tooMany]) {
      await grantTo(user.principal, orders, "all", {
        access: "rule",
        rule: below,
      });
    }
    await grantTo(plain.principal, orders, "all", {
      access: "rule",
      rule: { id: { in: { identity: keyName } } },
    });

    // The dashboard's saved query is created while tereo answers.
    const created = await savedQueriesCall("POST", "", down.token, {
      name: `orders ${randomUUID().slice(0, 8)}`,
      query: { source: source.slug, from: "orders", select: ["id"] },
    });
    expect(created.status).toBe(201);
    savedId = created.body.id as string;
    const dashboard = await dashboardWith(down.id, [
      { kind: "own", savedQueryId: savedId, chart: TABLE },
    ]);
    dashboardId = dashboard.id;
    panelId = dashboard.panels[0]!.id;
    await failTestReports(down.id, "unavailable");
    await failTestReports(tooMany.id, "too_large");
    // A rule without below never asks tereo, so this failure is never seen.
    await failTestReports(plain.id, "unavailable");
  });
  afterAll(async () => {
    for (const user of users) await clearTestReports(user.id);
    await removeDashboardsOf([down.id]);
    await prisma.savedQuery.deleteMany({ where: { ownerId: down.id } });
    await removeRunsOf(users.map((u) => u.id));
    await removeSources([source.id]);
    await prisma.identityValue.deleteMany({ where: { keyId } });
    await prisma.identityKey.deleteMany({ where: { id: keyId } });
    await closeAllSourcePools();
  });

  it("keeps the rows of the caller and of everyone below, through a deactivated manager", async () => {
    expect(await ids(director.token)).toEqual([1, 2, 5]);
  });

  it("gives a caller with no reports exactly their own rows", async () => {
    expect(await ids(lone.token)).toEqual([6]);
  });

  it("gives a caller with no value of their own the rows of those below", async () => {
    expect(await ids(noOwn.token)).toEqual([2]);
  });

  it("gives no row when neither the caller nor anyone below holds a value", async () => {
    expect(await ids(nobody.token)).toEqual([]);
  });

  it("never asks tereo for a rule without below", async () => {
    expect(await ids(plain.token)).toEqual([7]);
  });

  it("refuses a query with 503 when tereo cannot say who is below", async () => {
    const res = await query(down.token);
    expect(res.status).toBe(503);
    expect(res.body.error).toBe("row_rule_unavailable");
    expect(res.body).not.toHaveProperty("rows");
  });

  it("refuses an export with 503 when tereo cannot say who is below", async () => {
    const res = await postExport({
      token: down.token,
      body: { source: source.slug, from: "orders", select: ["id"] },
    });
    expect(res.status).toBe(503);
    expect(JSON.parse(res.text).error).toBe("row_rule_unavailable");
  });

  it("refuses a saved query's run and a dashboard panel when tereo cannot say who is below", async () => {
    const run = await savedQueriesCall(
      "POST",
      `/${savedId}/run`,
      down.token,
      {}
    );
    expect(run.status).toBe(503);
    expect(run.body.error).toBe("row_rule_unavailable");

    const panels = await postExport({
      token: down.token,
      body: {},
      path: `/v1/dashboards/${dashboardId}/run`,
    });
    expect(panels.status).toBe(200);
    const [line] = ndjsonLines(panels.text) as Array<{
      panelId: string;
      rows?: unknown;
      error?: { error: string };
    }>;
    expect(line).toMatchObject({
      panelId: panelId,
      error: { error: "row_rule_unavailable" },
    });
    expect(line).not.toHaveProperty("rows");
  });

  it("refuses with 409 when tereo finds too many users below", async () => {
    const res = await query(tooMany.token);
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("row_rule_unavailable");
  });
});
