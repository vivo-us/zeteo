---
name: outbox
description: Transactions, audit entries, webhook events and realtime hints in an app service — withTransaction in utils/transaction.ts, @tereo-io/sdk's outbox (audit(tx, …) / emit(tx, …)) written in the mutation's own transaction, the core_outbox table and its reaper, the realtime outbox, and adding an event type. Use when writing a mutation that must be audited, emit a webhook event or push a live update; adding or changing an event type; touching the transaction helper; or wiring the Tereo outbox.
paths:
  - packages/zeteo/src/routes/**
  - packages/zeteo/src/jobs/**
  - packages/zeteo/src/utils/transaction.ts
  - packages/zeteo/src/utils/outbox.ts
  - packages/zeteo/src/utils/realtime.ts
  - packages/zeteo/src/utils/tereo.ts
  - packages/zeteo/src/worker.ts
  - packages/zeteo/src/definitions/**
  # project: Zeteo's outbox collector is utils/db/outbox.ts and its services write the audit entries.
  - packages/zeteo/src/utils/db/outbox.ts
  - packages/zeteo/src/**/service.ts
---

# Transactional Writes: Audit Entries, Webhook Events, Realtime Hints

An app service records every change's audit entry and webhook event **in the transaction that makes
the change**, so they exist exactly when the business write commits and not at all when it rolls
back (standards 5.8). It does this through `@tereo-io/sdk`'s outbox: rows in the service's **own**
database, sent to Tereo after commit by a reaper. Live updates to browsers follow the same pattern
through a realtime outbox (5.14).

