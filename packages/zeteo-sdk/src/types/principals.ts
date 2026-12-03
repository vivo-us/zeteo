import type { ListOptions, PrincipalType } from "./common.js";

export interface PrincipalRef {
  type: PrincipalType;
  id: string;
}

/** `inactive` is a deactivated user or archived group; `orphaned`, one tereo does not have. */
export type DirectoryPrincipalStatus = "active" | "inactive" | "orphaned";

export interface Principal {
  type: PrincipalType;
  id: string;
  /** Null when the principal is orphaned. */
  name: string | null;
  /** Users only; null when the user is orphaned. */
  email?: string | null;
  status: DirectoryPrincipalStatus;
}

/**
 * The whole directory, a page at a time: every user and group, by name (one
 * without a name last), narrowed by `filter.type` and `filter.name`.
 */
export type ListPrincipalsOptions = Omit<
  ListOptions<"name", { type?: PrincipalType; name?: { contains: string } }>,
  "includeTotal"
>;

/**
 * A search for users or groups by name: a page of those whose name (a user's
 * email too) contains `name`. Tereo cannot page under zeteo's order, so each
 * call reads up to 500 matches and cuts the page from them; the others are
 * not reachable.
 */
export interface SearchPrincipalsOptions extends Omit<
  ListOptions<"name">,
  "filter" | "includeTotal"
> {
  type: PrincipalType;
  /** 2 to 100 characters the name (or a user's email) contains. */
  name: string;
}

export interface Me {
  id: string;
  type: "user" | "service";
  name: string | null;
  email: string | null;
  /** Held permissions starting with `zeteo.` (and a bare `admin`), sorted. */
  permissions: string[];
}
