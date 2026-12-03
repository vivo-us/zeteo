import { listQuery, searchQuery } from "../listQuery.js";
import { send, type CallContext } from "../send.js";
import type { Page } from "../types/common.js";
import type {
  ListPrincipalsOptions,
  Principal,
  PrincipalRef,
  SearchPrincipalsOptions,
} from "../types/principals.js";

export const principalsCalls = (ctx: CallContext) => ({
  /** A page of the users or groups whose name contains `name`; `zeteo.grants.read`, 60 searches a minute. */
  search: (options: SearchPrincipalsOptions): Promise<Page<Principal>> =>
    send(ctx, { op: "searchPrincipals", query: searchQuery(options) }),
  /** Every user and group, a page at a time; `zeteo.grants.read`. Counted as a search. */
  all: (options?: ListPrincipalsOptions): Promise<Page<Principal>> =>
    send(ctx, { op: "listAllPrincipals", query: listQuery(options) }),
  // A POST that changes nothing: no `once`, so a 5xx is repeated like a GET's.
  lookup: (principals: PrincipalRef[]): Promise<{ data: Principal[] }> =>
    send(ctx, { op: "lookupPrincipals", body: { principals } }),
});
