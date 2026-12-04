import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { BadRequestError } from "./errors.js";
import type { Request } from "express";
import env from "../env.js";
import { z } from "zod";
import {
  parseFilters,
  unescapeLike,
  type FilterField,
  type FilterOperator,
} from "./filters.js";

// Cursor pagination (standards 5.15). A cursor is base64url JSON naming the
// list it came from, the sort and filters it continues, the row it continues
// from (its sort value and id) and which way it pages, then an HMAC of that
// JSON: `<payload>.<tag>`. It names the key that signed it, so after
// CURSOR_KEY_ID moves to a new key, cursors signed with the old one keep
// working while that key stays in CURSOR_KEYS.

export type SortDir = "asc" | "desc";
type SortValue = string | number | null;

interface CursorPayload {
  v: 1;
  /** The id in CURSOR_KEYS of the key that signed it. */
  kid: string;
  /** The list: a hash of the request path. */
  l: string;
  /** A hash of every other query parameter but `limit`: the filters. */
  f: string;
  s: string;
  d: SortDir;
  /** The row's sort value: the last row of a page, or the first for `prevCursor`. */
  k: SortValue;
  /** The row's tie-breaker. */
  id: string | number;
  /** True for `prevCursor`: the page before the row, not after it. */
  b: boolean;
}

const TAG_BYTES = 16;

const tagOf = (body: string, key: Buffer) =>
  createHmac("sha256", key).update(body).digest().subarray(0, TAG_BYTES);

const hash = (text: string) =>
  createHash("sha256").update(text).digest("base64url").slice(0, 16);

// Keys sorted at every level, so the order of the query string doesn't matter.
const canonical = (value: unknown): unknown => {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, canonical((value as Record<string, unknown>)[k])])
    );
  }
  return value;
};

const PAGING_KEYS = new Set([
  "limit",
  "cursor",
  "sort",
  "sortDir",
  "includeTotal",
]);

/**
 * The filters a parsed list query applies: every parameter but the paging
 * ones (`sort` and `sortDir` are checked on their own, and `limit` and
 * `includeTotal` don't change which rows the list holds).
 */
export const filtersOf = (query: object): string =>
  hash(
    JSON.stringify(
      canonical(
        Object.fromEntries(
          Object.entries(query).filter(([k]) => !PAGING_KEYS.has(k))
        )
      )
    )
  );

/** What names a list: a request's mount point and path (an MCP tool gives its own). */
export type ListAt = Pick<Request, "baseUrl" | "path">;

/** The list an MCP tool reads: it has no request path, so the tool names it. */
export const mcpListAt = (tool: string): ListAt => ({
  baseUrl: "/mcp",
  path: `/${tool}`,
});

/** The list a request reads: its path, without the query string. */
export const listOf = (req: ListAt): string => hash(req.baseUrl + req.path);

export const encodeCursor = (
  payload: Omit<CursorPayload, "v" | "kid">,
  keyId: string = env.CURSOR_KEY_ID ?? "",
  keys: Map<string, Buffer> = env.CURSOR_KEYS ?? new Map()
): string => {
  const key = keys.get(keyId);
  if (!key) throw new Error(`Cursor key ${keyId} is not in CURSOR_KEYS`);
  const body: CursorPayload = { v: 1, kid: keyId, ...payload };
  const b64 = Buffer.from(JSON.stringify(body), "utf8").toString("base64url");
  return `${b64}.${tagOf(b64, key).toString("base64url")}`;
};

const invalid = (message = "Invalid cursor") =>
  new BadRequestError("invalid_cursor", message);

const PayloadSchema = z.strictObject({
  v: z.literal(1),
  kid: z.string(),
  l: z.string(),
  f: z.string(),
  s: z.string(),
  d: z.enum(["asc", "desc"]),
  k: z.union([z.string(), z.number(), z.null()]),
  id: z.union([z.string(), z.number()]),
  b: z.boolean(),
});

/**
 * The cursor's payload, once its tag checks out under the key it names and it
 * belongs to this list and sort; anything else is 400 `invalid_cursor`.
 */
