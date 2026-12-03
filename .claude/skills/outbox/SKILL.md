---
name: outbox
description: Transactions and audit entries in zeteo, withAudit in utils/transaction.ts, audit entries written to core.core_outbox in the mutation's own transaction and sent to tereo by the SDK's reaper, and adding an audit event. Use when writing a mutation that must be audited, adding or changing an audit event name, or touching the transaction helper, the outbox collector or the tereo client.
paths:
  - packages/zeteo/src/utils/transaction.ts
  - packages/zeteo/src/utils/outboxCollector.ts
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
has **no realtime or websocket outbox**. The helper is `withAudit`, not a general `withTransaction`.

| Piece              | File                                  | What it does                                                                                     |
| ------------------ | ------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `withAudit`        | `utils/transaction.ts`                | Opens the transaction, gives the callback `(tx, audit)`, writes the queued entries on `tx`       |
| `AuditEntry`       | `utils/transaction.ts`                | `{ action: AuditEvent, resourceType, resourceId, actorId, metadata?, verb? }`                    |
| `VERB` map         | `utils/transaction.ts`                | The SDK verb (`CREATE`, `UPDATE`, `DELETE`, `ARCHIVE`) each event is sent with                   |
| `collector()`      | `utils/outboxCollector.ts`            | Stand-in client for `outbox.audit`: checks each row's SQL, writes all rows in one statement      |
| `AUDIT_EVENTS`     | `definitions/tereoDeclaration.ts`     | Event names (`zeteo.source.created`, ...) and their descriptions                                 |
| `core.core_outbox` | `prisma/schema.prisma` (`CoreOutbox`) | Pending rows in schema `core`; the reaper's SQL is hard-coded to its columns: never rename       |
| Tereo client       | `utils/tereo.ts`                      | `createCoreClient` with `outbox: { db: prisma, table: "core.core_outbox", dispatch: !testMode }` |

The reaper starts with `getTereo().start()` in `index.ts` and stops with `stopTereo` on shutdown.
There is one process type, so every pod dispatches. The declaration asks tereo for the
`audit_writer`, `user_resolver` and `group_resolver` roles; without `audit_writer` every send is
rejected.

## Call-Site Pattern

The services in `src/*/service.ts` (`sources/service.ts`, `grants/service.ts`, ...) are the models:

```typescript
const updated = await withAudit(async (tx, audit) => {
  const row = await tx.source.update({ where: { id }, data: changes });
  audit({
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

- `audit(entry)` only queues. The entries are written when the callback returns, in order, on the
  same `tx`; a throw writes none. An entry the SDK refuses (an undeclared event, a malformed row)
  fails the whole transaction.
- Every mutation has an `actorId`: the caller, or `SYSTEM_USER_ID` for background work
  (`jobs/refreshSources.ts`). Never leave it empty. Put no secret in `metadata`.
- `withAudit` runs `SET LOCAL lock_timeout` from `DB_LOCK_TIMEOUT_MS`; a lock wait past it fails the
  request with 503. A transaction that must run longer passes `{ timeoutMs }`; the default is
  `DB_TRANSACTION_TIMEOUT_MS`.
- Plain reads are not audited. Query and export runs are: `zeteo.query.run`, `zeteo.export.started`
  and `zeteo.export.run`, through the same mechanism.

## Invariants

1. **A change that must be audited runs in `withAudit`.** `prisma.$transaction` is also called
   directly in `uploads/` (storage, staging) and `utils/db/` for work with no audit entry; a new
   audited mutation uses `withAudit`.
2. **No network call inside the transaction**: no tereo call, HTTP request or Redis command between
   opening and committing it. In test mode (`TEREO_TEST_MODE`) `utils/tereo.ts` throws when tereo's
   `auth`, `files`, `webhooks`, `audit` or `notifications` is called inside `withAudit`
   (`assertNoTransaction`); production does not check, so keep to the rule yourself.
3. **Reading from a source happens outside any transaction.**
4. **Side effects after commit** (cache drops, pool retirement) run once `withAudit` resolves; a
   failure logs and does not fail the request.

## Adding an Audit Event

1. Add the name to `AUDIT_EVENTS` in `definitions/tereoDeclaration.ts`, named
   `zeteo.<resource>.<verb>`, give it a description in `EVENT_DESCRIPTIONS`, and map it in the
   `VERB` record in `utils/transaction.ts` (the types fail until both exist).
2. `npm run tereo:provisioning` in `packages/zeteo`; commit `tereo-provisioning.json` with the
   declaration.
3. Call `audit({ action: AUDIT_EVENTS.<name>, ... })` in the mutation's `withAudit`.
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
- Don't call `outbox.audit` directly; go through `withAudit`, whose collector checks the SQL.
- Don't write an audit entry outside a transaction, or add one to a plain read.

Related: `backend`, `routes`.
