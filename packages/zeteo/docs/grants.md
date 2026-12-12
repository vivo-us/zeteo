# Grants

A grant gives one Tereo user or group the right to query one table. The admin API is under
`/v1/grants` (the reference is `openapi/openapi.yaml`). Access is default deny: a table with no
grant is invisible to everyone.

| Route                                                                                                                                             | Permission           | Result                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------- |
| `GET /v1/grants` ([paging, sorting and filters](lists.md): `filter[principalType]`, `filter[principalId]`, `filter[tableId]`, `filter[sourceId]`) | `zeteo.grants.read`  | a page of grants                                                                                              |
| `POST /v1/grants`                                                                                                                                 | `zeteo.grants.write` | `201`, the grant                                                                                              |
| `GET /v1/grants/:grantId`                                                                                                                         | `zeteo.grants.read`  | the grant                                                                                                     |
| `PUT /v1/grants/:grantId`                                                                                                                         | `zeteo.grants.write` | the grant                                                                                                     |
| `DELETE /v1/grants/:grantId`                                                                                                                      | `zeteo.grants.write` | `204`                                                                                                         |
| `GET /v1/grants/effective` (`userId`, `tableId`, `organizationId`)                                                                                | `zeteo.grants.read`  | one user's combined access to one table: columns, rows, the rule in words, the grants it comes from, warnings |

Identity keys and their values, which rules compare columns with, are under `/v1/identity-keys`
([row-rules.md](row-rules.md)).

`write` includes `read`. A caller without the permission gets `403 forbidden` before the body is
validated. Both permissions are for administrators and are never assignable through an
organization.

## The grant

`{ id, principalType, principalId, principalStatus, source: { id, slug }, table: { id,
schemaName, name, missing }, allColumns, canWrite, columns: [{ id, name, missing }], ownerGrant,
rowAccess, rowRule, rowRuleDescription, rowRuleProblems, createdBy, createdAt, updatedBy,
updatedAt }`; `updatedBy` is who last changed it (its creator until someone does). The row fields say which rows the grant reaches ([row-rules.md](row-rules.md)).

- `canWrite` (default `false`) lets the principal write the rows of a **managed** table (it also reads, as any
  grant does). It needs `allColumns` (`422 write_grant_needs_all_columns`) and a managed table (`422
table_not_writable`); the owner's grant on a managed table has it and cannot lose it. A caller writes only
  with `zeteo.data.write` too. The rows a caller may write are the formula of [row-rules.md](row-rules.md) over
  their write grants alone, limited to the rows they can read (a caller never writes a row they cannot
  read): a read grant's `all` does not widen them. A `PUT` takes `canWrite` too and defaults it to
  `false`, so replacing a write grant means sending `canWrite: true`
  ([managed-tables.md](managed-tables.md)). `GET /v1/grants/effective` adds
  `canWrite` and `writeReach` (`all`, `limited`, `none`).
- `principalType` is `user` or `group`; `principalId` is the Tereo id. A grant does not need its
  principal to exist when it is created, and a user's id and a group's id with the same value are
  different principals.
- A principal has at most one grant per table (`409 grant_exists`); change its columns with `PUT`.
- Create takes `{ principalType, principalId, tableId, allColumns: true }` or the same with
  `allColumns: false` and `columnIds`, 1 to 500 distinct ids of columns of that table
  (`422 invalid_grant` for any that is not, including an id that does not exist at all).
- Create may also take `rowAccess` (`unlimited_default`, the default; `all`; or `rule`, with
  `rowRule` and optionally `rowRuleDescription`). A rule that is not valid is `400
invalid_row_rule`, with `path` into the body.
- `PUT` takes the columns half (`{ allColumns: true }` or `{ allColumns: false, columnIds }`)
  and the rows half (`rowAccess`, `rowRule`, `rowRuleDescription`) and replaces both whole.
  `rowAccess` is **required** on a `PUT`, so a body of columns only (`400`) cannot drop a rule. The
  principal and the table never change.
- Unknown `tableId` is `404 not_found`. A table of an archived source takes no new grant and no
  change to a grant (`409 source_archived`); removing one still works.
- `columns` lists the granted columns in table order, empty when `allColumns` is true.
- Each create, replace and removal writes one audit entry (`zeteo.grant.created`,
  `zeteo.grant.updated`, `zeteo.grant.removed`) in the same transaction, with
  `{ sourceId, tableId, principalType, principalId, allColumns, columnIds, rowAccess,
rowRule, rowRuleDescription }` as metadata. A refused request writes none.

## Rules

