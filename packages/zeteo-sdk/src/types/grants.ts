import type { ComparedValue, FilterOperators, FilterValue } from "./query.js";
import type {
  IdFilter,
  ListOptions,
  PrincipalType,
  TextFilter,
} from "./common.js";

export type PrincipalStatus = "active" | "orphaned" | "unknown";

/**
 * `unlimited_default` adds the grant's columns and never widens rows when
 * another grant limits them; `all` is every row, overriding other grants'
 * limits; `rule` limits rows to those matching the grant's `rowRule`.
 */
export type RowAccess = "unlimited_default" | "all" | "rule";

/**
 * The caller's own values under an identity key; with `below`, also those of
 * everyone below them in Tereo's reporting lines, at any depth. While Tereo
 * cannot give those, a query reading the table is refused with
 * `503 row_rule_unavailable`.
 */
export interface IdentityRef {
  identity: string;
  below?: boolean;
}

export interface RowRuleOperators extends Omit<
  FilterOperators,
  "eq" | "ne" | "in" | "notIn" | "between" | "gt" | "gte" | "lt" | "lte"
> {
  eq?: Exclude<ComparedValue, { measure: string }> | IdentityRef;
  ne?: Exclude<ComparedValue, { measure: string }> | IdentityRef;
  gt?: Exclude<ComparedValue, { measure: string }>;
  gte?: Exclude<ComparedValue, { measure: string }>;
  lt?: Exclude<ComparedValue, { measure: string }>;
  lte?: Exclude<ComparedValue, { measure: string }>;
  between?: FilterOperators["between"];
  in?: FilterValue[] | IdentityRef;
  notIn?: FilterValue[] | IdentityRef;
}

/**
 * A filter over the grant's own table in the query language's `where` syntax:
 * keys are that table's column names (granted or not), no relation paths. An
 * identity condition that resolves to no values makes the whole rule match no
 * rows.
 */
export type RowRule =
  | { and: RowRule[] }
  | { or: RowRule[] }
  | { not: RowRule }
  | { [column: string]: RowRuleOperators };

/** The rows a grant reaches, as sent. `rowRule` goes with `rule` only. */
export type RowFields =
  | {
      rowAccess: "unlimited_default" | "all";
    }
  | {
      rowAccess: "rule";
      rowRule: RowRule;
      /** Up to 200 characters, shown to callers in place of the generated sentence. */
      rowRuleDescription?: string;
    };

export interface Grant {
  id: string;
  principalType: PrincipalType;
  principalId: string;
  principalStatus: PrincipalStatus;
  source: { id: string; slug: string };
  table: { id: string; schemaName: string; name: string; missing: boolean };
  allColumns: boolean;
  columns: { id: string; name: string; missing: boolean }[];
  /** The grant lets its principal write the rows of the table (a managed table; every column). The owner's grant on a managed table has it. */
  canWrite: boolean;
  /** The owner's grant on an upload source's table; it cannot be removed or narrowed. */
  ownerGrant: boolean;
  rowAccess: RowAccess;
  /** By column names and identity key names; null unless `rowAccess` is `rule`. */
  rowRule: RowRule | null;
  rowRuleDescription: string | null;
  /** What keeps the rule from applying: `column_missing:<name>`, `column_unknown:<id>`, `identity_key_unknown:<id>`. */
  rowRuleProblems: string[];
  createdBy: string;
  createdAt: string;
  /** Who last changed it; its creator until someone does. */
  updatedBy: string;
  updatedAt: string;
}

/** On create, `rowAccess` defaults to `unlimited_default`. */
export type CreateGrantRequest = (
  | {
      principalType: PrincipalType;
      principalId: string;
      tableId: string;
      allColumns: true;
      /** Lets the principal write a managed table's rows; default false. Needs every column (`422 write_grant_needs_all_columns`) and a managed table (`422 table_not_writable`). */
      canWrite?: boolean;
    }
  | {
      principalType: PrincipalType;
      principalId: string;
      tableId: string;
      allColumns: false;
      /** 1 to 500 distinct columns of the table. */
      columnIds: string[];
      /** A write grant covers every column. */
      canWrite?: false;
    }
) &
  (RowFields | { rowAccess?: undefined });

/**
 * Replaces the columns and rows whole. `rowAccess` is required: a body of
 * columns only is refused (400), so it cannot drop a rule by accident.
 */
export type ReplaceGrantRequest = (
  | { allColumns: true; canWrite?: boolean }
  | { allColumns: false; columnIds: string[]; canWrite?: false }
) &
  RowFields;

