// @module-tag int
// @module-tag platform
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { newQueryUser } from "../../../support/queries.js";
import { startV1Routes } from "../../../support/v1App.js";
import { fetchJson } from "../../../support/http.js";
import {
  calendarWriteToken,
  resetCalendar,
  validCalendar,
} from "../../../support/calendar.js";

describe("/v1/calendar", () => {
  let app: Awaited<ReturnType<typeof startV1Routes>>;
  let user: Awaited<ReturnType<typeof newQueryUser>>;

  const get = () => fetchJson("GET", `${app.url}/v1/calendar`, user.token);
  const put = async (body: unknown) =>
    fetchJson(
      "PUT",
      `${app.url}/v1/calendar`,
      await calendarWriteToken(),
      body
    );

  beforeAll(async () => {
    user = await newQueryUser();
    app = await startV1Routes();
  });
  beforeEach(async () => {
    await resetCalendar();
    // The server in this process kept what it read last.
    const { clearCalendarCache } =
      await import("../../../../calendar/service.js");
    clearCalendarCache();
  });
  afterAll(async () => {
    await resetCalendar();
    await app.close();
  });

  it("returns the defaults when none was saved", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      workingDays: [1, 2, 3, 4, 5],
      holidays: [],
      fiscalYearStartMonth: 1,
      timeZone: "UTC",
      updatedAt: null,
    });
  });

  it("returns what a PUT saved, holidays sorted by date", async () => {
    const saved = await put(
      validCalendar({
        workingDays: [5, 1, 3],
        holidays: [
          { date: "2026-12-25", name: "Christmas Day" },
          { date: "2026-01-01", name: "New Year" },
        ],
      })
    );
    expect(saved.status).toBe(200);
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      workingDays: [1, 3, 5],
      holidays: [
        { date: "2026-01-01", name: "New Year" },
        { date: "2026-12-25", name: "Christmas Day" },
      ],
      fiscalYearStartMonth: 4,
      timeZone: "Europe/Paris",
    });
    expect(typeof res.body.updatedAt).toBe("string");
    expect(saved.body).toEqual(res.body);
  });

  it("replaces the holidays and the rest on the next PUT", async () => {
    await put(validCalendar());
    await put(validCalendar({ holidays: [], fiscalYearStartMonth: 7 }));
    const res = await get();
    expect(res.body.holidays).toEqual([]);
    expect(res.body.fiscalYearStartMonth).toBe(7);
  });
});
