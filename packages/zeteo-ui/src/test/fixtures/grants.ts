import type { Grant } from "@/features/grants/api/types";
import { SOURCE_ID } from "./sources";
import { ORDERS_ID } from "./tables";

export const GRANT_ID = "e1111111-1c7a-4a53-9d0e-6a3b1f2c4d01";
export const USER_ID = "b1111111-1c7a-4a53-9d0e-6a3b1f2c4d01";
export const GROUP_ID = "b2222222-1c7a-4a53-9d0e-6a3b1f2c4d02";

export const makeGrant = (over: Partial<Grant> = {}): Grant => ({
  id: GRANT_ID,
  principalType: "user",
  principalId: USER_ID,
  principalStatus: "active",
  source: { id: SOURCE_ID, slug: "orders" },
  table: {
    id: ORDERS_ID,
    schemaName: "public",
    name: "orders",
    missing: false,
  },
  allColumns: true,
  columns: [],
  rowAccess: "unlimited_default",
  rowRuleProblems: [],
  createdBy: "b9999999-1c7a-4a53-9d0e-6a3b1f2c4d09",
  createdAt: "2026-11-01T10:00:00.000Z",
  updatedAt: "2026-11-01T10:00:00.000Z",
  ...over,
});
