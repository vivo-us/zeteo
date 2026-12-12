/** One page of a list. `total` is there only when the call asked for it with `includeTotal`. */
export interface Page<T> {
  data: T[];
  /** Whether a page follows this one. */
  hasMore: boolean;
  /** The page size the server used. */
  limit: number;
  /** Opaque; the cursor of the page after this one, null on the last. */
  nextCursor: string | null;
  /** Opaque; the cursor of the page before this one, null on the first. */
  prevCursor: string | null;
  /** The rows the filters match across every page; only with `includeTotal: true`, and only on lists that count. */
  total?: number;
}

/** What one field is compared with: `equals` is the default, `in` is a list. */
export type FilterOperator =
  | "equals"
  | "in"
  | "contains"
  | "startsWith"
  | "endsWith"
  | "gt"
  | "gte"
  | "lt"
  | "lte";

/** A bare value is `equals`; an array is `in`. */
export type IdFilter<T extends string = string> =
  T | T[] | { equals?: T; in?: T[] };

/** Text matches ignoring case; `%`, `_` and `\` are taken literally. */
export type TextFilter<T extends string = string> =
  | T
  | T[]
  | {
      equals?: T;
      in?: T[];
      contains?: string;
      startsWith?: string;
      endsWith?: string;
    };

/** A date or timestamp (ISO 8601) or a number compared by order. */
export type RangeFilter<T extends string | number = string> =
  T | { equals?: T; gt?: T; gte?: T; lt?: T; lte?: T };

export type SortDirection = "asc" | "desc";

/**
 * Paging, order and filters shared by every list. `Sort` names the fields the
 * list sorts by and `Filter` the fields it filters on (the API's
 * `docs/lists.md` has them); a field the list does not allow is a 400.
 */
export interface ListOptions<
  Sort extends string = string,
  Filter extends object = object,
> {
  /** 1 to 200; the API's default is 50. */
  limit?: number;
  /** The `nextCursor` (or `prevCursor`) of a page already read; omit it for the first. Valid only with the same `sort`, `sortDir` and filters. */
  cursor?: string;
  sort?: Sort;
  sortDir?: SortDirection;
  filter?: Filter;
  /** Adds `total` to the page, on the lists that count; ask on the first page only. */
  includeTotal?: boolean;
}

/** The normalised type; `nativeType` keeps the database's own name. */
export type ColumnType =
  "text" | "number" | "boolean" | "date" | "timestamp" | "json" | "other";

export type PrincipalType = "user" | "group";

export type SourceType = "postgres" | "azure-sql" | "upload";

/** The admin UI's settings, `GET /v1/ui-config`: public. */
export interface UiConfig {
  /** The Tereo origin the browser signs in with. */
  tereoUrl: string;
  /** The admin UI's login client id in Tereo. */
  clientId: string;
  /** Whether Uploads are on. */
  uploads: boolean;
  /** Whether managed tables are on. */
  managed: boolean;
}

export interface HealthStatus {
  status: "ok" | "draining";
  timestamp: string;
}
