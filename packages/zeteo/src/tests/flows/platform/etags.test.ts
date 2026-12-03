// @module-tag int
// @module-tag platform
import { resetCalendar, validCalendar } from "../../support/calendar.js";
import { removeDashboardsOf } from "../../support/panelDecisions.js";
import { removeSources, writeToken } from "../../support/sources.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BASE_URL, fetchWithHeaders } from "../../support/http.js";
import { savedPanelOf } from "../../support/savedPanels.js";
import { tokenFor } from "../../support/tokens.js";
import { ENGINES } from "../../support/engines.js";
import {
  CALENDAR_WRITE,
  DATA_READ,
} from "../../../definitions/tereoDeclaration.js";
import {
  savedQueryOf,
  uniqueName,
  userWithOrders,
} from "../../support/savedQueries.js";
import {
  dashboardOf,
  chartedQuery,
  ownPanel,
} from "../../support/dashboards.js";
import {
  removeRunsOf,
  seedQuerySource,
  type SeededSource,
} from "../../support/queries.js";

// The ETag an update answers with is the one the resource's GET sends next,
// and an update naming a version that is gone is a 412, for each resource
// that takes If-Match (docs/concurrency.md).
describe("ETag and If-Match across resources", () => {
  let source: SeededSource;
  let user: Awaited<ReturnType<typeof userWithOrders>>;

  const call = (
    method: string,
    path: string,
    token: string,
    body?: unknown,
    headers: Record<string, string> = {}
  ) => fetchWithHeaders(method, `${BASE_URL}${path}`, token, body, headers);

  beforeAll(async () => {
    source = await seedQuerySource(ENGINES[0]!, {}, "etags");
    user = await userWithOrders(source, "all");
  });
  afterAll(async () => {
    await removeDashboardsOf([user.id]);
    await removeRunsOf([user.id]);
    await resetCalendar();
    await removeSources([source.id]);
  });

  /**
   * Reads `path`, changes it with `update` naming what was read, checks the
   * answer's ETag is the next GET's and that the old one is now refused.
   */
  const checkResource = async (
    path: string,
    token: string,
    update: { method: string; path: string; body: (n: number) => unknown },
    readPath = path
  ) => {
    const read = await call("GET", readPath, token);
    expect(read.status).toBe(200);
    const before = read.headers.get("etag");
    expect(before, "GET sends an ETag").toBeTruthy();

    const changed = await call(
      update.method,
      update.path,
      token,
      update.body(1),
      { "If-Match": before! }
    );
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    const after = changed.headers.get("etag");
    expect(after, "the update sends the new ETag").toBeTruthy();
    expect(after).not.toBe(before);
    expect((await call("GET", readPath, token)).headers.get("etag")).toBe(
      after
    );

    const stale = await call(
      update.method,
      update.path,
      token,
      update.body(2),
      {
        "If-Match": before!,
      }
    );
    expect(stale.status).toBe(412);
    expect(stale.body.error).toBe("precondition_failed");
  };

  it("a saved query", async () => {
    const id = await savedQueryOf(user.token, source);
    await checkResource(`/v1/saved-queries/${id}`, user.token, {
      method: "PATCH",
      path: `/v1/saved-queries/${id}`,
      body: (n) => ({ name: uniqueName(`renamed${n}`) }),
    });
  });

  it("a saved query's ETag ignores a run", async () => {
    const id = await savedQueryOf(user.token, source);
    const before = (
      await call("GET", `/v1/saved-queries/${id}`, user.token)
    ).headers.get("etag");
    expect(
      (await call("POST", `/v1/saved-queries/${id}/run`, user.token, {})).status
    ).toBe(200);
    expect(
      (await call("GET", `/v1/saved-queries/${id}`, user.token)).headers.get(
        "etag"
      )
    ).toBe(before);
  });

  it("a dashboard, and its panel through the dashboard's version", async () => {
    const id = await dashboardOf(user.token);
    await checkResource(`/v1/dashboards/${id}`, user.token, {
      method: "PATCH",
      path: `/v1/dashboards/${id}`,
      body: (n) => ({ name: uniqueName(`dash${n}`) }),
    });

    const queryId = await savedQueryOf(user.token, source, {
      query: chartedQuery(source),
    });
    const panel = await call(
      "POST",
      `/v1/dashboards/${id}/panels`,
      user.token,
      ownPanel(queryId)
    );
    expect(panel.status).toBe(201);
    const panelId = panel.body.id as string;
    await checkResource(
      `/v1/dashboards/${id}`,
      user.token,
      {
        method: "PATCH",
        path: `/v1/dashboards/${id}/panels/${panelId}`,
        body: (n) => ({ title: `Title ${n}` }),
      },
      `/v1/dashboards/${id}`
    );
  });

  it("a saved panel", async () => {
    const queryId = await savedQueryOf(user.token, source, {
      query: chartedQuery(source),
    });
    const id = await savedPanelOf(user.token, queryId);
    await checkResource(`/v1/saved-panels/${id}`, user.token, {
      method: "PATCH",
      path: `/v1/saved-panels/${id}`,
      body: (n) => ({ name: uniqueName(`panel${n}`) }),
    });
  });

  it("a source", async () => {
    await checkResource(`/v1/sources/${source.id}`, writeToken(), {
      method: "PATCH",
      path: `/v1/sources/${source.id}`,
      body: (n) => ({ description: `described ${n}` }),
    });
  });

  it("a table", async () => {
    const table = source.tables.orders!.id;
    const path = `/v1/sources/${source.id}/tables/${table}`;
    await checkResource(path, writeToken(), {
      method: "PATCH",
      path,
      body: (n) => ({ description: `orders ${n}` }),
    });
  });

  it("the calendar, for a caller who may also read it", async () => {
    const calendarEditorToken = tokenFor({
      permissions: [CALENDAR_WRITE, DATA_READ],
    });
    await resetCalendar();
    await checkResource("/v1/calendar", calendarEditorToken, {
      method: "PUT",
      path: "/v1/calendar",
      body: (n) => validCalendar({ fiscalYearStartMonth: n + 1 }),
    });
  });
});
