---
"@zeteo-io/sdk": major
---

The SDK follows Zeteo's list pagination (standard 5.15) and camelCase API fields. Breaking:

- **Pages are `{ data, hasMore, limit, nextCursor, prevCursor, total? }`**, and `paginate` follows `nextCursor`. `Page<T>` has the new fields; `identityKeys.list` is paged (pass `{ limit, cursor }` or use `paginate`).
- **List calls take `sort`, `sortDir`, `filter` and `includeTotal`.** `filter` is typed per list (`ListGrantsOptions["filter"]`, `ListRunsOptions["filter"]`, ...): a bare value is equals, an array is `in`, an object names operators (`contains`, `startsWith`, `endsWith`, `gt`, `gte`, `lt`, `lte`, a range with two bounds). Filters that were plain options move into `filter`: `principalType`, `principalId`, `tableId`, `sourceId`, `userId`, `outcome`, `savedQueryId`, `type`, `ownerId`, and so on. `q` is `filter: { name: { contains } }`, and `shared_with_type` with `shared_with_id` are `filter.sharedWithUserId` and `filter.sharedWithGroupId`. `ownerId: "me"` on `sources.list` is `mine: true`. `scope`, `includeArchived` and `includeMissing` stay options. New exports: `IdFilter`, `TextFilter`, `RangeFilter`, `FilterOperator`, `SortDirection`, `ListIdentityKeysOptions`, `ListRelationsOptions`; `limit` is 1 to 200.
- **Every field the SDK reads or writes is camelCase** (`principal_type` is `principalType`, `rows_limited` is `rowsLimited`, `timeout_ms` is `timeoutMs`, `retry_after` is `retryAfter`, ...). Error codes, enum values and the error body's `error`, `error_description` and `request_id` are unchanged. Needs a Zeteo server with the matching change.
- **`principals.search` and `me.principals` take `{ type, name, limit?, cursor?, sortDir? }`** (`q` is `name`) and resolve a `Page<Principal>`; `principals.all(options?)` and `me.allPrincipals(options?)` are paged too (`ListPrincipalsOptions`) and no longer carry `truncated` (`AllPrincipals` is gone).
