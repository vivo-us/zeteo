import { expectJson, requestJson } from "../support/http.js";
import { describe, expect, inject, it } from "vitest";
import { serviceToken } from "../support/oauth.js";
import { stack } from "../support/stack.js";

const e2e = inject("e2e");

// Managed tables, whole: the admin (zeteo_admin, who may upload) defines two
// tables in an upload source, an enum and a foreign key among them; the
// e2e-app service account is given write grants, one with a row rule, and writes rows over REST; a query and a dashboard read
// them back. Needs MANAGED_WRITER_URL on the zeteo container.

const zeteo = (
  method: string,
  path: string,
  body?: unknown,
  ifMatch?: string
) =>
  requestJson(method, `${stack.zeteoUrl}/v1${path}`, {
    token: e2e.admin.zeteoToken,
    body,
    ifMatch,
  });

/** One line per panel of a dashboard run. */
const runDashboard = async (dashboardId: string) => {
  const res = await fetch(
    `${stack.zeteoUrl}/v1/dashboards/${dashboardId}/run`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${e2e.admin.zeteoToken}`,
        "Content-Type": "application/json",
      },
      body: "{}",
    }
  );
  expect(res.status).toBe(200);
  const lines = (await res.text())
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line));
  return lines.filter((line) => line.panelId !== undefined);
};

describe("managed tables", () => {
  it("are defined, written under a write grant's rule, queried and charted", async () => {
    const suffix = Date.now().toString(36);
    const slug = `managed-${suffix}`;

    // A source to hold the tables: made from a one-row file, as an owner does.
    const form = new FormData();
    form.set(
      "file",
      new Blob(["Name\nseed\n"], { type: "text/csv" }),
      "seed.csv"
    );
    const staged = await fetch(`${stack.zeteoUrl}/v1/uploads`, {
      method: "POST",
      headers: { Authorization: `Bearer ${e2e.admin.zeteoToken}` },
      body: form,
    });
    expect(staged.status).toBe(201);
    const { stagingId } = (await staged.json()) as { stagingId: string };
    const source = await expectJson(
      201,
      "POST",
      `${stack.zeteoUrl}/v1/sources`,
      {
        token: e2e.admin.zeteoToken,
        body: {
          type: "upload",
          stagingId,
          name: slug,
          slug,
          tables: [{ key: "csv", name: "seed" }],
        },
      }
    );
    const sourceId = source.id as string;
    const tablesUrl = `/sources/${sourceId}/tables`;

    // The tables: accounts, and deals with an enum and a key to accounts.
    const accounts = await zeteo("POST", tablesUrl, {
      kind: "managed",
      name: "accounts",
      primaryKey: "code",
      columns: [{ name: "code", type: "text", nullable: false, unique: false }],
    });
    expect(accounts.status).toBe(201);
    const deals = await zeteo("POST", tablesUrl, {
      kind: "managed",
      name: "deals",
      primaryKey: "ref",
      columns: [
        { name: "ref", type: "text", nullable: false, unique: false },
        { name: "account", type: "text", nullable: true, unique: false },
        {
          name: "status",
          type: "text",
          nullable: false,
          unique: false,
          default: { value: "open" },
          enum: ["open", "won", "lost"],
        },
        {
          name: "region",
          type: "text",
          nullable: false,
          unique: false,
          enum: ["east", "west"],
        },
        { name: "amount", type: "number", nullable: true, unique: false },
      ],
    });
    expect(deals.status).toBe(201);
    const accountsId = accounts.body.id as string;
    const dealsId = deals.body.id as string;
    const relation = await zeteo("POST", `/sources/${sourceId}/relations`, {
      name: "deal_account",
      fromTableId: dealsId,
      fromColumns: ["account"],
      toTableId: accountsId,
      toColumns: ["code"],
      toMany: false,
    });
    expect(relation.status).toBe(201);

    // The service account (Tereo keeps services out of groups, so its grant
    // is its own) may write accounts, and deals in the east only.
    const token = await serviceToken(
      stack.app.clientId,
      stack.app.clientSecret
    );
    const me = await expectJson(200, "GET", `${stack.tereoUrl}/v1/account/me`, {
      token,
    });
    const serviceUserId = (me.id ?? me.user?.id) as string;
    for (const [tableId, rule] of [
      [accountsId, { rowAccess: "all" }],
      [dealsId, { rowAccess: "rule", rowRule: { region: { eq: "east" } } }],
    ] as const) {
      const grant = await zeteo("POST", "/grants", {
        principalType: "user",
        principalId: serviceUserId,
        tableId,
        allColumns: true,
        canWrite: true,
        ...rule,
      });
      expect(grant.status).toBe(201);
    }

    const app = (
      method: string,
      path: string,
      body?: unknown,
      ifMatch?: string
    ) =>
      requestJson(method, `${stack.zeteoUrl}/v1${path}`, {
        token,
        body,
        ifMatch,
      });
    const rows = `${tablesUrl}/${dealsId}/rows`;

    const first = await app("POST", `${tablesUrl}/${accountsId}/rows`, {
      row: { code: "acme" },
    });
    expect(first.status).toBe(201);
    expect(first.body.row).toMatchObject({ code: "acme", version: 1 });

    // Insert (a default fills the status), read, change with If-Match, delete.
    const east = await app("POST", rows, {
      row: { ref: "d1", account: "acme", region: "east", amount: 10 },
    });
    expect(east.status).toBe(201);
    expect(east.body.row).toMatchObject({
      ref: "d1",
      status: "open",
      version: 1,
    });
    const read = await app("GET", `${rows}/d1`);
    expect(read.status).toBe(200);
    const etag = read.headers.get("etag");
    expect(etag).toBe('"v1"');
    const changed = await app("PATCH", `${rows}/d1`, { status: "won" }, etag!);
    expect(changed.status).toBe(200);
    expect(changed.body.row ?? changed.body).toMatchObject({
      status: "won",
      version: 2,
    });
    expect(changed.headers.get("etag")).toBe('"v2"');
    // The old version is stale now.
    const stale = await app("PATCH", `${rows}/d1`, { status: "lost" }, etag!);
    expect(stale.status).toBe(412);
    expect(stale.body.error).toBe("precondition_failed");

    // Writes the rule or the schema refuses, and nothing is written.
    const outside = await app("POST", rows, {
      row: { ref: "w1", account: "acme", region: "west" },
    });
    expect(outside.status).toBe(403);
    expect(outside.body.error).toBe("row_rule_violation");
    const leaving = await app("PATCH", `${rows}/d1`, { region: "west" });
    expect(leaving.status).toBe(403);
    expect(leaving.body.error).toBe("row_rule_violation");
    const badEnum = await app("POST", rows, {
      row: { ref: "d9", region: "east", status: "bogus" },
    });
    expect(badEnum.status).toBe(422);
    expect(badEnum.body.error).toBe("enum_violation");
    const orphan = await app("POST", rows, {
      row: { ref: "d9", account: "nobody", region: "east" },
    });
    expect(orphan.status).toBe(422);
    expect(orphan.body.error).toBe("reference_not_found");

    // A west row the owner wrote is out of the service's reach.
    const west = await zeteo("POST", `${rows}`, {
      row: { ref: "w2", account: "acme", region: "west", amount: 99 },
    });
    expect(west.status).toBe(201);
    expect((await app("GET", `${rows}/w2`)).status).toBe(404);
    expect((await app("DELETE", `${rows}/w2`)).status).toBe(404);

    // A query reads the rows back: the owner sees both regions.
    const queried = await zeteo("POST", "/query", {
      source: slug,
      from: "deals",
      select: ["ref", "status", "region", "amount"],
      orderBy: [{ ref: "asc" }],
    });
    expect(queried.status).toBe(200);
    expect(queried.body.rows).toEqual([
      ["d1", "won", "east", "10"],
      ["w2", "open", "west", "99"],
    ]);

    // A dashboard panel over the table shows the next insert, not the cache's.
    const saved = await zeteo("POST", "/saved-queries", {
      name: `Deal value ${suffix}`,
      query: {
        source: slug,
        from: "deals",
        select: ["status", { sum: "amount", as: "total" }],
        groupBy: ["status"],
        orderBy: [{ status: "asc" }],
      },
    });
    expect(saved.status).toBe(201);
    const dashboard = await zeteo("POST", "/dashboards", {
      name: `Deals ${suffix}`,
      panels: [
        {
          kind: "own",
          savedQueryId: saved.body.id,
          title: "Deal value",
          chart: { type: "bar", version: 1, x: "status", y: ["total"] },
        },
      ],
    });
    expect(dashboard.status).toBe(201);
    const totals = (lines: Array<{ result?: { rows: unknown[][] } }>) =>
      Object.fromEntries(
        (lines[0]!.result!.rows as Array<[string, string | number]>).map(
          ([status, total]) => [status, Number(total)]
        )
      );

    const before = await runDashboard(dashboard.body.id);
    expect(before[0].state).toBe("ok");
    expect(totals(before)).toEqual({ open: 99, won: 10 });
    const added = await app("POST", rows, {
      row: { ref: "d2", account: "acme", region: "east", amount: 5 },
    });
    expect(added.status).toBe(201);
    const after = await runDashboard(dashboard.body.id);
    expect(totals(after)).toEqual({ open: 104, won: 10 });

    // Delete with If-Match; the row is gone, and so is the parent's guard
    // once nothing refers to it.
    const d1 = await app("GET", `${rows}/d1`);
    expect(
      (await app("DELETE", `${rows}/d1`, undefined, d1.headers.get("etag")!))
        .status
    ).toBe(204);
    expect((await app("GET", `${rows}/d1`)).status).toBe(404);
  });
});
