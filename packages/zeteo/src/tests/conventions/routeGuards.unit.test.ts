// @module-tag unit
// @module-tag platform
// @module-tag security
import { handlersOf, requiredBy } from "../support/pure/routeGuards.js";
import { authenticate } from "../../middleware/auth.js";
import v1Router from "../../routes/v1/index.js";
import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import {
  operationsOf,
  sameAlternatives,
} from "../support/pure/openapiSecurity.js";

// Every route under /v1 sits behind a guard that names its permissions
// (`requirePermission`, `requireAnyPermission`, `allowOwnerOr` or a router's
// own guard, all recorded by `asGuard`), and the OpenAPI document's `BearerAuth`
// scopes say what those guards require. A route whose access also depends on
// the resource (an owner of an upload source, a saved query's owner, a viewer
// with a share) is let in by its guard on the permissions alone and decides the
// rest in its controller; the OpenAPI operation names it in its Required
// permissions block.

const SPEC = readFileSync(
  new URL("../../../openapi/bundled-openapi.yaml", import.meta.url),
  "utf8"
);
const operations = operationsOf(SPEC);

/** Routes that take any valid token and no permission, with the reason. */
const UNGUARDED: Record<string, string> = {
  getMe: "self-service: reads the caller's own identity and permissions",
};

/**
 * Public routes under /v1, mounted before `authenticate` (standards 5.7:
 * versioned like the rest), with the reason. Their operations say
 * `security: []`.
 */
const PUBLIC: Record<string, string> = {
  getUiConfig:
    "the admin UI reads where to sign in before anyone has signed in",
};

const ID = "11111111-1111-4111-8111-111111111111";
const urlOf = (path: string) =>
  path.slice("/v1".length).replace(/\{\w+\}/g, ID);

const v1 = operations.filter((op) => op.path.startsWith("/v1/"));

describe("route guards", () => {
  it("finds the operations of the API description", () => {
    expect(v1.length).toBeGreaterThan(100);
  });

  it.each(v1.map((op) => [op.operationId, op] as const))(
    "%s has a route, guarded by permissions unless it is listed",
    (_id, op) => {
      const required = requiredBy(v1Router, op.method, urlOf(op.path));
      expect(required, "no route answers it").toBeDefined();
      const authenticated = handlersOf(
        v1Router,
        op.method,
        urlOf(op.path)
      ).includes(authenticate);
      expect(authenticated, "public exactly when listed").toBe(
        !(op.operationId in PUBLIC)
      );
      if (op.operationId in UNGUARDED || op.operationId in PUBLIC) {
        expect(required).toEqual([]);
      } else {
        expect(
          required!.length,
          "no guard names its permissions"
        ).toBeGreaterThan(0);
      }
    }
  );

  it.each(v1.map((op) => [op.operationId, op] as const))(
    "%s states in its BearerAuth scopes what its guards require",
    (_id, op) => {
      const required = requiredBy(v1Router, op.method, urlOf(op.path))!;
      expect(op.security, "declares no security").not.toBeNull();
      if (op.operationId in PUBLIC) {
        expect(op.security).toEqual([]);
        return;
      }
      expect(
        sameAlternatives(op.security!, required.length ? required : [[]])
      ).toBe(true);
    }
  );

  it("declares security on every operation, and none for the health probes and the public routes alone", () => {
    const publicOnes = operations
      .filter((op) => op.security !== null && op.security.length === 0)
      .map((op) => op.path)
      .sort();
    expect(publicOnes).toEqual(
      [
        "/health/live",
        "/health/ready",
        ...v1.filter((op) => op.operationId in PUBLIC).map((op) => op.path),
      ].sort()
    );
    expect(operations.filter((op) => op.security === null)).toEqual([]);
  });
});
