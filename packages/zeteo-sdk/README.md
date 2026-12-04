# @zeteo-io/sdk

A Node.js client for [zeteo](https://github.com/vivo-us/zeteo), the query service for apps built
on [tereo](https://github.com/vivo-us/tereo). It calls zeteo's HTTP API: running and exporting
queries, reading the catalog, and managing sources, grants and per-person limits. Requests go out
through [`@dianemo/core`](https://github.com/vivo-us/dianemo), which handles the service's OAuth
token, retries and rate-limit state.

Request and response fields keep the API's names (`camelCase`; only the error body's `error`,
`error_description` and `request_id`, error codes and enum values such as `unlimited_default` are
snake_case). Every request and response has a
TypeScript type.

Requires Node.js 22.

## Install

```sh
npm install @zeteo-io/sdk @dianemo/core ioredis
```

`@dianemo/core` and `ioredis` are peer dependencies: the handler and Redis connection your service
passes in must be the same copies the SDK uses.

## Set up

The client needs zeteo's URL, tereo's URL (where its credentials are exchanged for a token) and
the client id and secret that your service was provisioned with in tereo. It also needs a request
handler. There are two ways to give it one.

### Your service already has a handler

If your service already uses `@dianemo/core` (for example `getHandler()` from
`@tereo-io/sdk/handler`), pass that handler. The client registers itself on it.

```typescript
import { createZeteoClient } from "@zeteo-io/sdk";
import { getHandler } from "@tereo-io/sdk/handler";

const zeteo = createZeteoClient({
  url: "https://zeteo.example.com",
  tereoUrl: "https://tereo.example.com",
  clientId: process.env.ZETEO_CLIENT_ID!,
  clientSecret: process.env.ZETEO_CLIENT_SECRET!,
  handler: getHandler(),
});

await zeteo.start();
```

`stop()` does nothing to a handler you passed in; it is still yours to stop.

### The client creates its own handler

Pass an `ioredis` connection and a key. The key is a secret string that namespaces the handler's state in Redis; every
replica of your service must use the same one.

```typescript
import { createZeteoClient } from "@zeteo-io/sdk";
import { Redis } from "ioredis";

const zeteo = createZeteoClient({
  url: "https://zeteo.example.com",
  tereoUrl: "https://tereo.example.com",
  clientId: process.env.ZETEO_CLIENT_ID!,
  clientSecret: process.env.ZETEO_CLIENT_SECRET!,
  redis: new Redis(process.env.REDIS_URL!),
  requestHandlerKey: process.env.REQUEST_HANDLER_KEY!,
  production: process.env.NODE_ENV === "production",
});

await zeteo.start();
// ... on shutdown
await zeteo.stop();
```

Passing both `handler` and `redis` throws, as does passing neither. A handler can carry one zeteo
client; a second `createZeteoClient` on the same handler throws.

### Call `start()` first

`await zeteo.start()` must complete before the first call. If the handler you passed in is itself
still starting, the client is only guaranteed to be registered once `start()` has resolved.

The optional `getRequestId` option returns the current request's id; it is sent to zeteo as
`X-Request-ID`, so a request can be followed through both services.

## What your service needs in tereo

Two identities can call zeteo, and tereo has to allow both.

In your service's provisioning document:

```json
{
  "access": {
    "audiences": ["zeteo"],
    "roles": ["zeteo/zeteo_user"]
  }
}
```

- `access.audiences` lists `zeteo`, so zeteo accepts your service's token.
- `access.roles` names a zeteo system role. `zeteo/zeteo_user` lets the service query and read the
  catalog. `zeteo/zeteo_admin` allows everything, including export and managing sources, grants and
  limits. A service that should export needs `zeteo/zeteo_admin` today, because zeteo declares no
  role that grants export without administration.
- For people's tokens, the login client they sign in through needs an `audience` that includes
  `zeteo`.

Whatever the identity, zeteo's own grants decide which tables and columns it may read. A grant
names the service account's user, or a person or one of their groups.

## Two identities

Calls on `zeteo` go out as your service, with the service's own token:

```typescript
const catalog = await zeteo.catalog.get();
```

`zeteo.withToken(token)` returns the same calls, sent with a person's bearer token instead. Use it
to query as the signed-in person, so they see only what their grants allow. It is cheap: make one
per request.

```typescript
const asPerson = zeteo.withToken(
  req.headers.authorization!.replace(/^Bearer /, "")
);
const result = await asPerson.query.run({
  source: "sales-db",
  from: "orders",
  select: ["id"],
});
```

The token is used as given, after `Bearer `. `withToken("")` or a value that is not a string
throws. A 401 on the service's token makes the client fetch a new token and repeat the call once. A
401 on a person's token is thrown as it is.

`zeteo.health.live()` and `zeteo.health.ready()` send no token under either identity.

## Run a query

```typescript
const result = await zeteo.query.run({
  source: "sales-db",
  from: "orders",
  join: ["customers"],
  select: ["customers.region", { sum: "total", as: "revenue" }],
  where: { status: { in: ["paid", "shipped"] } },
  groupBy: ["customers.region"],
  orderBy: [{ revenue: "desc" }],
  limit: 100,
});

console.log(result.columns); // [{ name: "region", type: "text" }, ...]
console.log(result.rows); // [["EMEA", "1200.50"], ...]
if (result.truncated) console.log(`cut by ${result.truncatedBy}`);
```

Each row is an array in the order of `columns`. 64-bit integers, decimals, `count` and `sum` over
integers come back as strings, so no precision is lost; see the `QueryResult` type for every form.
The query language itself is described in zeteo's documentation (`docs/querying.md`).

Both `query.run` and `export.*` accept `{ signal }` to cancel the request.

## Health

```typescript
const health = await zeteo.health.ready();
if (health.status === "draining") console.warn(health);
```

`health.live()` says the process is up; `health.ready()` says it takes requests, and resolves
the `draining` (503) status instead of throwing while the service shuts down. Neither checks
Postgres or Redis. Any other failure throws a `ZeteoError`: another error status, a 503 without a
health body, or no response at all.

## Export

An export streams every row of a query, past the limit that `query.run` is held to, to a caller
that reads them as they arrive. The calling identity needs export permission.

### Rows

```typescript
const out = await zeteo.export.rows({
  source: "sales-db",
  from: "orders",
  select: ["id", "total"],
});

console.log(out.runId, out.columns);
for await (const row of out.rows) {
  // row is an array in the order of out.columns
}
const end = await out.done; // { status: "complete" | "truncated", rows: number }
```

- `rows` can be read once.
- The connection is held until you iterate `rows` to its end, leave the loop early (`break`), or
  abort the `signal` you passed. Do not abandon an export you are not reading.
- `rowsLimited` is `true` when a row rule of the caller's limits the rows of a table the query
  reads: the export holds only the rows the caller may see (zeteo's `X-Zeteo-Rows-Limited`).
  `export.stream` returns it too.
- `done` tells a complete export from a truncated one: `status` is `"truncated"` when zeteo
  sent only the first rows because more existed than the source's export row cap allows.
- If the connection is cut or the stream ends without zeteo's last line, the iterator throws
  `ExportInterruptedError` (with `runId` and `rowsRead`) and `done` rejects with the same error. A
  broken export is never reported as a finished one.
- An export is never repeated. The one exception: when zeteo rejects the service's token with a
  401, the client fetches a new token and sends the export once more, before any of the stream has
  started.

### Stream

`export.stream` gives you the response body as a Node `Readable`, as NDJSON (the default) or CSV,
to send on to a file or a download:

```typescript
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";

const { runId, stream } = await zeteo.export.stream(
  { source: "sales-db", from: "orders", select: ["id", "total"] },
  { format: "csv" }
);
await pipeline(stream, createWriteStream(`orders-${runId}.csv`));
```

The stream is not checked for completeness; that is up to you (the last NDJSON line, or the CSV's
trailers). Use `export.rows` when you need that check done.

## Pagination

List calls take `{ limit?, cursor?, sort?, sortDir?, filter?, includeTotal? }` (plus a flag or two on some
lists: `scope`, `includeArchived`, `mine`, `includeMissing`) and return
`{ data, hasMore, limit, nextCursor, prevCursor, total? }`; `total` is there only with
`includeTotal: true`, on the lists that count. `limit` is 1 to 200 (default 50). A cursor works only
with the `sort`, `sortDir` and `filter` it came from; anything else is `400 invalid_cursor`.

`filter` is an object with one typed key per field the list allows. A bare value means equals, an
array means `in`, and an object names the operators (`equals`, `in`, `contains`, `startsWith`,
`endsWith`, `gt`, `gte`, `lt`, `lte`; a range can hold two bounds). The sorts and filters of each
list are in the API's `docs/lists.md`.

`paginate` walks every page (it follows `nextCursor`):

```ts
import { paginate, type Page } from "@zeteo-io/sdk";

// A stand-in for a list call such as `zeteo.sources.list`: two pages.
const slugs = [["sales", "support"], ["ops"]];
const list = async (options: { cursor?: string }): Promise<Page<string>> => {
  const page = Number(options.cursor ?? 0);
  const next = page + 1 < slugs.length ? String(page + 1) : null;
  return {
    data: slugs[page],
    hasMore: next !== null,
    limit: 50,
    nextCursor: next,
    prevCursor: null,
  };
};

for await (const slug of paginate(list)) {
  console.log(slug);
}
```

With a client, pass its list calls, with their filters as the second argument:

```typescript
import { paginate } from "@zeteo-io/sdk";

for await (const source of paginate(zeteo.sources.list)) {
  console.log(source.slug);
}

for await (const run of paginate(zeteo.runs.list, {
  filter: { outcome: "failed", createdAt: { gte: "2026-01-01" } },
  sort: "createdAt",
  sortDir: "desc",
})) {
  console.log(run.id);
}

const first = await zeteo.savedQueries.list({
  scope: "all",
  filter: { name: { contains: "revenue" } },
  includeTotal: true,
  limit: 20,
});
console.log(first.total, first.hasMore);
```

## The other calls

| Group                 | Calls                                                                                                                             |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `health`              | `live()`, `ready()`                                                                                                               |
| `catalog`             | `get({ source? })`                                                                                                                |
| `query`               | `run(query, { signal? })`                                                                                                         |
| `export`              | `rows(query, { signal? })`, `stream(query, { format?, signal? })`                                                                 |
| `runs`                | `list(options?)`                                                                                                                  |
| `sources`             | `list`, `get`, `create`, `update`, `archive`, `test`, `refresh`                                                                   |
| `sources.tables`      | `list(sourceId)`, `get(sourceId, tableId)`, `update(sourceId, tableId, body)`                                                     |
| `sources.relations`   | `list(sourceId)`, `declare(sourceId, body)`, `delete(sourceId, relationId)`                                                       |
| `grants`              | `list`, `get`, `create`, `replace`, `delete`, `effective({ userId, tableId, organizationId? })`                                   |
| `identityKeys`        | `list` (paged), `create`, `update`, `delete`, `missing(keyId, options?)` (paged)                                                  |
| `identityKeys.values` | `list(keyId, { filter: { userId?, value? }, limit?, cursor?, ... })`, `add(keyId, [{ userId, value }])`, `delete(keyId, valueId)` |
| `principalLimits`     | `list`, `get`, `create`, `update`, `delete`                                                                                       |
| `me`                  | `get()`                                                                                                                           |
| `ui`                  | `config()`: the admin UI's settings, public                                                                                       |
| `principals`          | `search({ type, name, limit?, cursor? })`, `all(options?)`, `lookup(principals)`                                                  |

`sources.get`, `sources.tables.get`, `grants.get` and `principalLimits.get` resolve `null` on a
404; every other call, `catalog.get` included, throws on it. An id that is empty, is exactly `.`
or `..`, or contains `/`, `\`, `?` or `#` throws `ZeteoError` with code `invalid_id` before any
request is made.

### Row rules

A grant carries `rowAccess` (`unlimited_default`, `all` or `rule`) with, for `rule`, a `rowRule`
in the query language's `where` syntax over the grant's own table, which may compare a column with
the caller's identity values (`{ identity: "netsuite_employee_id" }`). `grants.replace` **requires**
`rowAccess`. Results carry `rowsLimited` (and a catalogue table `rowsLimitedReason`). See the
service's `docs/row-rules.md`.

```typescript
await client.grants.create({
  principalType: "group",
  principalId: reps,
  tableId: orders,
  allColumns: true,
  rowAccess: "rule",
  rowRule: { sales_rep: { in: { identity: "netsuite_employee_id" } } },
});
```

### Who is calling, and finding principals

`me.get()` returns the caller's `id`, `type` (`user` or `service`), `name`, `email` (both `null`
when tereo cannot be reached or does not know the user) and held `zeteo.` `permissions`. It needs
only a valid token, so `zeteo.withToken(token).me.get()` tells your service what a signed-in
person may do.

```typescript
const { data } = await zeteo.principals.search({
  type: "group",
  name: "analy",
  limit: 5,
});
const named = await zeteo.principals.lookup([{ type: "user", id: userId }]);
```

`principals.search` finds users or groups by name for choosing who a grant is for, a page at a
time (`limit` is 1 to 200, `name` 2 to 100 characters; each call reads up to 500 matches from tereo, so
the pages end there); `principals.all` pages the whole directory. `principals.lookup` answers 1 to 100 `{ type, id }` pairs by id; one
tereo does not have comes back `orphaned` with a `null` name. `search` and `all` resolve a `Page<Principal>` and `lookup` `{ data: Principal[] }`,
where a `Principal` has `type`, `id`, `name`, `status` (`active`, `inactive` or `orphaned`) and,
for users, `email`. `search` needs `zeteo.grants.read`; `lookup` accepts `zeteo.grants.read` or
`zeteo.runs.read`. A search past 60 a minute per caller throws `ZeteoError` with status 429 and
`retryAfter`. `lookup` changes nothing, so it is repeated after a 5xx like a GET.

## Retrying and concurrent edits

**Idempotency keys.** Every `POST` that changes something (`create`, `declare`, `archive`,
`refresh`, `copy`, `transfer`, `addPanel`, ...) goes out with an `Idempotency-Key`, a new UUID made
before the first attempt, so a repeat after a 5xx or a dropped connection carries the same key and
zeteo runs the request once, answering the repeat with the first response (`Idempotent-Replayed:
true`). You do nothing for this. `POST`s that only read (`query.run`, `savedQueries.run`, the
previews, `principals.lookup`, `sources.test`) carry one too, so a repeat gets the first answer
instead of running again; `export`, `dashboards.run` and `uploads.create` carry one but are never
repeated by the client (a stream is read as it comes, and an upload's body may be a stream). A key
is kept for 24 hours.

**Versions.** `get` of a source, table, grant, principal limit, saved query, saved panel,
dashboard, measure, metric, the calendar or the Google connection returns the resource with a
`version` (its `ETag`), as do `update`, `replace` and `put`, which return the version they wrote.
An update takes it as `{ ifMatch: version }` (the last argument; `delete` and `replace` take it
too). If someone changed the resource since, zeteo answers `412 precondition_failed` (a
`ZeteoError` with that status and code; `isStale(error)` tells it) and writes nothing. `ifMatch` is
optional: without it the update applies to whatever is there.

```typescript
// Read, change, write under If-Match; on a 412, read again and change again.
const dashboard = await zeteo.dashboards.modify(id, (current) => ({
  name: current.name.trim(),
}));
```

`modify(id, change, { attempts? })` exists for each resource that has a version (`sources`,
`sources.tables`, `grants`, `principalLimits`, `savedQueries`, `savedPanels`, `dashboards`,
`measures`, `metrics`, `calendar`). `change` gets the resource as read and returns the changes to
send (for `grants.modify` and `calendar.modify`, the whole replacement), or `undefined` to write
nothing. It may run more than once, once per attempt, so keep it free of side effects. After
`attempts` (4) stale tries the last `412` is thrown; a resource that does not exist is a
`ZeteoError` with code `not_found`. A panel's `updatePanel` and `removePanel` take the
dashboard's `version`; a share list's `replaceShares` takes the `version` its `listShares`
returned, and `measures.replaceEditors` the one `measures.editors` returned: these lists come a
page at a time (`limit`, `cursor`, `sort`, `filter`), and each page's `version` is the whole
list's. `measures.list`, `metrics.list`, `savedQueries.dashboards` and `identityKeys.missing` are
paged too; whether the caller may change a source's measures is `measures.access(sourceId)`.

## Errors

Every failure of a call is a `ZeteoError`, except an interrupted export:

| Field                | Meaning                                                                                                                                                                                                                    |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `status`             | HTTP status, or `null` when there was no response                                                                                                                                                                          |
| `code`               | The API's `error` code; `http_<status>` (for example `http_502`) when the body has none; or one the package raises itself: `unreachable`, `aborted`, `invalid_id`, `invalid_token`, `invalid_response`, `pagination_stuck` |
| `message`            | The API's `error_description`, else the HTTP status text                                                                                                                                                                   |
| `requestId`          | zeteo's request id, when it sent one                                                                                                                                                                                       |
| `issues`, `findings` | Validation issues, or the findings of a source login check, when present                                                                                                                                                   |
| `retryAfter`         | Seconds, on a 429 or 503                                                                                                                                                                                                   |

- `QueryRefusedError` (a `ZeteoError`) is thrown for a 422 from `query.run` or `export.*`. It adds
  `path`, where in the query the problem is, and `suggestions`, close names that exist.
- `ExportInterruptedError` is described under Export.

No error carries a bearer token, the client secret or request headers. An error's `cause` is a
plain `Error` holding only the underlying message.

### Retries

| Case                                                                                                                                                                                                                                                                                          | Behaviour                                                                                                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 500, 503 (`temporarily_unavailable`, or `row_rule_unavailable` while Tereo cannot give the caller's reporting lines), or a 502 or 504 without one of zeteo's codes below (from a proxy or load balancer in front of zeteo), on a GET, `query.run`, `principals.lookup`, `replace` or `delete` | Repeated for that call only, up to three times with backoff (1 s, 4 s, 9 s), waiting at least as long as the response's `Retry-After` header asks, in seconds or as an HTTP date; other calls are not held back |
| 502 whose body's `error` is `query_failed`, `source_unreachable` or `tereo_unreachable`, 504 whose body's `error` is `query_timeout`                                                                                                                                                          | Thrown; not repeated, and other calls are not held back                                                                                                                                                         |
| Another 5xx, or a dropped connection, on a GET, `query.run`, `principals.lookup`, `replace` or `delete`                                                                                                                                                                                       | Repeated by the handler with backoff; meanwhile the client's other calls are held back                                                                                                                          |
| Every `POST` that changes something (`create`, `declare`, `archive`, `refresh`, `copy`, `transfer`, ...): 5xx or dropped connection                                                                                                                                                           | Repeated like a GET, with the same `Idempotency-Key`, so zeteo runs it once (below)                                                                                                                             |
| `update`: 5xx or dropped connection                                                                                                                                                                                                                                                           | Not repeated; zeteo may have acted                                                                                                                                                                              |
| Export                                                                                                                                                                                                                                                                                        | Never repeated (the one exception: a single renewal of a rejected service token before the stream starts)                                                                                                       |
| 429 (`too_many_queries`, `source_busy`)                                                                                                                                                                                                                                                       | Thrown with `retryAfter`; not repeated, and other calls are not held back                                                                                                                                       |
| Other 4xx                                                                                                                                                                                                                                                                                     | Thrown                                                                                                                                                                                                          |

A 429 means one person or one source is at its concurrency limit, not that your service is over a
rate, so the client keeps serving other calls.

## Not included

- Use in a browser; the package is for Node.js services.
- A test mode or fake client; point a client at a stub server instead.
- A query builder; a query is a plain object of the `Query` type.
- CSV parsing; `export.stream` hands you the bytes.

## Licence

Apache-2.0.
