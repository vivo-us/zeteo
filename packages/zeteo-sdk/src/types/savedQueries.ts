import type { Query } from "./query.js";
import type {
  IdFilter,
  ListOptions,
  PrincipalType,
  RangeFilter,
  TextFilter,
} from "./common.js";

/**
 * A saved query as the viewer sees it. `source` and `query` are absent, not
 * null, unless the viewer may run it (`accessible`); a viewer who may read
 * sources sees `source` regardless.
 */
export interface SavedQuery {
  id: string;
  name: string;
  description: string;
  owner: { id: string; name: string | null };
  /** Whether the viewer may run it now, planned against what they are granted. */
  accessible: boolean;
  createdAt: string;
  updatedAt: string;
  /** When it was shared with the viewer; present only when it was. */
  sharedAt?: string;
  /** Whether its owner offers it to dashboards, in the organization they are signed in to. */
  availableForDashboards: boolean;
  /** The last run by anyone. */
  lastRunAt: string | null;
  /** The viewer's own last run. */
  youLastRanAt: string | null;
  source?: { id: string; slug: string };
  query?: Query;
  /** Present only when the viewer may see the share list. */
  shareCount?: number;
  /** On a single read, for its owner and `zeteo.saved_queries.read`: what is built on it. */
  usedBy?: { dashboards: number; savedPanels: number };
}

export interface ListSavedQueriesOptions extends ListOptions<
  "createdAt" | "updatedAt" | "name",
  {
    name?: TextFilter;
    /** `scope: "all"` only; also needs `zeteo.sources.read`. */
    sourceId?: IdFilter;
    /** `scope: "all"` only. */
    ownerId?: IdFilter;
    /** `scope: "all"` only. */
    sharedWithUserId?: IdFilter;
    /** `scope: "all"` only. */
    sharedWithGroupId?: IdFilter;
    createdAt?: RangeFilter;
    updatedAt?: RangeFilter;
  }
> {
  /**
   * `mine` (the default), `shared` with the caller, `available` (offered to
   * dashboards in the caller's organization, not the caller's own), or `all`
   * (`zeteo.saved_queries.read`).
   */
  scope?: "mine" | "shared" | "available" | "all";
}

export interface CreateSavedQueryRequest {
  /** 1 to 100 characters, trimmed; unique per owner, whatever the case. */
  name: string;
  /** At most 2000 characters; the API's default is `""`. */
  description?: string;
  query: Query;
}

/** At least one field. */
export interface UpdateSavedQueryRequest {
  name?: string;
  description?: string;
  query?: Query;
  /** Offers it to dashboards, or withdraws it. */
  availableForDashboards?: boolean;
}

/** A dashboard or saved panel built on a saved query. */
export interface SavedQueryUse {
  type: "dashboard" | "saved_panel";
  id: string;
  name: string;
  owner: { id: string; name: string | null };
}

export interface CopySavedQueryRequest {
  name: string;
}

/** The paging a run or export may give in place of the stored `limit` and `offset`. */
export interface SavedQueryPaging {
  limit?: number;
  offset?: number;
}

export interface SharePrincipal {
  type: PrincipalType;
  id: string;
}

export interface SavedQueryShare {
  type: PrincipalType;
  id: string;
  /** Null when the directory could not name it. */
  name: string | null;
  /** Users only. */
  email?: string | null;
  sharedAt: string;
}

/** The whole share list, as a replacement answers it. */
export interface SavedQueryShares {
  data: SavedQueryShare[];
}

/** The shares of a saved query, dashboard or saved panel, a page at a time. */
export type ListSharesOptions = ListOptions<
  "name" | "sharedAt",
  { type?: IdFilter<PrincipalType>; name?: TextFilter }
>;

export type ListSavedQueryUsesOptions = ListOptions<
  "name" | "type",
  { type?: IdFilter<SavedQueryUse["type"]>; name?: TextFilter }
>;

export interface ReplaceSharesResponse {
  data: SavedQueryShare[];
  /** Each user newly added who could not run the saved query. */
  warnings: { type: "user"; id: string; accessible: false }[];
}

export interface TransferSavedQueryRequest {
  userId: string;
  /** The previous owner keeps a direct share; the API's default is true. */
  keepAccess?: boolean;
}

export interface TransferSavedQueryResponse {
  data: SavedQuery;
  /** Present when the new owner could not run the saved query. */
  warning?: { accessible: false };
}
