// @module-tag int
// @module-tag platform
import { SEARCH_LIMIT_PER_MINUTE } from "../../../../../principals/searchRateLimit.js";
import { DATA_READ } from "../../../../../definitions/tereoDeclaration.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serviceCaller } from "../../../../support/callers.js";
import { startV1Routes } from "../../../../support/v1App.js";
import { fetchJson } from "../../../../support/http.js";

describe("/v1/me/principals rate limit", () => {
  let app: Awaited<ReturnType<typeof startV1Routes>>;
  const path = (url: string) =>
    `${url}/v1/me/principals?filter[type]=user&filter[name]=nobody-zq&filter[name_op]=contains`;
  const search = (token: string) => fetchJson("GET", path(app.url), token);

  beforeAll(async () => {
    app = await startV1Routes();
  });
  afterAll(() => app.close());

  it("limits one caller's searches to 60 a minute, with Retry-After", async () => {
    const { token } = await serviceCaller([DATA_READ]);
    for (let i = 0; i < SEARCH_LIMIT_PER_MINUTE; i++) {
      expect((await search(token)).status).toBe(200);
    }
    const res = await fetch(path(app.url), {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    const other = await serviceCaller([DATA_READ]);
    expect((await search(other.token)).status).toBe(200);
  });
});
