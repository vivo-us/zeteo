import type { PrincipalLimit } from "@/features/limits/api/types";

export const LIMIT_ID = "f1111111-1c7a-4a53-9d0e-6a3b1f2c4d01";
export const LIMIT_USER_ID = "b1111111-1c7a-4a53-9d0e-6a3b1f2c4d01";
export const LIMIT_GROUP_ID = "b2222222-1c7a-4a53-9d0e-6a3b1f2c4d02";

export const makeLimit = (
  over: Partial<PrincipalLimit> = {}
): PrincipalLimit => ({
  id: LIMIT_ID,
  principalType: "user",
  principalId: LIMIT_USER_ID,
  principalStatus: "active",
  queryConcurrency: 8,
  exportConcurrency: 3,
  createdBy: "b9999999-1c7a-4a53-9d0e-6a3b1f2c4d09",
  createdAt: "2026-11-01T10:00:00.000Z",
  updatedAt: "2026-11-01T10:00:00.000Z",
  ...over,
});
