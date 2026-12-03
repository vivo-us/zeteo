// @module-tag int
// @module-tag platform
// @module-tag security
import { MAX_PATH_BYTES, MAX_QUERY_BYTES } from "../../middleware/uriLength.js";
import { describe, expect, it } from "vitest";
import { BASE_URL } from "../support/http.js";

const expectUriTooLong = async (res: Response) => {
  expect(res.status).toBe(414);
  expect(await res.json()).toMatchObject({
    error: "uri_too_long",
    error_description: expect.any(String),
    request_id: expect.any(String),
  });
};

describe("uriLength", () => {
  it("answers 414 for a path over the limit, in the error body's shape", async () => {
    const path = `/v1/${"a".repeat(MAX_PATH_BYTES)}`;
    await expectUriTooLong(await fetch(`${BASE_URL}${path}`));
  });

  it("accepts a query string up to the limit", async () => {
    const query = `x=${"a".repeat(MAX_QUERY_BYTES - 2)}`;
    const res = await fetch(`${BASE_URL}/health/live?${query}`);
    expect(res.status).toBe(200);
  });

  it("answers 414 for a query string over the limit", async () => {
    const query = `x=${"a".repeat(MAX_QUERY_BYTES - 1)}`;
    await expectUriTooLong(await fetch(`${BASE_URL}/health/live?${query}`));
  });

  it("counts bytes, not characters", async () => {
    // Each `é` is 2 UTF-8 bytes, 6 once percent-encoded.
    const segment = encodeURIComponent("é".repeat(MAX_PATH_BYTES / 6 + 1));
    await expectUriTooLong(await fetch(`${BASE_URL}/v1/${segment}`));
  });
});