export const decodeCursor = (
  raw: string,
  expected: { list: string; filters: string; sort: string; sortDir: SortDir },
  keys: Map<string, Buffer> = env.CURSOR_KEYS ?? new Map()
): CursorPayload => {
  const [b64, tag, ...rest] = raw.split(".");
  if (!b64 || !tag || rest.length > 0) throw invalid();
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(b64, "base64url").toString("utf8"));
  } catch {
    throw invalid();
  }
  // Nothing but the key id is read before the tag is checked.
  const kid = (parsed as { kid?: unknown } | null)?.kid;
  const key = typeof kid === "string" ? keys.get(kid) : undefined;
  if (!key) throw invalid();
  const got = Buffer.from(tag, "base64url");
  const want = tagOf(b64, key);
  if (got.length !== want.length || !timingSafeEqual(got, want)) {
    throw invalid();
  }
  const payload = PayloadSchema.safeParse(parsed);
  if (!payload.success) throw invalid();
  if (payload.data.l !== expected.list) {
    throw invalid("Cursor belongs to another list");
  }
  if (payload.data.s !== expected.sort || payload.data.d !== expected.sortDir) {
    throw invalid("Cursor belongs to another sort");
  }
  if (payload.data.f !== expected.filters) {
    throw invalid("Cursor belongs to other filters");
  }
  return payload.data;
};

/**
 * A Prisma `where` for the rows after one, in the order
 * `ORDER BY field dir, tiebreaker tieDir` (NULLs where Postgres puts them by
 * default: last ascending, first descending).
 */
export const rowsAfter = (
  row: { k: SortValue; id: string | number },
  order: { field: string; dir: SortDir; tiebreaker: string; tieDir: SortDir },
  nullable: boolean
): Record<string, unknown> => {
  const { field, dir, tiebreaker, tieDir } = order;
  const op = dir === "asc" ? "gt" : "lt";
  // Sorting by the tie-breaker itself: its values are unique.
  if (field === tiebreaker) return { [field]: { [op]: row.k } };
  const afterTie = {
    [tiebreaker]: { [tieDir === "asc" ? "gt" : "lt"]: row.id },
  };
  // No comparison matches a NULL, so the NULLs need their own clauses.
  if (row.k === null) {
    return {
      OR: [
        { [field]: null, ...afterTie },
        ...(dir === "desc" ? [{ [field]: { not: null } }] : []),
      ],
    };
  }
  return {
    OR: [
      { [field]: { [op]: row.k } },
      { [field]: row.k, ...afterTie },
      ...(nullable && dir === "asc" ? [{ [field]: null }] : []),
    ],
  };
};

const flip = (dir: SortDir): SortDir => (dir === "asc" ? "desc" : "asc");

const comparable = (value: unknown): unknown =>
  value instanceof Date ? value.toISOString() : value;

/**
 * Two sort values in ascending order as Postgres puts them by default: NULL
 * after every value; text ignoring case first, then by its code units, so
 * the order is total.
 */
const compareValues = (a: SortValue, b: SortValue): number => {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  if (typeof a === "string" && typeof b === "string") {
    const la = a.toLowerCase();
    const lb = b.toLowerCase();
    if (la !== lb) return la < lb ? -1 : 1;
  }
  return a < b ? -1 : 1;
};

/** Whether one value meets one condition `parseFilters` builds (`{ equals: v }`, `{ in: [...] }`, `{ contains: v, mode }`, `{ gte: v }`). */
const meets = (raw: unknown, condition: Record<string, unknown>): boolean => {
  const value = comparable(raw);
  return Object.entries(condition).every(([op, operand]) => {
    const want = comparable(operand);
    switch (op) {
      case "mode":
        return true;
      case "equals":
        return value === want;
      case "in":
        return (operand as unknown[]).map(comparable).includes(value);
      case "contains":
      case "startsWith":
      case "endsWith": {
        if (typeof value !== "string") return false;
        const text = value.toLowerCase();
        const part = unescapeLike(String(want)).toLowerCase();
        if (op === "contains") return text.includes(part);
        return op === "startsWith"
          ? text.startsWith(part)
          : text.endsWith(part);
      }
      case "gt":
      case "gte":
      case "lt":
      case "lte": {
        if (value === null || value === undefined) return false;
        const c = compareValues(value as SortValue, want as SortValue);
        return op === "gt"
          ? c > 0
          : op === "gte"
            ? c >= 0
            : op === "lt"
              ? c < 0
              : c <= 0;
      }
      default:
        throw new Error(`An in-memory list cannot filter with "${op}"`);
    }
  });
};

/** Whether a row meets every clause of a list's `filterWhere`, each naming a property of the row. */
const matchesWhere = (
  row: Record<string, unknown>,
  where: Record<string, unknown>
): boolean =>
  ((where.AND ?? []) as Record<string, unknown>[]).every((clause) =>
    Object.entries(clause).every(([field, condition]) =>
      meets(row[field], condition as Record<string, unknown>)
    )
  );

