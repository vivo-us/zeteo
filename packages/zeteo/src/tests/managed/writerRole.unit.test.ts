// @module-tag unit
// @module-tag platform
import type { LimitedRoleFacts } from "../../uploads/readerRole.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fakeEnv = vi.hoisted(
  () => ({}) as { UPLOADS_READER_URL?: string; MANAGED_WRITER_URL?: string }
);
vi.mock("../../env.js", () => ({ default: fakeEnv }));
const warn = vi.hoisted(() => vi.fn());
vi.mock("../../utils/logger.js", () => ({ logger: { warn } }));

const {
  assertManagedOn,
  roleOverlapProblem,
  warnManagedWithoutUploads,
  writerProblem,
  writerRoleName,
} = await import("../../managed/writerRole.js");
const { limitedRoleProblem } = await import("../../uploads/readerRole.js");
const { ManagedTablesNotConfiguredError } =
  await import("../../utils/errors.js");

const clean: LimitedRoleFacts = {
  db: "zeteo",
  role: "zeteo_managed_writer",
  superuser: false,
  bypassrls: false,
  createrole: false,
  createdb: false,
  replication: false,
  member_of: [],
  usable: [],
  temp: false,
  create: false,
  create_on: [],
  owns: 0,
};

const check = (facts: Partial<LimitedRoleFacts>) =>
  writerProblem({ ...clean, ...facts }, "zeteo", "zeteo_managed_writer");

describe("writerProblem", () => {
  it("accepts a login that holds only its own grants", () => {
    expect(check({})).toBeNull();
  });

  it("refuses another database", () => {
    expect(check({ db: "other" })).toMatch(
      /MANAGED_WRITER_URL must name Zeteo's own database "zeteo", not "other"/
    );
  });

  it("refuses another role than the one granted to", () => {
    expect(check({ role: "someone" })).toMatch(
      /managed writer role "someone" must sign in as "zeteo_managed_writer"/
    );
  });

  it("refuses a superuser and a role that bypasses row security", () => {
    expect(check({ superuser: true })).toMatch(/superuser or bypass/);
    expect(check({ bypassrls: true })).toMatch(/superuser or bypass/);
  });

  it("refuses a member of a role", () => {
    expect(check({ member_of: ["pg_read_all_data"] })).toMatch(
      /member of any role \(pg_read_all_data\)/
    );
  });

  it("refuses use of a Zeteo schema", () => {
    expect(check({ usable: ["grants", "core"] })).toMatch(
      /must not use the schemas grants, core/
    );
  });

  it("refuses TEMP or CREATE on the database", () => {
    expect(check({ temp: true })).toMatch(/TEMP or CREATE/);
    expect(check({ create: true })).toMatch(/TEMP or CREATE/);
  });

  it("refuses a role that may create roles or databases, or replicate", () => {
    for (const facts of [
      { createrole: true },
      { createdb: true },
      { replication: true },
    ]) {
      expect(check(facts)).toMatch(/create roles or databases, or replicate/);
    }
  });

  it("refuses CREATE on any schema", () => {
    expect(check({ create_on: ["public", "zu_x"] })).toMatch(
      /CREATE on the schemas public, zu_x/
    );
  });

  it("refuses a role that owns any object", () => {
    expect(check({ owns: 1 })).toMatch(/must own nothing; it owns 1 object /);
    expect(check({ owns: 3 })).toMatch(/owns 3 objects/);
  });

  it("holds the reader to the same checks", () => {
    const reader = (facts: Partial<LimitedRoleFacts>) =>
      limitedRoleProblem(
        { ...clean, role: "reader", ...facts },
        {
          own: "zeteo",
          expected: "reader",
          label: "The uploads reader role",
          envName: "UPLOADS_READER_URL",
        }
      );
    expect(reader({})).toBeNull();
    expect(reader({ createdb: true })).toMatch(/create roles or databases/);
    expect(reader({ create_on: ["zu_x"] })).toMatch(/CREATE on the schemas/);
    expect(reader({ owns: 2 })).toMatch(/must own nothing/);
  });

  it("shares its checks with the reader's", () => {
    const facts = { ...clean, member_of: ["x"] };
    expect(writerProblem(facts, "zeteo", clean.role)).toBe(
      limitedRoleProblem(facts, {
        own: "zeteo",
        expected: clean.role,
        label: "The managed writer role",
        envName: "MANAGED_WRITER_URL",
      })
    );
  });
});

describe("roleOverlapProblem", () => {
  it("refuses the writer and the reader being the same role", () => {
    expect(roleOverlapProblem("zeteo_x", "zeteo_x")).toMatch(
      /must not be the same role/
    );
  });

  it("accepts two roles, and a reader that is off", () => {
    expect(roleOverlapProblem("w", "r")).toBeNull();
    expect(roleOverlapProblem("w", undefined)).toBeNull();
  });
});

describe("writerRoleName and assertManagedOn", () => {
  beforeEach(() => {
    delete fakeEnv.UPLOADS_READER_URL;
    delete fakeEnv.MANAGED_WRITER_URL;
  });

  it("is off when the writer URL is unset, with a 404", () => {
    fakeEnv.UPLOADS_READER_URL = "postgresql://r@x/y";
    expect(() => assertManagedOn()).toThrow(ManagedTablesNotConfiguredError);
    expect(() => writerRoleName()).toThrow(ManagedTablesNotConfiguredError);
    const err = new ManagedTablesNotConfiguredError();
    expect(err.statusCode).toBe(404);
    expect(err.code).toBe("managed_tables_not_configured");
  });

  it("is off when uploads are off", () => {
    fakeEnv.MANAGED_WRITER_URL = "postgresql://w@x/y";
    expect(() => assertManagedOn()).toThrow(ManagedTablesNotConfiguredError);
  });

  it("is on with both URLs, and names the role from the URL", () => {
    fakeEnv.UPLOADS_READER_URL = "postgresql://r@x/y";
    fakeEnv.MANAGED_WRITER_URL = "postgresql://zeteo_managed_writer:p%40ss@x/y";
    expect(() => assertManagedOn()).not.toThrow();
    expect(writerRoleName()).toBe("zeteo_managed_writer");
  });
});

describe("warnManagedWithoutUploads", () => {
  beforeEach(() => {
    warn.mockClear();
    delete fakeEnv.UPLOADS_READER_URL;
    delete fakeEnv.MANAGED_WRITER_URL;
  });

  it("warns when a writer URL is set without a reader URL", () => {
    fakeEnv.MANAGED_WRITER_URL = "postgresql://w:p@h:5432/zeteo";
    expect(warnManagedWithoutUploads()).toBe(true);
    expect(warn).toHaveBeenCalledOnce();
  });

  it("is silent when uploads are on or no writer URL is set", () => {
    expect(warnManagedWithoutUploads()).toBe(false);
    fakeEnv.MANAGED_WRITER_URL = "postgresql://w:p@h:5432/zeteo";
    fakeEnv.UPLOADS_READER_URL = "postgresql://r:p@h:5432/zeteo";
    expect(warnManagedWithoutUploads()).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });
});
