// Field for field the OpenAPI `PrincipalLimit`, `CreatePrincipalLimitRequest`
// and `UpdatePrincipalLimitRequest` schemas.
import type { PrincipalStatus, PrincipalType } from "@/components/principals";

export interface PrincipalLimit {
  id: string;
  principalType: PrincipalType;
  principalId: string;
  principalStatus: PrincipalStatus;
  queryConcurrency: number | null;
  exportConcurrency: number | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreatePrincipalLimit {
  principalType: PrincipalType;
  principalId: string;
  queryConcurrency?: number;
  exportConcurrency?: number;
}

export interface UpdatePrincipalLimit {
  queryConcurrency?: number | null;
  exportConcurrency?: number | null;
}

export interface LimitFilters {
  principalType?: PrincipalType;
  principalId?: string;
}

export const LIMIT_FIELDS = [
  { key: "queryConcurrency", label: "Queries at once", min: 1, max: 100 },
  { key: "exportConcurrency", label: "Exports at once", min: 1, max: 10 },
] as const;
