// @module-tag unit
// @module-tag platform
import { operationsOf } from "../support/pure/openapiSecurity.js";
import { describe, expect, it } from "vitest";
import { fileURLToPath } from "url";
import { readFileSync } from "fs";
import path from "path";

// Standards 5.10: every route has an OpenAPI operation. routeGuards checks
// the other way (every operation has a route); this one reads the routers'
// wiring from src/routes, whose folders mirror the URL (routeLayout), and
// finds each route's method and path in the bundle.

const ROUTES = fileURLToPath(new URL("../../routes", import.meta.url));
const SPEC = readFileSync(
  new URL("../../../openapi/bundled-openapi.yaml", import.meta.url),
  "utf8"
);

const VERB = /\.(get|post|put|patch|delete)\(\s*"([^"]*)"/g;
const MOUNT = /\.use\(\s*"([^"]*)",\s*(\w+)\s*\)/g;
const IMPORT = /import (\w+) from "\.\/(.+)\/index\.js";/g;

const join = (a: string, b: string) =>
  `${a}/${b}`.replace(/\/+/g, "/").replace(/(.)\/$/, "$1");

/** `/sources/:sourceId` and `/sources/{sourceId}` alike: `/sources/{}`. */
const shape = (p: string) => p.replace(/:\w+/g, "{}").replace(/\{\w+\}/g, "{}");

/** Every route the router in `dir` registers, its sub-routers' included, under `prefix`. */
const routesIn = (
  dir: string,
  prefix: string
): { method: string; path: string }[] => {
  const source = readFileSync(path.join(dir, "index.ts"), "utf8");
  const routers = new Map(
    [...source.matchAll(IMPORT)].map((m) => [m[1]!, m[2]!])
  );
  const found = [...source.matchAll(VERB)].map((m) => ({
    method: m[1]!,
    path: join(prefix, m[2]!),
  }));
  for (const [, mount, name] of source.matchAll(MOUNT)) {
    const sub = routers.get(name!);
    if (sub) found.push(...routesIn(path.join(dir, sub), join(prefix, mount!)));
  }
  return found;
};

const routes = routesIn(ROUTES, "/");
const documented = new Set(
  operationsOf(SPEC).map((op) => `${op.method} ${shape(op.path)}`)
);

describe("every route in the OpenAPI", () => {
  it("finds the routes", () => {
    expect(routes.length).toBeGreaterThan(100);
  });

  it.each(routes.map((r) => [`${r.method.toUpperCase()} ${r.path}`, r]))(
    "%s has an operation",
    (_name, route) => {
      expect(documented.has(`${route.method} ${shape(route.path)}`)).toBe(true);
    }
  );
});
