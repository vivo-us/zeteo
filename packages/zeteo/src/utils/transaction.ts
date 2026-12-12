import { runInTransactionScope, insideTransaction, getTereo } from "./tereo.js";
import type { AuditLogWritableAction } from "@tereo-io/sdk";
import type { Prisma } from "./db/prisma.js";
import { collector } from "./db/outbox.js";
import { prisma } from "./db/prisma.js";
import env from "../env.js";
import {
  AUDIT_EVENTS,
  type AuditEvent,
} from "../definitions/tereoDeclaration.js";

export interface AuditEntry {
  action: AuditEvent;
  resourceType: string;
  resourceId: string;
  /** The tereo user who made the change. */
  actorId: string;
  metadata?: Record<string, unknown>;
  /** The entry's verb, where the event's own does not fit this entry. */
  verb?: AuditLogWritableAction;
}

// Tereo's audit entries carry one of six verbs; the event name stays in the
// entry's metadata, so nothing of it is lost.
const VERB: Record<AuditEvent, AuditLogWritableAction> = {
  [AUDIT_EVENTS.sourceCreated]: "CREATE",
  [AUDIT_EVENTS.sourceUpdated]: "UPDATE",
  [AUDIT_EVENTS.sourceArchived]: "ARCHIVE",
  [AUDIT_EVENTS.sourceRefreshed]: "UPDATE",
  [AUDIT_EVENTS.sourceDeleted]: "DELETE",
  [AUDIT_EVENTS.sourceTransferred]: "UPDATE",
  [AUDIT_EVENTS.sourceTablesAdded]: "UPDATE",
  [AUDIT_EVENTS.sourceTableReuploaded]: "UPDATE",
  [AUDIT_EVENTS.sourceTableRemoved]: "UPDATE",
  [AUDIT_EVENTS.sourceTableSynced]: "UPDATE",
  [AUDIT_EVENTS.sourceMergedTableSaved]: "UPDATE",
  [AUDIT_EVENTS.managedTableCreated]: "CREATE",
  [AUDIT_EVENTS.managedTableUpdated]: "UPDATE",
  [AUDIT_EVENTS.managedColumnCreated]: "CREATE",
  [AUDIT_EVENTS.managedColumnUpdated]: "UPDATE",
  [AUDIT_EVENTS.managedColumnDeleted]: "DELETE",
  [AUDIT_EVENTS.managedRelationCreated]: "CREATE",
  [AUDIT_EVENTS.managedRelationDeleted]: "DELETE",
  [AUDIT_EVENTS.connectionUpdated]: "UPDATE",
  [AUDIT_EVENTS.relationDeclared]: "CREATE",
  [AUDIT_EVENTS.relationRenamed]: "UPDATE",
  [AUDIT_EVENTS.relationRemoved]: "DELETE",
  [AUDIT_EVENTS.grantCreated]: "CREATE",
  [AUDIT_EVENTS.grantUpdated]: "UPDATE",
  [AUDIT_EVENTS.grantRemoved]: "DELETE",
  [AUDIT_EVENTS.principalLimitCreated]: "CREATE",
  [AUDIT_EVENTS.principalLimitUpdated]: "UPDATE",
  [AUDIT_EVENTS.principalLimitRemoved]: "DELETE",
  [AUDIT_EVENTS.savedQueryCreated]: "CREATE",
  [AUDIT_EVENTS.savedQueryUpdated]: "UPDATE",
  [AUDIT_EVENTS.savedQueryDeleted]: "DELETE",
  [AUDIT_EVENTS.savedQueryShared]: "UPDATE",
  [AUDIT_EVENTS.savedQueryTransferred]: "UPDATE",
  [AUDIT_EVENTS.savedQueryCopied]: "CREATE",
  [AUDIT_EVENTS.dashboardCreated]: "CREATE",
  [AUDIT_EVENTS.dashboardUpdated]: "UPDATE",
  [AUDIT_EVENTS.dashboardDeleted]: "DELETE",
  [AUDIT_EVENTS.dashboardShared]: "UPDATE",
  [AUDIT_EVENTS.dashboardTransferred]: "UPDATE",
  [AUDIT_EVENTS.dashboardCopied]: "CREATE",
  [AUDIT_EVENTS.savedPanelCreated]: "CREATE",
  [AUDIT_EVENTS.savedPanelUpdated]: "UPDATE",
  [AUDIT_EVENTS.savedPanelDeleted]: "DELETE",
  [AUDIT_EVENTS.savedPanelShared]: "UPDATE",
  [AUDIT_EVENTS.savedPanelTransferred]: "UPDATE",
  [AUDIT_EVENTS.savedPanelCopied]: "CREATE",
  [AUDIT_EVENTS.calendarUpdated]: "UPDATE",
  [AUDIT_EVENTS.identityKeyCreated]: "CREATE",
  [AUDIT_EVENTS.identityKeyUpdated]: "UPDATE",
  [AUDIT_EVENTS.identityKeyRemoved]: "DELETE",
  [AUDIT_EVENTS.identityValuesAdded]: "UPDATE",
  [AUDIT_EVENTS.identityValueRemoved]: "UPDATE",
  [AUDIT_EVENTS.measureCreated]: "CREATE",
  [AUDIT_EVENTS.measureUpdated]: "UPDATE",
  [AUDIT_EVENTS.measureDeleted]: "DELETE",
  [AUDIT_EVENTS.measureEditorsUpdated]: "UPDATE",
  [AUDIT_EVENTS.metricCreated]: "CREATE",
  [AUDIT_EVENTS.metricUpdated]: "UPDATE",
  [AUDIT_EVENTS.metricDeleted]: "DELETE",
  [AUDIT_EVENTS.queryRun]: "CREATE",
  [AUDIT_EVENTS.exportStarted]: "CREATE",
  // Ends the run its start created; an export refused before it started
  // creates its run instead (`recordRun` says so).
  [AUDIT_EVENTS.exportRun]: "UPDATE",
};

