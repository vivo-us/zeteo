---
name: outbox
description: Transactions and audit entries in zeteo, withTransaction and audit(tx, …) in utils/transaction.ts, audit entries written to core.core_outbox in the mutation's own transaction and sent to tereo by the SDK's reaper, and adding an audit event. Use when writing a mutation that must be audited, adding or changing an audit event name, or touching the transaction helper, the outbox collector or the tereo client.
paths:
  - packages/zeteo/src/utils/transaction.ts
  - packages/zeteo/src/utils/db/outbox.ts
  - packages/zeteo/src/utils/tereo.ts
  - packages/zeteo/src/definitions/**
  - packages/zeteo/src/**/service.ts
  - packages/zeteo/scripts/tereo-provisioning.ts
---

# Transactional Writes: Audit Entries

Zeteo records each change's audit entry **in the transaction that makes the change**, so the entry
exists exactly when the change commits and not at all when it rolls back. It goes through
`@tereo-io/sdk`'s outbox: rows in zeteo's **own** database (`core.core_outbox`), sent to tereo after
commit by the SDK's reaper. Zeteo declares audit events only: it emits **no webhook events** and
has **no realtime or websocket outbox**. The helper is `withTransaction`, which also carries the audit entries.

| Piece              | File                                  | What it does                                                                                       |
| ------------------ | ------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `withTransaction`  | `utils/transaction.ts`                | Opens the transaction, gives the callback `tx`, writes the entries `audit(tx, …)` queued on it     |
| `audit(tx, …)`     | `utils/transaction.ts`                | Queues an audit entry on `tx`; written when the callback returns                                   |
| `AuditEntry`       | `utils/transaction.ts`                | `{ action: AuditEvent, resourceType, resourceId, actorId, metadata?, verb? }`                      |
| `VERB` map         | `utils/transaction.ts`                | The SDK verb (`CREATE`, `UPDATE`, `DELETE`, `ARCHIVE`) each event is sent with                     |
| `collector()`      | `utils/db/outbox.ts`                  | Stand-in client for `outbox.audit`: checks each row's SQL, writes all rows in one statement        |
| `AUDIT_EVENTS`     | `definitions/tereoDeclaration.ts`     | Event names (`zeteo.source.created`, ...) and their descriptions                                   |
| `core.core_outbox` | `prisma/schema.prisma` (`CoreOutbox`) | Pending rows in schema `core`; the reaper's SQL is hard-coded to its columns: never rename         |
| Tereo client       | `utils/tereo.ts`                      | `createCoreClient` with `outbox: { db: outboxDb, table: "core.core_outbox", dispatch: !testMode }` |

The reaper starts with `getTereo().start()` in `index.ts` and stops with `stopTereo` on shutdown.
There is one process type, so every pod dispatches. The declaration asks tereo for the
`audit_writer`, `user_resolver` and `group_resolver` roles; without `audit_writer` every send is
rejected.

## Call-Site Pattern

**Transactions open in controllers** (and MCP tools and jobs, which play their part), through
`withTransaction`; the controller passes `tx` to the `db` functions and the service's write
function. Services take `tx` and never open one. Network work (tereo, sources, Redis) runs before
it or after it. The controllers in `src/routes/` are the models; a service's write looks like:

```typescript
const updated = await withTransaction(async (tx) => {
  const row = await db.sources.updateActive(id, changes, tx);
  audit(tx, {
    action: AUDIT_EVENTS.sourceUpdated,
    resourceType: "source",
    resourceId: row.id,
    actorId: caller.userId,
    metadata: { changed: Object.keys(changes) },
  });
  return row;
});
// Redis, tereo and other network work: here, after the transaction.
```

- `audit(tx, entry)` only queues. The entries are written when the callback returns, in order, on the
  same `tx`; a throw writes none. An entry the SDK refuses (an undeclared event, a malformed row)
  fails the whole transaction.
- Every mutation has an `actorId`: the caller, or `SYSTEM_USER_ID` for background work
  (`jobs/refreshSources.ts`). Never leave it empty. Put no secret in `metadata`.
- `withTransaction` runs `SET LOCAL lock_timeout` from `DB_LOCK_TIMEOUT_MS`; a lock wait past it fails the
  request with 503. A transaction that must run longer passes `{ timeoutMs }`; the default is
  `DB_TRANSACTION_TIMEOUT_MS`.
- Plain reads are not audited. Query and export runs are: `zeteo.query.run`, `zeteo.export.started`
  and `zeteo.export.run`, through the same mechanism.

## Invariants

1. **Transactions open in controllers, through `withTransaction`**; nothing outside `utils/` calls
   `$transaction` (`tests/conventions/dbBoundary.unit.test.ts`). Documented exceptions, where one
   operation needs several transactions: `catalog/refresh.ts` (one per retry round, 120 s),
   `uploads/loading.ts` (the swap, also Sheets sync per table), `uploads/service.ts` `changeColumn`
   (description-only path), `engine/record.ts` (records at the end of a run from several places).
   `utils/db/uploadStorage.ts` keeps its own 600 s load transaction.
2. **No network call inside the transaction**: no tereo call, HTTP request or Redis command between
   opening and committing it. With the test hooks on (`TEST_HOOKS`) `utils/tereo.ts` throws when tereo's
   `auth`, `files`, `webhooks`, `audit` or `notifications` is called inside `withTransaction`
   (`assertNoTransaction`); production does not check, so keep to the rule yourself.
3. **Reading from a source happens outside any transaction.**
4. **Side effects after commit** (cache drops, pool retirement) run once `withTransaction` resolves; a
   failure logs and does not fail the request.

## Adding an Audit Event

1. Add the name to `AUDIT_EVENTS` in `definitions/tereoDeclaration.ts`, named
   `zeteo.<resource>.<verb>`, give it a description in `EVENT_DESCRIPTIONS`, and map it in the
   `VERB` record in `utils/transaction.ts` (the types fail until both exist).
2. `npm run tereo:provisioning` in `packages/zeteo`; commit `tereo-provisioning.json` with the
   declaration.
3. Call `audit(tx, { action: AUDIT_EVENTS.<name>, ... })` in the mutation's `withTransaction`.
4. Test that the entry exists after the change and not after a failed one
   (`tests/routes/v1/grants/grants.audit.test.ts` is a model).
5. Mention the event in the area's `docs/<area>.md`.

Removing or renaming an event that an audit consumer relies on is a breaking change.

## Reaper Behaviour and Tests

The SDK's reaper claims due rows with `FOR UPDATE SKIP LOCKED`, sends each to tereo and **deletes the
row on success**; failures back off, and a row that keeps failing is dead-lettered and kept. The row
id is the idempotency key, so a retry after a crash is deduplicated by tereo. Delivery is at least
once. In test mode `dispatch` is off, so rows stay in `core.core_outbox` for a test to read
(`tests/utils/transaction.test.ts`).

## Don't

- Don't call `getTereo().audit.log*` for a state change: it is best-effort and bypasses the outbox.
- Don't call `outbox.audit` directly; go through `withTransaction`, whose collector checks the SQL.
- Don't write an audit entry outside a transaction, or add one to a plain read.

Related: `backend`, `routes`.