- **Default deny.** A newly found table has no grants.
- **Grants add up.** A user's access is the union of their own grants and those of every group they
  are in (global groups, and those of the organization the token was issued for). There are no deny
  rules. Columns are the union; **rows** follow the row rules formula: any `all` grant gives every
  row, else the rules of the `rule` grants are OR'd, else every row ([row-rules.md](row-rules.md)).
  Only the grants active for the sign-in count, rules included: a rule on an organization's group
  applies only when the user is signed in to that organization. So a grant that doesn't limit rows,
  on a global group or on the user, gives **every row** whenever the user signs in outside that
  organization (to another, or to none), and a user who belongs to no active organization (created
  by an admin and never added to one, or whose organizations are all inactive) gets a token without
  one, for whom every organization group's rule drops out. To limit someone everywhere, put the
  rule on a user or global-group grant
  ([row-rules.md](row-rules.md#organization-scoped-groups)).
- **New columns stay hidden on explicit grants.** A grant with a column list does not include
  columns added later. An `allColumns` grant does.
- **Drift is tracked, not destructive.** A table or column the last refresh did not find is shown
  with `missing: true`; queries naming it fail clearly and the grant keeps it, so the access returns
  when the column does.
- **A view is granted as itself.** A grant on a view exposes what the view exposes.
- **A relation is usable only when every key column on both sides is granted.**
- **An upload source's owner holds a locked grant.** The owner of an upload source has an `allColumns` grant
  on each of its tables, flagged `ownerGrant`, which cannot be removed or narrowed. An owner may also
  list, create, change and remove grants on their own tables, with groups limited to global ones and
  those of their signed-in organization ([uploads.md](uploads.md#owning-granting-and-sharing)).
  A row rule an owner writes may not use identity values (`400 invalid_row_rule`;
  [row-rules.md](row-rules.md#the-rule)).

## Principal statuses

`principalStatus` says whether Tereo still knows the principal. It is looked up when a grant is
shown (once per distinct principal in a list), never stored.

| Status     | Meaning                                                                                     |
| ---------- | ------------------------------------------------------------------------------------------- |
| `active`   | Tereo knows the user or group                                                               |
| `orphaned` | A user or group Tereo does not have. The grant is inert and stays until an admin removes it |
| `unknown`  | A principal whose lookup failed                                                             |

A failed lookup is logged and shown as `unknown`; it never fails the request, since the grant itself
was read or changed.

Zeteo reads a user's groups from Tereo (that is how a group's grants reach its members) under the
core role `user_resolver`, and a group by id under `group_resolver`; its provisioning document
requests both. `group_resolver` is read-only access to every group, global and in every
organization: list and search them, each one's roles, its members' names, emails and active flag,
its SCIM skipped members' names and emails, and `auth.group.*` webhook events; Zeteo only reads a
group by id. Without `group_resolver` Tereo refuses every group lookup, so each group principal
is `unknown`. Tereo archives groups rather than deleting them, and an archived group is `active`:
Tereo still knows it, though it lists only a user's unarchived groups, so its grants reach no one.
The status only reports; a group grant counts for its members whatever its status.

## Concurrency limits

Each user may run `USER_QUERY_CONCURRENCY` queries and `USER_EXPORT_CONCURRENCY` exports at once
([querying.md](querying.md#limits)). An administrator can give a user (a service account included)
or a group its own limits instead, under the same permissions as grants:

| Route                                                                                                                | Permission           | Result           |
| -------------------------------------------------------------------------------------------------------------------- | -------------------- | ---------------- |
| `GET /v1/principal-limits` ([paging, sorting and filters](lists.md): `filter[principalType]`, `filter[principalId]`) | `zeteo.grants.read`  | a page of limits |
| `POST /v1/principal-limits`                                                                                          | `zeteo.grants.write` | `201`, the row   |
| `GET /v1/principal-limits/:principalLimitId`                                                                         | `zeteo.grants.read`  | the row          |
| `PATCH /v1/principal-limits/:principalLimitId`                                                                       | `zeteo.grants.write` | the row          |
| `DELETE /v1/principal-limits/:principalLimitId`                                                                      | `zeteo.grants.write` | `204`            |

The row: `{ id, principalType, principalId, principalStatus, queryConcurrency,
exportConcurrency, createdBy, createdAt, updatedBy, updatedAt }`, with `principalStatus` as for a grant
([above](#principal-statuses)) and a limit the row does not set shown as `null`.

- Create takes `{ principalType, principalId, queryConcurrency?, exportConcurrency? }` with at
  least one limit: `queryConcurrency` 1 to 100, `exportConcurrency` 1 to 10 (`400
invalid_request` otherwise). A principal has at most one row (`409 conflict`). Like a grant, a
  row does not need its principal to exist; a row for a principal Tereo does not know is inert.
- `PATCH` takes either limit or both; `null` clears one. A change that would leave neither set is
  `400 invalid_request`: remove the row instead. The principal never changes.
- Removing a row that is not there, also one another request has just removed, is
  `404 not_found`.
- Each create, change and removal writes one audit entry (`zeteo.principal_limit.created`,
  `zeteo.principal_limit.updated`, `zeteo.principal_limit.removed`) in the same transaction, with
  `{ principalType, principalId, queryConcurrency, exportConcurrency }` as metadata and, on a
  change, the values before it under `previous`. A refused request writes none.

Which limit applies is decided for each limit apart, as each query or export starts: the user's own
row if it sets that limit; otherwise the highest value among the rows of the groups that count for
the user (the same groups as for grants); otherwise the environment's default. A group's row
replaces the default even when it is lower. A change applies to the runs that start after it.

Every source keeps its own limits on top (`queryConcurrency`, `exportConcurrency`,
[sources.md](sources.md#the-source)): a user allowed ten queries is still refused at once with
`429 source_busy` when a source that runs five already has five running; nothing waits for a slot.
