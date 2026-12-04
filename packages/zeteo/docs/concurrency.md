# Retries and concurrent edits

Two headers keep a client from doing a change twice or from overwriting someone else's: an
`Idempotency-Key` on `POST`s, and an `ETag` on a resource with `If-Match` on its updates. Both are
optional for a caller (the standard lets a service require `If-Match`; Zeteo does not, so
scripts, `curl` and older clients keep working) and are the same ones [Tereo](https://github.com/vivo-us/tereo)
uses. Code: `src/middleware/idempotency.ts`, `conditional.ts` and `versions.ts`. The conventions
test `conventions/conditionalRequests.unit.test.ts` checks every route and the OpenAPI document.

## Idempotency-Key on `POST`s

Send `Idempotency-Key: <key>` (1 to 255 visible ASCII characters; a UUID is fine) on a `POST` that
creates something or does something once.

- The first request with a key runs. Its response (status, body, `Content-Type`, `Location`,
  `ETag`, `Content-Encoding`, `Content-Disposition`, `Cache-Control`, `Vary`, `Trailer`, every
  `X-Zeteo-*` header, and any trailers) is kept in Redis for **24 hours** under the caller and
  the key.
- A repeat with the same method, URL and body gets that response again, with
  `Idempotent-Replayed: true`, and nothing runs. This includes a `4xx` the first request earned
  (a `400` or a `404` repeats).
- The same key with another method, URL or body is `409 idempotency_key_reused`. A key sent
  while the first request still runs is `409 idempotency_key_in_progress`.
- A response that holds only for now is sent and **not kept**, so a retry with the key runs
  again: `5xx`, `401`, `403`, `408`, `409`, `412`, `425`, `429`.
- A response over 1 MB is sent but not kept; a repeat is `409 idempotency_response_not_stored`.
- The claim lasts while the request runs (renewed every few seconds, gone a minute after a crash),
  whether or not the client is still there, so a client that timed out and retries reaches the
  stored response, never a second run. The response is held back until it is stored; a crash
  between the commit and the store lets a retry run again.
- Keys are per caller. The key is read after authentication: a bad token is `401` whatever the key.
  A key that is not 1 to 255 visible ASCII characters is `400 invalid_idempotency_key`.
- Keys live in Redis, which every pod shares. With Redis unreachable a request that carries a key
  is `503 temporarily_unavailable` (never a request that may run twice); one without a key is
  unaffected.

**Which `POST`s.** Every one (standards 5.13 exempt only standard-protocol endpoints and
unauthenticated `POST`s carrying a one-time secret, and Zeteo has neither): creates, copies,
transfers, `archive`, `refresh`, `detach` and `save` of a panel, and the reads that are `POST`s for
their body's sake (`/v1/query`, a saved query's `run`, the previews, `/v1/principals/lookup`,
`/v1/sources/{id}/test`), whose repeat gets the kept answer instead of running again. Three kinds
are kept differently:

| Operation                                                                     | How                                                                                                                                                                                                                                                                                                                                                                      |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST /v1/export`, `/v1/saved-queries/{id}/export`, `/v1/dashboards/{id}/run` | Streamed (`idempotentStream`): the response reaches the client as it is written, not held back, and is kept once it has ended, when it is at most 1 MB. A stream cut before its end (the client gone, a failure part-way) keeps nothing and frees the key at once. A gzipped one is unzipped on a repeat that does not take gzip; a CSV export's trailers are sent again |
| `POST /v1/uploads`                                                            | A multipart body no parser reads (`idempotentRawBody`): the request is compared by a digest of its bytes, the multipart boundary left out (a client makes a new one for each form), taken as the upload streams in. A repeat reads its body to compare it; one past the upload limit is `409 idempotency_key_reused`. The response is sent as written, like a stream's   |

## ETag and If-Match

A resource's `GET` returns a strong `ETag`: a hash of the JSON it sends, keys sorted, so any
change a client can see changes it. Fields that change when nobody edited the resource are left
out of the hash (`src/middleware/versions.ts`): a source's refresh status, size and sync state; a
table's measured rows and `lastSeenAt`; a saved query's `lastRunAt` and `youLastRanAt`; share
counts. Resources with one: a source, table, measure, metric, grant, principal limit, saved query,
dashboard, saved panel, the calendar and the Google connection, and the share lists of a saved
query, dashboard and saved panel and a source's measure editors.

An update (`PATCH`, `PUT`, `DELETE`) takes `If-Match: <etag>` with the version it changes.

- The version is not the current one: `412 precondition_failed`, and nothing is written. Read the
  resource again and apply the change to that.
- `*` matches any existing resource; a list of tags matches if one does; a weak tag (`W/"..."`)
  never matches (strong comparison).
- **Optional.** Without `If-Match` the update applies to whatever is there, as before. (Tereo
  answers `428 precondition_required` without it; Zeteo does not require it, as the coding
  standard allows, so that scripts and the MCP tools keep working. A client that wants safety
  sends it: the SDK's `modify` and the admin UI always do.)
- A resource that is gone is the update's own `404`, not a `412`.
- A successful update answers with the `ETag` of the resource as its `GET` shows it afterwards, so
  the client can go on from it without reading again.
- The check runs after the route's permission guards (a caller who may not update gets `403`
  first) and before anything is written. A caller who may update but not read the resource gets
  `403` for an `If-Match` they cannot have: the check reads the resource as the caller.
- **Two updates naming the same version:** a conditional update takes a Redis lock on the
  resource (`zeteo:if-match:<url>`) for the check and the write, so exactly one of two
  concurrent updates passes and the other is `412`. A caller who finds the lock held waits up to
  5 seconds, then gets `409 update_in_progress`. The lock covers conditional updates only: an
  update without the header is not serialised by it.
- **Sub-resources use their parent's version:** a dashboard's panel (`PATCH`/`DELETE`), a table's
  column and merged definition are checked against the dashboard's or table's `ETag`, and the
  response carries the parent's new one. A `PUT` of a share list is checked against the share
  list's own `ETag`.
- Not covered, with the reason: a relation, an identity key and its values (no single-resource
  `GET` to take a version from), and a staged upload (expires on its own). They keep last write
  wins.

The MCP tools call the services directly, so they send neither header: an update through MCP is
last write wins, as before.

## Errors

`idempotency_key_reused`, `idempotency_key_in_progress`, `idempotency_response_not_stored`,
`invalid_idempotency_key`, `precondition_failed` and `update_in_progress` are in
[errors.md](errors.md). CORS exposes `ETag`, `Idempotent-Replayed`, `Location` and `Retry-After`
to browsers.
