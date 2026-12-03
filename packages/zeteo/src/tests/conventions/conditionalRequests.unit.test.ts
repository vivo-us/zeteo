// @module-tag unit
// @module-tag platform
import { operationsOf } from "../support/pure/openapiSecurity.js";
import { conditionalOf } from "../../middleware/conditional.js";
import { isIdempotent } from "../../middleware/idempotency.js";
import { handlersOf } from "../support/pure/routeGuards.js";
import v1Router from "../../routes/v1/index.js";
import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";

// Retries and concurrent edits (docs/concurrency.md): every `POST` under /v1
// takes an `Idempotency-Key`, every single-resource `GET` sends an `ETag`
// and every update (`PUT`, `PATCH`, `DELETE`) takes `If-Match`, unless the
// operation is listed here with the reason. The OpenAPI document says so for
// each operation it covers.

const SPEC = readFileSync(
  new URL("../../../openapi/bundled-openapi.yaml", import.meta.url),
  "utf8"
);
const operations = operationsOf(SPEC).filter((op) =>
  op.path.startsWith("/v1/")
);

/** The spec's text of one operation, from its method line to the next. */
const blockOf = (method: string, path: string): string => {
  const lines = SPEC.split("\n");
  const start = lines.findIndex((l) => l === `  ${path}:`);
  const from = lines.findIndex((l, i) => i > start && l === `    ${method}:`);
  let to = from + 1;
  while (to < lines.length && !/^ {0,4}\S/.test(lines[to])) to++;
  return lines.slice(from, to).join("\n");
};

/** `POST`s without an `Idempotency-Key`, with the reason. */
const NO_KEY: Record<string, string> = {
  runQuery: "a read: running it again changes nothing",
  exportQuery: "a read, streamed: it cannot be kept to replay",
  exportSavedQuery: "a read, streamed: it cannot be kept to replay",
  runSavedQuery: "a read: running it again changes nothing but a run's time",
  runDashboard: "a read, streamed: it cannot be kept to replay",
  previewMeasure: "a read: nothing is stored",
  previewMetric: "a read: nothing is stored",
  previewSavedPanel: "a read: nothing is stored",
  lookupPrincipals:
    "a read: a lookup of people and groups, a POST for its body",
  testSource: "a probe of a source's login: it stores nothing to repeat",
  createUpload:
    "a multipart file that expires unused: a retry stages an independent upload",
};

/** Updates without `If-Match`, with the reason. */
const NO_IF_MATCH: Record<string, string> = {
  updateRelation:
    "a relation has no single-resource GET to take a version from",
  deleteRelation:
    "a relation has no single-resource GET to take a version from",
  updateIdentityKey:
    "an identity key has no single-resource GET to take a version from",
  deleteIdentityKey:
    "an identity key has no single-resource GET to take a version from",
  deleteIdentityValue:
    "an identity value has no GET: deleting what is gone is already a 404",
  deleteUpload: "a staged upload has no GET, and expires on its own",
};

/** `GET`s of one resource without an `ETag`, with the reason. */
const NO_ETAG: Record<string, string> = {
  getMergedColumns: "a computed list of the columns a merge would have",
  listTables: "a list: pages of resources, each with its own version",
  listRelations: "a list: pages of resources, each with its own version",
  listMeasures: "a list: pages of resources, each with its own version",
  listMetrics: "a list: pages of resources, each with its own version",
  listIdentityValues: "a list: pages of resources, each with its own version",
  listMissingIdentityValues: "a computed report, not a stored resource",
  listSavedQueryDashboards: "a computed report, not a stored resource",
};

const urlOf = (path: string) =>
  path
    .slice("/v1".length)
    .replace(/\{\w+\}/g, "11111111-1111-4111-8111-111111111111");

const chain = (method: string, path: string) =>
  handlersOf(v1Router, method, urlOf(path));

const posts = operations.filter((op) => op.method === "post");
const updates = operations.filter((op) =>
  ["put", "patch", "delete"].includes(op.method)
);
const singleGets = operations.filter(
  (op) =>
    op.method === "get" &&
    (/\}$/.test(op.path) ||
      ["/v1/calendar", "/v1/connections/google"].includes(op.path) ||
      /\/(shares|measure-editors)$/.test(op.path) ||
      op.operationId in NO_ETAG)
);

describe("conditional requests and idempotency", () => {
  it("finds the operations", () => {
    expect(posts.length).toBeGreaterThan(20);
    expect(updates.length).toBeGreaterThan(30);
    expect(singleGets.length).toBeGreaterThan(15);
  });

  it.each(posts.map((op) => [op.operationId, op] as const))(
    "%s takes an Idempotency-Key, or is listed without one",
    (_id, op) => {
      const covered = chain("post", op.path).some(isIdempotent);
      const block = blockOf("post", op.path);
      if (op.operationId in NO_KEY) {
        expect(covered, "listed, but idempotent").toBe(false);
        expect(block).not.toContain("IdempotencyKeyParam");
      } else {
        expect(covered, "no idempotent middleware on the route").toBe(true);
        expect(block, "the spec names no Idempotency-Key").toContain(
          "#/components/parameters/IdempotencyKeyParam"
        );
        expect(block).toContain("'409'");
      }
    }
  );

  it.each(updates.map((op) => [op.operationId, op] as const))(
    "%s takes an If-Match, or is listed without one",
    (_id, op) => {
      const covered = chain(op.method, op.path).some(
        (h) => conditionalOf(h) === "ifMatch"
      );
      const block = blockOf(op.method, op.path);
      if (op.operationId in NO_IF_MATCH) {
        expect(covered, "listed, but conditional").toBe(false);
        expect(block).not.toContain("IfMatchParam");
      } else {
        expect(covered, "no ifMatch on the route").toBe(true);
        expect(block, "the spec names no If-Match").toContain(
          "#/components/parameters/IfMatchParam"
        );
        expect(block, "the spec has no 412").toContain("'412'");
      }
    }
  );

  it.each(singleGets.map((op) => [op.operationId, op] as const))(
    "%s sends an ETag, or is listed without one",
    (_id, op) => {
      const covered = chain("get", op.path).some(
        (h) => conditionalOf(h) === "etag"
      );
      const block = blockOf("get", op.path);
      if (op.operationId in NO_ETAG) {
        expect(covered, "listed, but sends one").toBe(false);
      } else {
        expect(covered, "no withEtag on the route").toBe(true);
        expect(block, "the spec shows no ETag header").toContain("ETagHeader");
      }
    }
  );

  it("lists no operation that no longer exists", () => {
    const ids = new Set(operations.map((op) => op.operationId));
    for (const name of [
      ...Object.keys(NO_KEY),
      ...Object.keys(NO_IF_MATCH),
      ...Object.keys(NO_ETAG),
    ]) {
      expect(ids.has(name), name).toBe(true);
    }
  });
});
