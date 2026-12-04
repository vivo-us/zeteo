import type { IdFilter, ListOptions, PrincipalType } from "./common.js";
import type { PrincipalStatus } from "./grants.js";

export interface PrincipalLimit {
  id: string;
  principalType: PrincipalType;
  principalId: string;
  principalStatus: PrincipalStatus;
  queryConcurrency: number | null;
  exportConcurrency: number | null;
  createdBy: string;
  createdAt: string;
  /** Who last changed it; its creator until someone does. */
  updatedBy: string;
  updatedAt: string;
}

/** At least one of `queryConcurrency` and `exportConcurrency`. */
export interface CreatePrincipalLimitRequest {
  principalType: PrincipalType;
  principalId: string;
  /** 1 to 100. */
  queryConcurrency?: number;
  /** 1 to 10. */
  exportConcurrency?: number;
}

/** At least one field; `null` clears a limit. */
export interface UpdatePrincipalLimitRequest {
  queryConcurrency?: number | null;
  exportConcurrency?: number | null;
}

export type ListPrincipalLimitsOptions = ListOptions<
  "createdAt" | "updatedAt",
  { principalType?: IdFilter<PrincipalType>; principalId?: IdFilter }
>;