const sortValueOf = (value: unknown): SortValue => {
  if (value instanceof Date) return value.toISOString();
  if (value === null || typeof value === "string" || typeof value === "number")
    return value;
  throw new Error(`Cannot page on a sort value of type ${typeof value}`);
};

/** What a list's `window` hands the database layer. */
export interface ListWindow {
  where: Record<string, unknown>;
  orderBy: Record<string, SortDir>[];
  take: number;
  /** For the total: the filters alone, without the cursor. */
  countWhere: Record<string, unknown>;
}

export interface ListQuery<S extends string> {
  limit: number;
  cursor?: string;
  sort: S;
  sortDir: SortDir;
  includeTotal?: boolean;
  /** The `where` the query's `filter[…]` keys ask for. */
  filterWhere?: Record<string, unknown>;
}

/**
 * One cursor-paginated list: its query schema (`limit`, `cursor`, `sort`,
 * `sortDir`, `filter[…]` and, where the list offers it, `includeTotal`), the
 * Prisma window a request reads, and the page it answers.
 */
export const defineList = <S extends string>(config: {
  /** API sort name → Prisma field. */
  sortFields: Record<S, string>;
  defaultSort: NoInfer<S>;
  defaultDir?: SortDir;
  defaultLimit?: number;
  maxLimit?: number;
  /** Sort names whose column can be NULL. */
  nullable?: NoInfer<S>[];
  tiebreaker?: string;
  /** Filter name → the operators and values it takes. */
  filters?: Record<string, FilterField>;
  /**
   * Whether `includeTotal=true` may ask for a count of the matching rows.
   * Leave it off for a list too big to count on request.
   */
  total?: boolean;
}) => {
  const {
    sortFields,
    defaultSort,
    defaultDir = "desc",
    defaultLimit = 50,
    maxLimit = 200,
    nullable = [],
    tiebreaker = "id",
    filters = {},
    total = false,
  } = config;
  const names = Object.keys(sortFields) as [S, ...S[]];
  const paging = {
    limit: z.coerce.number().int().min(1).max(maxLimit).default(defaultLimit),
    cursor: z.string().min(1).max(1024).optional(),
    sort: z.enum(names).default(defaultSort),
    sortDir: z.enum(["asc", "desc"]).default(defaultDir),
    // Not z.coerce.boolean(), which reads "false" as true.
    includeTotal: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),
  };

  /** The cursor the query continues from, checked; null on a first page. */
  const cursorOf = (req: ListAt, query: ListQuery<S>) =>
    query.cursor
      ? decodeCursor(query.cursor, {
          list: listOf(req),
          filters: filtersOf(query),
          sort: query.sort,
          sortDir: query.sortDir,
        })
      : null;

  /**
   * `{ data, hasMore, limit, nextCursor, prevCursor }` from the rows
   * `window` read, and `total` when the query asked for it.
   */
  const page = <R extends object, T>(
    req: ListAt,
    query: ListQuery<S>,
    rows: R[],
    format: (row: R) => T,
    count?: number
  ) => {
    const back = cursorOf(req, query)?.b ?? false;
    const beyond = rows.length > query.limit;
    const read = beyond ? rows.slice(0, query.limit) : rows;
    const kept = back ? [...read].reverse() : read;
    const first = kept.at(0) as Record<string, unknown> | undefined;
    const last = kept.at(-1) as Record<string, unknown> | undefined;
    const cursorAt = (row: Record<string, unknown>, b: boolean) =>
      encodeCursor({
        l: listOf(req),
        f: filtersOf(query),
        s: query.sort,
        d: query.sortDir,
        k: sortValueOf(row[sortFields[query.sort]]),
        id: row[tiebreaker] as string | number,
        b,
      });
    // Read forward, the extra row says whether a later page exists, and a
    // cursor means an earlier one did. Read backward, the other way round.
    const later = back ? true : beyond;
    const earlier = back ? beyond : query.cursor !== undefined;
    return {
      data: kept.map(format),
      hasMore: later && last !== undefined,
      limit: query.limit,
      nextCursor: later && last ? cursorAt(last, false) : null,
      prevCursor: earlier && first ? cursorAt(first, true) : null,
      ...(query.includeTotal && count !== undefined ? { total: count } : {}),
    };
  };

  return {
    /** What the list allows, for the OpenAPI and the tests that check it against the list. */
    spec: {
      sorts: names as string[],
      defaultSort: defaultSort as string,
      defaultDir,
      total,
      maxLimit,
      filters: Object.fromEntries(
        Object.entries(filters).map(([name, field]) => [name, field.operators])
      ) as Record<string, FilterOperator[]>,
    },

    /**
     * The endpoint's query schema: the paging parameters, the list's
     * `filter[…]` keys (parsed into `filterWhere`) and `extra`, the
     * endpoint's own parameters.
     */
    schema: <E extends Record<string, z.ZodType> = Record<never, z.ZodType>>(
      extra: E = {} as E
    ) =>
      z.looseObject({ ...paging, ...extra }).transform((query, ctx) => {
        if (query.includeTotal && !total) {
          ctx.addIssue({
            code: "custom",
            path: ["includeTotal"],
            message: "This list doesn't give a total",
          });
        }
        // A parameter the list does not know is refused, not ignored: an
        // old `principalType=user` must not quietly list everything.
        const known = new Set([...Object.keys(paging), ...Object.keys(extra)]);
        for (const key of Object.keys(query)) {
          if (!known.has(key) && !key.startsWith("filter[")) {
            ctx.addIssue({
              code: "custom",
              path: [key],
              message: `Unknown parameter "${key}"`,
            });
          }
        }
        const filterWhere = parseFilters(query, filters, ctx);
        const rest = Object.fromEntries(
          Object.entries(query).filter(([k]) => !k.startsWith("filter["))
        );
        return { ...rest, filterWhere } as z.output<
          z.ZodObject<typeof paging & E>
        > & { filterWhere: Record<string, unknown> };
      }),

    /**
     * Prisma's `where`, `orderBy` and `take` for the page, and `countWhere`
     * for the total. A `prevCursor` is read in reverse order and `page` puts
     * the rows back.
     */
    window: (req: ListAt, query: ListQuery<S>): ListWindow => {
      const field = sortFields[query.sort];
      const cursor = cursorOf(req, query);
      const back = cursor?.b ?? false;
      // Reversing both keys reverses the order exactly, NULLs included.
      const order = {
        field,
        dir: back ? flip(query.sortDir) : query.sortDir,
        tiebreaker,
        tieDir: back ? ("desc" as const) : ("asc" as const),
      };
      const filterWhere = query.filterWhere ?? {};
      const parts = [
        filterWhere,
        cursor ? rowsAfter(cursor, order, nullable.includes(query.sort)) : {},
      ].filter((part) => Object.keys(part).length > 0);
      return {
        where: parts.length > 0 ? { AND: parts } : {},
        orderBy: [
          { [field]: order.dir },
          ...(field === tiebreaker ? [] : [{ [tiebreaker]: order.tieDir }]),
        ],
        // One row past the page says whether another page exists that way.
        take: query.limit + 1,
        countWhere: filterWhere,
      };
    },

    /**
     * The page of a list read whole into memory (a few rows per parent, or
     * rows another system holds): `rows` are filtered by the query's
     * `filter[…]` (each filter naming a property of the row, as `prismaField`
     * does for a table), ordered by the sort then the tie-breaker, and cut at
     * the cursor as a database list's keyset would be. Its filters may not use
     * `toWhere`.
     */
    memoryPage: <R extends object, T>(
      req: ListAt,
      query: ListQuery<S>,
      rows: R[],
      format: (row: R) => T
    ) => {
      const field = sortFields[query.sort];
      const keyOf = (row: R) => {
        const r = row as Record<string, unknown>;
        return {
          k: sortValueOf(r[field] ?? null),
          id: r[tiebreaker] as string | number,
        };
      };
      const sign = query.sortDir === "asc" ? 1 : -1;
      const order = (
        a: { k: SortValue; id: string | number },
        b: { k: SortValue; id: string | number }
      ) =>
        sign * compareValues(a.k, b.k) ||
        (field === tiebreaker ? 0 : compareValues(a.id, b.id));
      const matching = rows.filter((row) =>
        matchesWhere(row as Record<string, unknown>, query.filterWhere ?? {})
      );
      const sorted = matching
        .map((row) => ({ row, key: keyOf(row) }))
        .sort((a, b) => order(a.key, b.key));
      const cursor = cursorOf(req, query);
      // In the order `window` would read them: nearest the cursor first.
      const read = !cursor
        ? sorted
        : cursor.b
          ? sorted.filter((r) => order(r.key, cursor) < 0).reverse()
          : sorted.filter((r) => order(r.key, cursor) > 0);
      return page(
        req,
        query,
        read.slice(0, query.limit + 1).map((r) => r.row),
        format,
        matching.length
      );
    },

    page,
  };
};
