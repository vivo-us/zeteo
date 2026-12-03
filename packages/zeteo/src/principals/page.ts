import { enumFilter, textFilter } from "../utils/listFilters.js";
import type { Principal, PrincipalType } from "./directory.js";
import { BadRequestError } from "../utils/errors.js";
import {
  decodeCursor,
  defineList,
  encodeCursor,
  filtersOf,
  listOf,
  type ListAt,
  type SortDir,
} from "../utils/cursor.js";

// The directory lists (`/v1/principals`, `/v1/me/principals` and their `/all`)
// answer like every list (standards 5.15), but the rows come from Tereo, which
// cannot be paged under zeteo's filters and order. So a request reads up to
// `SEARCH_DEPTH` matches (a search) or the directory (`/all`), sorts them by
// name then id, and the signed cursor continues from the last (or first) row's
// name and id, like a database list's. `prevCursor` works the same way.

/** The most matches a search reads from Tereo; the rest are not reachable by paging. */
export const SEARCH_DEPTH = 500;

const unescapeLike = (value: string) => value.replace(/\\([\\%_])/g, "$1");

/**
 * Both lists take `filter[type]` (`user` or `group`) and `filter[name]`
 * (`contains`; for a user, their name or email). A search requires both
 * (`searchTermsOf`); the directory takes either, or neither.
 */
export const principalsList = defineList({
  sortFields: { name: "name" },
  defaultSort: "name",
  defaultDir: "asc",
  filters: {
    type: { ...enumFilter(["user", "group"]), operators: ["equals"] },
    name: {
      ...textFilter(["contains"]),
      toWhere: (c) => ({ name: unescapeLike(String(c.contains)) }),
    },
  },
});

export const PrincipalsQuerySchema = principalsList.schema();

export interface Terms {
  type?: PrincipalType;
  name?: string;
}

/** The `filter[type]` and `filter[name]` a parsed query holds. */
export const termsOf = (filterWhere: Record<string, unknown>): Terms => {
  const terms: Terms = {};
  const clauses = (filterWhere.AND ?? []) as Record<string, unknown>[];
  for (const clause of clauses) {
    if ("type" in clause) {
      terms.type = (clause.type as { equals: PrincipalType }).equals;
    }
    if ("name" in clause) terms.name = clause.name as string;
  }
  return terms;
};

/** A search needs its type and a name of 2 to 100 characters. */
export const searchTermsOf = (
  filterWhere: Record<string, unknown>
): Required<Terms> => {
  const { type, name } = termsOf(filterWhere);
  const problems: string[] = [];
  if (type === undefined) problems.push('"filter[type]" is required');
  if (name === undefined || name.length < 2 || name.length > 100) {
    problems.push('"filter[name]" is required, 2 to 100 characters');
  }
  if (problems.length > 0 || type === undefined || name === undefined) {
    throw new BadRequestError("invalid_request", problems.join("; "));
  }
  return { type, name };
};

/** The name, lower-cased; a principal without one has none, and sorts last ascending. */
const key = (p: Principal): string | null => p.name?.toLowerCase() ?? null;

/** Where `p` stands against the cursor's row: -1 before it, 0 at it, 1 after it, in ascending order. */
const against = (p: Principal, k: string | null, id: string): number => {
  const mine = key(p);
  if (mine !== k) {
    if (mine === null) return 1;
    if (k === null) return -1;
    return mine < k ? -1 : 1;
  }
  if (p.id !== id) return p.id < id ? -1 : 1;
  return 0;
};

interface PageQuery {
  limit: number;
  cursor?: string;
  sort: "name";
  sortDir: SortDir;
  includeTotal?: boolean;
  filterWhere?: Record<string, unknown>;
}

/**
 * `{ data, hasMore, limit, nextCursor, prevCursor }` for the page `query`
 * asks of `all`, the matches read from Tereo.
 */
export const pageOf = (req: ListAt, query: PageQuery, all: Principal[]) => {
  const sign = query.sortDir === "asc" ? 1 : -1;
  const sorted = [...all].sort((a, b) => sign * against(a, key(b), b.id));
  const cursor = query.cursor
    ? decodeCursor(query.cursor, {
        list: listOf(req),
        filters: filtersOf(query),
        sort: query.sort,
        sortDir: query.sortDir,
      })
    : null;
  const back = cursor?.b ?? false;
  const rows = cursor
    ? sorted.filter((p) => {
        const side =
          sign *
          against(
            p,
            cursor.k === null ? null : String(cursor.k),
            String(cursor.id)
          );
        return back ? side < 0 : side > 0;
      })
    : sorted;
  const read = back ? rows.slice(-query.limit) : rows.slice(0, query.limit);
  const beyond = rows.length > query.limit;
  const first = read.at(0);
  const last = read.at(-1);
  const cursorAt = (p: Principal, b: boolean) =>
    encodeCursor({
      l: listOf(req),
      f: filtersOf(query),
      s: query.sort,
      d: query.sortDir,
      k: key(p),
      id: p.id,
      b,
    });
  const later = back ? true : beyond;
  const earlier = back ? beyond : cursor !== null;
  return {
    data: read,
    hasMore: later && last !== undefined,
    limit: query.limit,
    nextCursor: later && last ? cursorAt(last, false) : null,
    prevCursor: earlier && first ? cursorAt(first, true) : null,
  };
};

/** A page of the whole directory (`/all`), narrowed by `filter[type]` and `filter[name]` when given. */
export const directoryPage = (
  req: ListAt,
  query: PageQuery,
  directory: Principal[]
) => {
  const { type, name } = termsOf(query.filterWhere ?? {});
  const needle = name?.toLowerCase();
  const matches = directory.filter(
    (p) =>
      (type === undefined || p.type === type) &&
      (needle === undefined ||
        [p.name, p.email].some((v) => v?.toLowerCase().includes(needle)))
  );
  return pageOf(req, query, matches);
};
