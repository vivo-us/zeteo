// @module-tag unit
// @module-tag platform
import { savedQueryUsesList } from "../../routes/v1/saved-queries/saved-query/dashboards/schemas.js";
import { identityValuesList } from "../../routes/v1/identity-keys/identity-key/values/schemas.js";
import { missingValuesList } from "../../routes/v1/identity-keys/identity-key/missing/schemas.js";
import { relationsList } from "../../routes/v1/sources/source/relations/schemas.js";
import { principalLimitsList } from "../../routes/v1/principal-limits/schemas.js";
import { measuresList } from "../../routes/v1/sources/source/measures/schemas.js";
import { metricsList } from "../../routes/v1/sources/source/metrics/schemas.js";
import { tablesList } from "../../routes/v1/sources/source/tables/schemas.js";
import { identityKeysList } from "../../routes/v1/identity-keys/schemas.js";
import { myRunsList, runsList } from "../../routes/v1/runs/schemas.js";
import { sourcesList } from "../../routes/v1/sources/schemas.js";
import { editorsList, sharesList } from "../../sharing/list.js";
import { savedQueriesList } from "../../saved-queries/list.js";
import { grantsList } from "../../routes/v1/grants/schemas.js";
import { savedPanelsList } from "../../saved-panels/list.js";
import { principalsList } from "../../principals/page.js";
import { dashboardsList } from "../../dashboards/list.js";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

// Standards 5.15: a list's OpenAPI names its `sort` fields, its `filter[...]`
// fields and, per field, its operators, and offers `includeTotal` only where
// the list does. The bundle is checked against the lists themselves.

const BUNDLE = readFileSync(
  new URL("../../../openapi/bundled-openapi.yaml", import.meta.url),
  "utf8"
);

const LISTS = {
  listGrants: grantsList,
  listPrincipalLimits: principalLimitsList,
  listIdentityKeys: identityKeysList,
  listIdentityValues: identityValuesList,
  listSources: sourcesList,
  listTables: tablesList,
  listRelations: relationsList,
  listRuns: runsList,
  listMyRuns: myRunsList,
  listSavedQueries: savedQueriesList,
  listDashboards: dashboardsList,
  listSavedPanels: savedPanelsList,
  searchPrincipals: principalsList,
  searchMyPrincipals: principalsList,
  listAllPrincipals: principalsList,
  listAllMyPrincipals: principalsList,
  listMeasures: measuresList,
  listMetrics: metricsList,
  listMeasureEditors: editorsList,
  listSavedQueryShares: sharesList,
  listDashboardShares: sharesList,
  listSavedPanelShares: sharesList,
  listSavedQueryDashboards: savedQueryUsesList,
  listMissingIdentityValues: missingValuesList,
};

interface Parameter {
  name?: string;
  ref?: string;
  enum: string[];
  default?: string;
}

/** The parameters of the operation `operationId`, read from the bundle's block style. */
const parametersOf = (operationId: string): Parameter[] => {
  const at = BUNDLE.indexOf(`operationId: ${operationId}\n`);
  expect(at, operationId).toBeGreaterThan(-1);
  const rest = BUNDLE.slice(at);
  const block = rest.slice(0, rest.indexOf("\n      responses:"));
  return block
    .split(/\n {8}- /)
    .slice(1)
    .map((entry) => ({
      name: /^name: (\S+)/m.exec(entry)?.[1],
      ref: /\$ref: '#\/components\/parameters\/(\w+)'/.exec(entry)?.[1],
      enum: [
        ...(/enum:\n((?: +- \S+\n?)+)/.exec(entry)?.[1] ?? "").matchAll(
          /- (\S+)/g
        ),
      ].map((m) => m[1]!),
      default: /^ +default: (\S+)/m.exec(entry)?.[1],
    }));
};

describe("the lists in the OpenAPI", () => {
  it.each(Object.entries(LISTS))(
    "%s names what its list allows",
    (id, list) => {
      const params = parametersOf(id);
      const named = (name: string) => params.find((p) => p.name === name);
      const refs = params.flatMap((p) => (p.ref ? [p.ref] : []));
      expect(refs).toEqual(
        expect.arrayContaining(["LimitParam", "CursorParam"])
      );
      expect(refs.includes("IncludeTotalParam"), "includeTotal").toBe(
        list.spec.total
      );
      expect(named("sort")?.enum).toEqual(list.spec.sorts);
      expect(named("sort")?.default).toBe(list.spec.defaultSort);
      expect(named("sortDir")?.default).toBe(list.spec.defaultDir);
      const filters = params
        .flatMap((p) =>
          p.name &&
          /^filter\[\w+\]$/.test(p.name) &&
          !/_(op|gte?|lte?)\]$/.test(p.name)
            ? [p.name]
            : []
        )
        .map((n) => n.slice(7, -1))
        .sort();
      expect(filters).toEqual(Object.keys(list.spec.filters).sort());
      for (const [field, operators] of Object.entries(list.spec.filters)) {
        expect(named(`filter[${field}_op]`)?.enum, field).toEqual(operators);
      }
    }
  );

  it("limits a page to 200 rows", () => {
    for (const list of Object.values(LISTS)) {
      expect(list.spec.maxLimit).toBe(200);
    }
    expect(BUNDLE).toMatch(/LimitParam:[\s\S]*?maximum: 200\n\s+default: 50/);
  });
});