export interface IdentityKey {
  id: string;
  /** The slug a rule names; never changes. */
  name: string;
  /** What callers read in place of the name. */
  label: string;
  description: string | null;
  /** Values held under the key, all users together. */
  valueCount: number;
  createdBy: string;
  createdAt: string;
  /** Who last changed it; its creator until someone does. */
  updatedBy: string;
  updatedAt: string;
}

/** What `list` returns to a caller holding only `zeteo.uploads.write`. */
export interface IdentityKeyName {
  name: string;
  label: string;
  description: string | null;
}

export interface CreateIdentityKeyRequest {
  /** A lowercase letter, then up to 63 of a-z, 0-9 and _. */
  name: string;
  /** 1 to 100 characters. */
  label: string;
  /** Up to 500 characters. */
  description?: string;
}

/** Label, description or both; `null` clears the description. */
export interface UpdateIdentityKeyRequest {
  label?: string;
  description?: string | null;
}

export interface IdentityValue {
  id: string;
  keyId: string;
  userId: string;
  /** Exact text: nothing is trimmed or case-folded. A rule matches it by the source database's own comparison. */
  value: string;
  createdBy: string;
  createdAt: string;
}

export type ListIdentityValuesOptions = ListOptions<
  "createdAt" | "value",
  { userId?: IdFilter; value?: TextFilter }
>;

export type ListIdentityKeysOptions = ListOptions<
  "name" | "createdAt",
  { name?: TextFilter; label?: TextFilter }
>;

export interface NewIdentityValue {
  userId: string;
  /** 1 to 500 characters. */
  value: string;
}

/**
 * A new value another user holds a value close to: the same after trimming
 * and ignoring case, or the same number. A source may compare them as equal.
 */
export interface IdentityValueWarning {
  code: "near_duplicate";
  /** The new value. */
  value: string;
  /** The other user. */
  userId: string;
}

export interface AddIdentityValuesResult {
  data: IdentityValue[];
  warnings: IdentityValueWarning[];
}

/** Users a grant whose rule uses the key reaches who hold no value under it. */
/** A user a rule using the key reaches who holds no value under it, and the grants that reach them. */
export interface MissingIdentityValue {
  userId: string;
  viaGrantIds: string[];
}

export type ListMissingIdentityValuesOptions = ListOptions<
  "userId",
  { userId?: IdFilter }
>;

export interface EffectiveAccessOptions {
  userId: string;
  tableId: string;
  /** Counts this organization's groups too, as a sign-in to it would; absent, global groups only. */
  organizationId?: string;
}

export type EffectiveAccessWarning =
  | { code: "all_rows_overrides"; grantId: string }
  | { code: "missing_identity_value"; key: string }
  | {
      code: "row_rule_unavailable";
      /** `column_missing`, `too_many_values`, or `hierarchy_unavailable` (Tereo cannot give the user's reporting lines now). */
      reason: string;
    }
  | { code: "merged_members_limited"; memberTableIds: string[] }
  | {
      /**
       * A rule on the user's group of another organization than
       * `organizationId` (or of any, when none is given): it does not count
       * under this sign-in, so it limits nothing.
       */
      code: "org_scoped_rule_inactive";
      groupId: string;
      groupName: string | null;
      organizationId: string;
      organizationName: string | null;
    };

/** What one user gets of one table over all the grants that reach them. */
export interface EffectiveAccess {
  /** `"all"`, or the granted columns' names. */
  columns: "all" | string[];
  rows: "all" | "limited" | "none";
  /** The combined rule in words, naming every column; null when rows are not limited. */
  ruleSummary: string | null;
  /** A grant that reaches the user lets them write the table's rows (whether they hold `zeteo.data.write` is not judged here). */
  canWrite: boolean;
  /** The rows the write grants reach (read grants do not widen it); `none` without a write grant. */
  writeReach: "all" | "limited" | "none";
  grants: {
    grantId: string;
    principalType: PrincipalType;
    principalId: string;
    rowAccess: RowAccess;
    canWrite: boolean;
  }[];
  warnings: EffectiveAccessWarning[];
  /** The organizations of the user's groups, to ask again with one as `organizationId`. */
  organizations: { id: string; name: string | null }[];
}

export type ListGrantsOptions = ListOptions<
  "createdAt" | "updatedAt",
  {
    principalType?: IdFilter<PrincipalType>;
    principalId?: IdFilter;
    tableId?: IdFilter;
    sourceId?: IdFilter;
  }
>;
