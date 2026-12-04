# Lists: paging, sorting and filtering

Every list endpoint answers the same way (vivo-coding-standards 5.15). All fields, request and
response, are camelCase; error codes (`invalid_cursor`) and the error body's `error`,
`error_description` and `request_id` are the exceptions.

## Request

| Parameter         | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `limit`           | Rows per page: 1 to 200, default 50.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `cursor`          | The `nextCursor` or `prevCursor` of a page already read; leave it off for the first page.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `sort`            | One of the fields the list allows (below).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `sortDir`         | `asc` or `desc`; each list has its own default.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `includeTotal`    | `true` adds `total`: the rows the filters match across every page. Only the lists marked "total" below take it; the others answer `400 invalid_request`. Ask on the first page only.                                                                                                                                                                                                                                                                                                                                                                                       |
| `filter[<field>]` | A filter on one of the fields the list allows. Compared by `filter[<field>_op]`: `equals` (the default), `in` (comma separated, at most 100), `contains`, `startsWith`, `endsWith` (ignoring case, `%`, `_` and `\` matched literally), `gt`, `gte`, `lt`, `lte`. A range may also put the operator in the key: `filter[createdAt_gte]`. Repeating a filter adds a clause; every clause must hold. A value is at most 500 characters and a filter at most 20 clauses. A field or operator the list does not allow, or a value of the wrong type, is `400 invalid_request`. |

Other parameters a list takes (`scope`, `mine`, `includeArchived`, `includeMissing`) are flags, not
field comparisons, and stay their own parameters. A parameter a list does not know is
`400 invalid_request`, never ignored.

Rows are ordered by the sort field, then by `id` ascending, and a page is read by keyset (the rows
after the last row's sort value and `id`; the page before likewise). A row added or removed between
two pages never makes a page repeat or skip another row; a row whose sort value changes between
pages can be skipped or repeated, so clients drop repeats by `id`.

## Response

```json
{
  "data": [],
  "hasMore": false,
  "limit": 50,
  "nextCursor": null,
  "prevCursor": null,
  "total": 0
}
```

`nextCursor` reads the page after this one (null on the last); `prevCursor` reads the page before
(null on the first); `hasMore` says whether a page follows; `total` is there only when asked for.

## Cursors

A cursor is opaque to clients. It is base64url JSON naming the sort and its direction, the sort
value and `id` of the row it continues from, which way it pages, the list it came from (a hash of
the request path) and a hash of the filters (every parameter but `limit`, `includeTotal`, `cursor`,
`sort` and `sortDir`), signed with HMAC-SHA256 under a key used for nothing else:
`<payload>.<signature>`. A cursor that was changed, came from another list, or is read with another
`sort`, `sortDir` or filters is `400 invalid_cursor`.

Signing keys come from the environment: `CURSOR_KEYS` is every key that may still verify a cursor,
`id:base64key` pairs of 32 bytes separated by commas, and `CURSOR_KEY_ID` names the one that signs
new cursors. A cursor names the key that signed it, so a key rotates without breaking cursors
already handed out: add the new key, point `CURSOR_KEY_ID` at it, and drop the old one once its
cursors are no longer wanted. Both are required outside `NODE_ENV=test`.

## The lists

`createdAt` sorts by creation order (ids are time-ordered). "Default" is the sort and direction
used when `sort` and `sortDir` are absent.

| List                                                       | Sort (default first)                         | Filters                                                                                                                                                                                          | Total            |
| ---------------------------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------- |
| `GET /v1/grants`                                           | `createdAt` asc, `updatedAt`                 | `principalType` (equals, in), `principalId`, `tableId`, `sourceId` (equals, in)                                                                                                                  | yes              |
| `GET /v1/principal-limits`                                 | `createdAt` asc, `updatedAt`                 | `principalType`, `principalId`                                                                                                                                                                   | yes              |
| `GET /v1/identity-keys`                                    | `name` asc, `createdAt`                      | `name` (equals, contains, startsWith), `label` (contains, startsWith)                                                                                                                            | yes              |
| `GET /v1/identity-keys/:keyId/values`                      | `createdAt` asc, `value`                     | `userId` (equals, in), `value` (equals, contains, startsWith)                                                                                                                                    | yes              |
| `GET /v1/sources` (flags `includeArchived`, `mine`)        | `createdAt` asc, `updatedAt`, `name`, `slug` | `type` (equals, in), `ownerId` (equals, in), `name`, `slug` (equals, contains, startsWith)                                                                                                       | yes              |
| `GET /v1/sources/:sourceId/tables` (flag `includeMissing`) | `name` asc, `schemaName`, `lastSeenAt`       | `name` (equals, contains, startsWith, endsWith), `schemaName` (equals, in, contains, startsWith), `kind` (equals, in)                                                                            | yes              |
| `GET /v1/sources/:sourceId/relations`                      | `createdAt` asc, `name`                      | `name` (equals, contains, startsWith), `fromTableId`, `toTableId` (equals, in), `origin` (equals, in)                                                                                            | yes              |
| `GET /v1/runs`                                             | `createdAt` desc, `durationMs`               | `userId`, `sourceId`, `savedQueryId`, `dashboardId` (equals, in), `outcome`, `entryPoint` (equals, in), `createdAt` (gt, gte, lt, lte), `durationMs` (equals, gt, gte, lt, lte)                  | no: runs pile up |
| `GET /v1/me/runs`                                          | as `/v1/runs`                                | as `/v1/runs` without `userId` and `sourceId`                                                                                                                                                    | no               |
| `GET /v1/saved-queries` (`scope`)                          | `createdAt` desc, `updatedAt`, `name`        | `name` (equals, contains, startsWith, endsWith), `sourceId`, `ownerId`, `sharedWithUserId`, `sharedWithGroupId` (equals, in; with `scope=all` only), `createdAt`, `updatedAt` (gt, gte, lt, lte) | yes              |
| `GET /v1/dashboards` (`scope`)                             | `createdAt` desc, `updatedAt`, `name`        | `name`, `ownerId` (with `scope=all` only), `theme`, `createdAt`, `updatedAt`                                                                                                                     | yes              |
| `GET /v1/saved-panels` (`scope`)                           | `createdAt` desc, `updatedAt`, `name`        | `name`, `ownerId`, `savedQueryId` (with `scope=all` only), `createdAt`, `updatedAt`                                                                                                              | yes              |

### Lists read whole and paged in memory

These hold a few rows per parent, or rows worked out on each request (names from Tereo, group
members), so each request reads them whole and pages them in memory (`memoryPage` in
`src/utils/cursor.ts`): the same parameters, order, filters, signed cursors and answer as the
lists above. Text sorts ignoring case, a missing name last when ascending.

| List                                                                                                   | Sort (default first)         | Filters                                                                                      | Total |
| ------------------------------------------------------------------------------------------------------ | ---------------------------- | -------------------------------------------------------------------------------------------- | ----- |
| `GET /v1/sources/:sourceId/measures`, `GET /v1/sources/:sourceId/metrics`                              | `name` asc (unique: no `id`) | `name` (equals, contains, startsWith), `table` (measures only, as `name`), `usable` (equals) | yes   |
| `GET /v1/sources/:sourceId/measure-editors`                                                            | `name` asc, `addedAt`        | `type` (equals, in), `name` (equals, contains, startsWith)                                   | yes   |
| `GET /v1/saved-queries/:id/shares`, `GET /v1/dashboards/:id/shares`, `GET /v1/saved-panels/:id/shares` | `name` asc, `sharedAt`       | `type` (equals, in), `name` (equals, contains, startsWith)                                   | yes   |
| `GET /v1/saved-queries/:id/dashboards`                                                                 | `name` asc, `type`           | `type` (equals, in: `dashboard`, `saved_panel`), `name`                                      | yes   |
| `GET /v1/identity-keys/:keyId/missing`                                                                 | `userId` asc                 | `userId` (equals, in)                                                                        | yes   |

The shares and the measure editors are replaced whole by `PUT`: their `ETag` is the whole list's,
whichever page was read, so the `PUT`'s `If-Match` sends it back as read, and the `PUT` answers the
whole list it wrote.

`GET /v1/catalog` is not a list: it is the caller's whole visible catalogue, a document the planner
and the MCP tools describe whole. Nor is `GET /v1/sources/:sourceId/merged-tables/columns`, the
computed columns and labels of one merge.

### The directory lists (Tereo's users and groups)

| List                                                  | Sort       | Filters                                                                                                      | Total |
| ----------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------ | ----- |
| `GET /v1/principals`, `GET /v1/me/principals`         | `name` asc | `type` (equals, required), `name` (contains, required: 2 to 100 characters; for a user, their name or email) | no    |
| `GET /v1/principals/all`, `GET /v1/me/principals/all` | `name` asc | `type`, `name` as above, both optional                                                                       | no    |

These answer like every list (`limit` 1 to 200, default 50, `sortDir`, signed cursors, `prevCursor`), but their rows
come from Tereo, whose user and group lists cannot be paged under zeteo's filter and order. So each request
reads the matches from Tereo (a search reads up to 500 of them, in Tereo's pages of at most 200 users and 100
groups; `/all` reads up to 5,000 users and 5,000 groups and keeps that read in the process for 15 seconds, so
one walk through the pages asks Tereo once), sorts them by name (ignoring case, a principal without one last)
then `id`, and cuts the page the cursor names. The cursor is zeteo's own, signed and bound as above, holding the
name and id of the row it continues from; Tereo's cursors are not passed on, and `prevCursor` works. Matches
past a search's 500th are not reachable. Every request counts against the caller's 60 searches a minute.
`POST /v1/principals/lookup` answers for the ids it is given and is not a list.

MCP tools that list (`list_saved_queries`, `list_dashboards`, `list_saved_panels`) take no paging
parameters: they read the first 100 and say `truncated`.
