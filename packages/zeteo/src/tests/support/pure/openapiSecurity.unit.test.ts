// @module-tag unit
// @module-tag platform
import { operationsOf, sameAlternatives } from "./openapiSecurity.js";
import { describe, expect, it } from "vitest";

const BUNDLED = `openapi: 3.1.0
security:
  - BearerAuth: []
paths:
  /health/live:
    get:
      tags:
        - Platform
      operationId: getLiveness
      security: []
  /v1/sources:
    get:
      operationId: listSources
      security:
        - BearerAuth:
            - zeteo.sources.read
        - BearerAuth:
            - zeteo.uploads.write
            - zeteo.data.read
    post:
      operationId: createSource
      description: |
        security: not this
  /v1/me:
    get:
      operationId: getMe
      security:
        - BearerAuth: []
components:
  schemas: {}
`;

describe("operationsOf", () => {
  it("reads each operation's alternatives of scopes", () => {
    expect(operationsOf(BUNDLED)).toEqual([
      {
        method: "get",
        path: "/health/live",
        operationId: "getLiveness",
        security: [],
      },
      {
        method: "get",
        path: "/v1/sources",
        operationId: "listSources",
        security: [
          ["zeteo.sources.read"],
          ["zeteo.uploads.write", "zeteo.data.read"],
        ],
      },
      {
        method: "post",
        path: "/v1/sources",
        operationId: "createSource",
        security: null,
      },
      { method: "get", path: "/v1/me", operationId: "getMe", security: [[]] },
    ]);
  });
});

describe("sameAlternatives", () => {
  it("ignores order, inside and across alternatives", () => {
    expect(sameAlternatives([["a", "b"], ["c"]], [["c"], ["b", "a"]])).toBe(
      true
    );
    expect(sameAlternatives([["a"]], [["a", "b"]])).toBe(false);
  });
});
