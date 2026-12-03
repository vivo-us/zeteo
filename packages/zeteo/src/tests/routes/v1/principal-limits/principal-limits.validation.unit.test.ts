// @module-tag unit
// @module-tag platform
import { UpdatePrincipalLimitSchema } from "../../../../routes/v1/principal-limits/principal-limit/schemas.js";
import { CreatePrincipalLimitSchema } from "../../../../routes/v1/principal-limits/schemas.js";
import { describe, expect, it } from "vitest";

const PRINCIPAL = {
  principalType: "user",
  principalId: "0197d000-0000-7000-8000-000000000001",
};

describe("CreatePrincipalLimitSchema", () => {
  it.each([
    [{ queryConcurrency: 1 }],
    [{ queryConcurrency: 100 }],
    [{ exportConcurrency: 1 }],
    [{ exportConcurrency: 10 }],
    [{ queryConcurrency: 5, exportConcurrency: 2 }],
  ])("accepts %j", (limits) => {
    expect(
      CreatePrincipalLimitSchema.safeParse({ ...PRINCIPAL, ...limits }).success
    ).toBe(true);
  });

  it.each([
    ["neither limit", {}],
    ["a null limit and no other", { queryConcurrency: null }],
    ["queryConcurrency 0", { queryConcurrency: 0 }],
    ["queryConcurrency 101", { queryConcurrency: 101 }],
    ["exportConcurrency 0", { exportConcurrency: 0 }],
    ["exportConcurrency 11", { exportConcurrency: 11 }],
    ["a fraction", { queryConcurrency: 1.5 }],
    ["a string", { queryConcurrency: "3" }],
    ["an unknown field", { queryConcurrency: 3, burst: 1 }],
    [
      "a principal type that is neither",
      { queryConcurrency: 3, principalType: "robot" },
    ],
    [
      "a principal id that is not an id",
      { queryConcurrency: 3, principalId: "nope" },
    ],
  ])("refuses %s", (_, fields) => {
    expect(
      CreatePrincipalLimitSchema.safeParse({ ...PRINCIPAL, ...fields }).success
    ).toBe(false);
  });
});

describe("UpdatePrincipalLimitSchema", () => {
  it.each([
    [{ queryConcurrency: 2 }],
    [{ exportConcurrency: null }],
    [{ queryConcurrency: null, exportConcurrency: 3 }],
  ])("accepts %j", (body) => {
    expect(UpdatePrincipalLimitSchema.safeParse(body).success).toBe(true);
  });

  it.each([
    ["an empty change", {}],
    ["queryConcurrency 101", { queryConcurrency: 101 }],
    ["exportConcurrency 11", { exportConcurrency: 11 }],
    ["a principal", { principalType: "group" }],
  ])("refuses %s", (_, body) => {
    expect(UpdatePrincipalLimitSchema.safeParse(body).success).toBe(false);
  });
});
