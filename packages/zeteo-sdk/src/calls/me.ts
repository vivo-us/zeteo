import type { ListMyRunsOptions, QueryRun } from "../types/runs.js";
import { listQuery, searchQuery } from "../listQuery.js";
import { send, type CallContext } from "../send.js";
import type { Me } from "../types/principals.js";
import type { Page } from "../types/common.js";
import type {
  ListPrincipalsOptions,
  Principal,
  SearchPrincipalsOptions,
} from "../types/principals.js";

export const meCalls = (ctx: CallContext) => ({
  get: (): Promise<Me> => send(ctx, { op: "getMe" }),
  /** The caller's own runs, whoever's token the call carries. */
  runs: (options?: ListMyRunsOptions): Promise<Page<QueryRun>> =>
    send(ctx, { op: "listMyRuns", query: listQuery(options) }),
  /** Users and groups the caller may share a saved query with: a page of those whose name contains `name`. */
  principals: (options: SearchPrincipalsOptions): Promise<Page<Principal>> =>
    send(ctx, { op: "searchMyPrincipals", query: searchQuery(options) }),
  /** Every user and group the caller may share with, a page at a time. Counted as a search. */
  allPrincipals: (options?: ListPrincipalsOptions): Promise<Page<Principal>> =>
    send(ctx, { op: "listAllMyPrincipals", query: listQuery(options) }),
});
