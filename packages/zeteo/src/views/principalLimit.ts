import type { PrincipalLimit } from "../../prisma/generated/client/index.js";
import type { PrincipalStatus } from "../grants/principals.js";

export const principalLimitView = (
  row: PrincipalLimit,
  principalStatus: PrincipalStatus
) => ({
  id: row.id,
  principalType: row.principalType,
  principalId: row.principalId,
  principalStatus,
  queryConcurrency: row.queryConcurrency,
  exportConcurrency: row.exportConcurrency,
  createdBy: row.createdBy,
  createdAt: row.createdAt.toISOString(),
  updatedBy: row.updatedBy,
  updatedAt: row.updatedAt.toISOString(),
});

export type PrincipalLimitView = ReturnType<typeof principalLimitView>;