export interface TransactionOptions {
  /** How long the transaction may run; DB_TRANSACTION_TIMEOUT_MS when unset. */
  timeoutMs?: number;
}

// Entries `audit(tx, …)` recorded, written by the `withTransaction` that
// opened `tx` when its callback returns.
const pendingAudit = new WeakMap<Prisma.TransactionClient, AuditEntry[]>();

/**
 * Records an audit entry on `tx`. It is written to `core.outbox` with the
 * rest of the transaction when the callback returns, in call order, so it
 * exists exactly when the change commits.
 */
export const audit = (
  tx: Prisma.TransactionClient,
  entry: AuditEntry
): void => {
  const entries = pendingAudit.get(tx);
  if (!entries) throw new Error("audit() called outside withTransaction");
  entries.push(entry);
};

/**
 * Runs `fn` in one transaction, opened by the controller (standards 5.8) and
 * passed down as `tx` to every `db` call and to `audit(tx, …)`. When `fn`
 * returns, the recorded entries go to `core.outbox` in that same transaction,
 * so they exist exactly when the change commits. An entry tereo would refuse
 * fails the transaction. A lock wait longer than DB_LOCK_TIMEOUT_MS fails it
 * too (503, `isDatabaseBusy`). Nothing calls tereo, a source or Redis inside
 * it, and a transaction never opens inside another.
 */
export const withTransaction = async <T>(
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  options: TransactionOptions = {}
): Promise<T> => {
  if (insideTransaction()) {
    throw new Error("withTransaction called inside a transaction");
  }
  return prisma.$transaction(
    async (tx) => {
      const entries: AuditEntry[] = [];
      pendingAudit.set(tx, entries);
      // SET takes no parameters; the value is an integer from the env schema.
      await tx.$executeRawUnsafe(
        `SET LOCAL lock_timeout = ${env.DB_LOCK_TIMEOUT_MS}`
      );
      // A transaction given longer than the default to run (a refresh, an
      // upload swap) is known-long work: its statements may take that long.
      if (
        options.timeoutMs !== undefined &&
        options.timeoutMs > env.DB_STATEMENT_TIMEOUT_MS
      ) {
        await tx.$executeRawUnsafe(
          `SET LOCAL statement_timeout = ${Math.floor(options.timeoutMs)}`
        );
      }
      const result = await runInTransactionScope(() => fn(tx));
      if (entries.length > 0) {
        const { outbox } = getTereo();
        const pending = collector();
        for (const entry of entries) {
          await outbox.audit(pending.client, {
            userId: entry.actorId,
            action: entry.verb ?? VERB[entry.action],
            entityType: entry.resourceType,
            entityId: entry.resourceId,
            metadata: { ...entry.metadata, event: entry.action },
          });
        }
        await pending.flush(tx);
      }
      return result;
    },
    options.timeoutMs === undefined ? undefined : { timeout: options.timeoutMs }
  );
};