Worked example: the service template in the
[VIVO coding standards](https://github.com/vivo-us/vivo-coding-standards) repository. The files
below are under `templates/service/packages/exampleo/src/`.

| Piece              | Template file                                     | What it does                                                                                        |
| ------------------ | ------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `withTransaction`  | `utils/transaction.ts`                            | Opens the mutation's transaction; the only way code outside `utils/` starts one                     |
| `audit(tx, …)`     | `utils/outbox.ts`                                 | Writes an audit row on `tx` through `getTereo().outbox.audit`                                       |
| `emit(tx, …)`      | `utils/outbox.ts`                                 | Writes a webhook row on `tx` through `getTereo().outbox.emit`, typed to the declared event types    |
| `core.core_outbox` | `prisma/schema.prisma` (`CoreOutbox`)             | Pending rows: `destination = "audit"` or `"webhook"`, in the service's `core` schema                |
| The Tereo client   | `utils/tereo.ts`                                  | One `createCoreClient({ …, outbox: { db: prisma, table: "core.core_outbox", dispatch } })`          |
| Reaper             | started by `getTereo().start()`                   | Claims due rows, sends them to Tereo, deletes on success; dispatches only where `ROLE` is not `api` |
| Realtime hint      | `utils/realtime.ts`, `utils/db/realtimeOutbox.ts` | Writes a socket message on `tx`; the worker's `jobs/realtimeRelay.ts` publishes it after commit     |

Tereo's database is not the service's, so nothing here writes Tereo's tables. Tereo itself is the
one exception to the SDK calls: it owns the outbox, so it writes audit entries and events with its
own `logAuditTx(tx, …)` / `emitTx(tx, …)`, still inside `withTransaction`.

Zeteo's helper is `withTransaction(fn(tx), { timeoutMs? })` in `utils/transaction.ts`, which also
carries the audit entries: `audit(tx, entry)` (in `utils/transaction.ts`, not `utils/outbox.ts`)
only queues an entry on `tx`, and `withTransaction` writes the queued entries, in order, on the same
`tx` when the callback returns; a throw writes none. The entry is
`{ action: AuditEvent, resourceType, resourceId, actorId, metadata?, verb? }`, and the `VERB` record
in `utils/transaction.ts` gives the SDK verb (`CREATE`, `UPDATE`, `DELETE`, `ARCHIVE`) each event is
sent with. `utils/db/outbox.ts` (`collector()`) stands in for the client's `outbox.audit`: it checks
each row's SQL and writes all rows in one statement. Nothing else is written alongside the outbox.

<!-- project: Zeteo declares audit events only: it emits no webhook events and has no realtime or
websocket outbox, so `emit`, the realtime hint, "Realtime Hints" and the webhook parts of "Adding an
Event Type" do not apply; its event names are `AUDIT_EVENTS` in `definitions/tereoDeclaration.ts`
(`zeteo.source.created`, ...). The Tereo client is `createCoreClient` with
`outbox: { db: outboxDb, table: "core.core_outbox", dispatch: !env.TEST_HOOKS }`: every role
dispatches, and with the test hooks on rows stay in `core.core_outbox` for a test to read
(`tests/utils/transaction.test.ts`). The declaration asks for `audit_writer`, `user_resolver` and
`group_resolver`. -->

<!-- project: Zeteo's call-site pattern. Transactions open in controllers, MCP tools and jobs;
services take `tx` and never open one; network work (Tereo, sources, Redis) runs before or after.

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
```

`actorId` is the caller, or `SYSTEM_USER_ID` (`definitions/systemUser.ts`) for background work.
`withTransaction` runs `SET LOCAL lock_timeout` from `DB_LOCK_TIMEOUT_MS` (a lock wait past it is a
503) and times out after `DB_TRANSACTION_TIMEOUT_MS` unless `timeoutMs` says longer. Query and
export runs are audited too (`zeteo.query.run`, `zeteo.export.started`, `zeteo.export.run`). -->

<!-- project: Zeteo's documented exceptions to "transactions open in controllers", where one operation
needs several transactions: `catalog/refresh.ts` (one per retry round, 120 s), `uploads/loading.ts`
(the swap, and Sheets sync per table), `uploads/service.ts` `changeColumn` (description-only path)
and `engine/record.ts` (records at the end of a run); `utils/db/uploadStorage.ts` keeps its own
600 s load transaction. Zeteo's `utils/tereo.ts` throws on a Tereo call inside `withTransaction`
only with the test hooks on (`assertNoTransaction`); production does not check. Reading from a
source happens outside any transaction. -->

<!-- project: Adding an audit event in Zeteo: add the name to `AUDIT_EVENTS`, its description to
`EVENT_DESCRIPTIONS` (both `definitions/tereoDeclaration.ts`) and its verb to `VERB`
(`utils/transaction.ts`); run `npm run tereo:provisioning` in `packages/zeteo` and commit
`tereo-provisioning.json`; call `audit(tx, { action: AUDIT_EVENTS.<name>, ... })`; test that the
entry exists after the change and not after a failed one (`tests/routes/v1/grants/grants.audit.test.ts`);
mention it in the area's `docs/<area>.md`. Don't call `outbox.audit` directly: go through
`withTransaction`, whose collector checks the SQL. -->

## Mental Model

1. The **controller** opens the transaction with `withTransaction(async (tx) => …)`, makes the
   business write through `db.*(…, tx)`, then calls `audit(tx, …)`, `emit(tx, …)` and the realtime
   publish on the same `tx`.
2. **After commit**, the reaper claims due rows with `FOR UPDATE SKIP LOCKED`, sends each
   (`audit` → `audit.logAsync`, `webhook` → `webhooks.emitAsync`) and **deletes the row on
   success**. Failures back off; after `maxAttempts` the row is **dead-lettered and kept** for
   replay (a retention job deletes old dead letters: `jobs/outboxRetention.ts`).
3. **The outbox row id is the idempotency key**, injected by the reaper, so a retry after a crash
   between send and delete is deduplicated by Tereo.

## Call-Site Pattern

The template's controllers are the example: `createProject` in
`routes/v1/projects/controllers.ts`, `updateProject` and the archive/restore handlers in
`routes/v1/projects/project/controllers.ts`. Their shape:

```typescript
const project = await withTransaction(async (tx) => {
  const existing = await lockForWrite(req, projectId, tx);
  const updated = await db.projects.update(
    projectId,
    changes,
    caller.userId,
    tx
  );
  await audit(tx, {
    userId: caller.userId,
    organizationId: caller.organizationId,
    action: "UPDATE",
    entityType: "Project",
    entityId: updated.id,
    entityName: updated.name,
    changes: AuditLogServiceClient.computeChanges(
      formatProject(existing),
      formatProject(updated)
    ),
  });
  await emit(tx, {
    organizationId: caller.organizationId,
    eventType: "zeteo.project.updated",
    entityType: "Project",
    entityId: updated.id,
    data: formatProject(updated),
  });
  await publishProjectChanged(tx, updated);
  return updated;
});

// Cache invalidation is a Redis publish: after commit, never inside.
await invalidateProject(project.id);
```

- `audit(tx, entry)`: `userId` (the actor), `action`
  (`CREATE | UPDATE | DELETE | MERGE | ARCHIVE | RESTORE`), `entityType`, `entityId`, and optionally
  `organizationId`, `entityName`, `changes`, `metadata`, `ipAddress`, `correlationId`. Nothing is
  filled from the request; pass `ipAddress` and `correlationId` yourself if you want them.
- `emit(tx, event)`: `organizationId`, `eventType`, `entityType`, `entityId`, `data`. A type missing
  from the declaration throws now, not at dispatch.
- `AuditLogServiceClient.computeChanges(old, next)` gives an UPDATE's field diff; pass it only the
  fields the API shows (never a sealed secret).
- Leave `idempotencyKey` out: the reaper sets it to the row id.
- **Every mutation has an actor**: the caller (a person, or a client's service account), or the
  service's system user for background work. Never leave `userId` empty.

## Four Invariants

1. **Transactions open in controllers, through `withTransaction`.** Code outside `utils/` never
   calls `prisma.$transaction`.
2. **Inside the transaction**: outbox and realtime writes use the same `tx` as the business write,
   called last, just before returning from the callback.
3. **No network inside the transaction**: no call to Tereo, any HTTP API or a Redis publish
   between opening and committing it; the round trip holds row locks and a connection. The
   template's `utils/tereo.ts` throws when a Tereo call is made inside one (`inTransaction()`).
4. **After the transaction**: side effects with no database write (a cache invalidation) run once
   it resolves. A failed one logs and never fails the request.

## Realtime Hints (5.14)

- A change that a browser should see writes a message to the realtime outbox in its transaction
  (`publish(tx, rooms, message)` in `utils/realtime.ts`), addressed to rooms named `<kind>:<id>`.
- The worker's relay job claims rows with `FOR UPDATE SKIP LOCKED`, publishes them through the
  socket.io Redis emitter and deletes them. API pods never emit.
- The message is a hint (`{ type: "project.changed", id }`), not the data. The one exception is a
  stream whose clients can't refetch everything they show (chat): its messages may carry data when
  each has a cursor the client resyncs from on reconnect; the service's docs say which messages
  do. Types and room helpers come from the `-sdk` package.

## Setup

1. **The table**: a migration creates `core.core_outbox` from the SDK's `CoreOutbox` Prisma model
   or `outboxTableSql("core.core_outbox")`. The reaper's SQL is hard-coded to its column names;
   never rename them.
2. **The client**: `createCoreClient` once, in `utils/tereo.ts`, with `dispatch: env.ROLE !== "api"`.
   `getTereo().start()` at boot starts the reaper; `stop()` on shutdown.
3. **The roles**: the declaration asks for `audit_writer` and `webhook_publisher`
   (`service.access.roles` in `definitions/tereoDeclaration.ts`). Without them every send is
   rejected.

## Adding an Event Type

1. Add it to the `-sdk` package's event list (`templates/service/packages/exampleo-sdk/src/events.ts`)
   and give it a description in `src/definitions/`, named `zeteo.<resource>.<verb>`.
2. `npm run tereo:provisioning` and commit the regenerated document; a unit test fails when it is
   stale.
3. `emit(tx, { eventType: "…" })` in the mutation.
4. Document it in the OpenAPI `webhooks:` section (`openapi` skill) and the area's doc page.

Removing or renaming an event type subscribers rely on is a breaking change: a `major` version plan.

## Reaper Behaviour

Defaults: `pollIntervalMs` 1000, `batchSize` 100, `maxAttempts` 100, `retryBaseMs` 2000,
`maxBackoffMs` 30 min, `claimTtlMs` 5 min. Sequential within a batch, oldest first. A permanent
rejection (a 4xx other than 401, 408, 409, 429) dead-letters at once; watch for
`outbox.dead_letter` logs. **Replay**: clear `dead_lettered_at`, set `attempts = 0` and
`next_attempt_at = NOW()`. `processBatch()` is public; tests may call it to drain the outbox.

Delivery is **at least once**, deduplicated by Tereo for 24 hours, and **unordered**: a `created`
and an `updated` for the same entity can arrive in either order.

## Don't

- Don't call `audit` / `emit` outside a transaction. With no paired write (rare), open one for the
  record alone.
- Don't use `audit.log` / `webhooks.emit` (or their `Async` variants) for state changes. They are
  best-effort and bypass the outbox.
- Don't emit an event type that isn't declared, or add audit entries or events to read endpoints.
- Don't send a socket message from an API pod or before commit.

## Gotchas

- **A rolled-back transaction leaves no outbox row**: keep a test that shows it.
- **Tests read a copy of the outbox**: the reaper deletes rows once Tereo takes them, so the
  template's `globalSetup` installs a trigger that logs every insert to `core.test_outbox_log`
  (`tests/support/outboxLog.ts`), with the id of the transaction that wrote it.
- **`userId` must be a user Tereo knows**; Tereo answers 400 for an unknown user or organization
  and the row dead-letters.
