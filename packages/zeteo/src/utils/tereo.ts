import { SERVICE_SLUG, AUDIT_EVENTS } from "../definitions/tereoDeclaration.js";
import { createCoreClient, type CoreClient } from "@tereo-io/sdk";
import { AsyncLocalStorage } from "node:async_hooks";
import { outboxDb } from "./db/index.js";
import { logger } from "./logger.js";
import { redis } from "./redis.js";
import env from "../env.js";

let client: CoreClient | null = null;

const transactionScope = new AsyncLocalStorage<true>();

/** `withTransaction` runs its callback through this, for `assertNoTransaction`. */
export const runInTransactionScope = <T>(fn: () => Promise<T>): Promise<T> =>
  transactionScope.run(true, fn);

/**
 * With the test hooks on, throws when a call to tereo runs inside a
 * `withTransaction` transaction: the round trip would hold the transaction's
 * row locks and its connection. Production skips the check.
 */
export const assertNoTransaction = (call: string): void => {
  if (env.TEST_HOOKS && transactionScope.getStore()) {
    throw new Error(`${call} called inside a withTransaction transaction`);
  }
};

/** True while a `withTransaction` callback runs. */
export const insideTransaction = (): boolean =>
  transactionScope.getStore() === true;

/** With the test hooks on, `target` with every method call checked by `assertNoTransaction`. */
const guardTereoCalls = <T extends object>(name: string, target: T): T =>
  new Proxy(target, {
    get(t, prop, receiver) {
      const value: unknown = Reflect.get(t, prop, receiver);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        assertNoTransaction(`tereo ${name}.${String(prop)}()`);
        return (value as (...a: unknown[]) => unknown).apply(t, args);
      };
    },
  });

// The outbox is left out: it writes in the caller's transaction, not to tereo.
const NETWORK_CLIENTS = [
  "auth",
  "files",
  "webhooks",
  "audit",
  "notifications",
] as const;

const guardClient = (created: CoreClient): CoreClient => {
  const parts = new Map<PropertyKey, object>(
    NETWORK_CLIENTS.map((name) => [name, guardTereoCalls(name, created[name])])
  );
  return new Proxy(created, {
    get: (t, prop, receiver) =>
      parts.get(prop) ?? Reflect.get(t, prop, receiver),
  });
};

/** The one tereo client; `initializeTereo()` must have run. */
export const getTereo = (): CoreClient => {
  if (!client) {
    throw new Error("tereo client is not initialized; call initializeTereo()");
  }
  return client;
};

/**
 * Creates the client; the request handler and outbox reaper start separately,
 * with `getTereo().start()`.
 */
export const initializeTereo = async (): Promise<void> => {
  if (client) {
    logger.warn("tereo client already initialized");
    return;
  }
  const testHooks = env.TEST_HOOKS;
  const created = createCoreClient({
    service: SERVICE_SLUG,
    url: env.TEREO_URL,
    clientId: env.TEREO_CLIENT_ID,
    clientSecret: env.TEREO_CLIENT_SECRET,
    requestHandlerKey: env.REQUEST_HANDLER_KEY,
    redis,
    eventTypes: Object.values(AUDIT_EVENTS),
    outbox: {
      db: outboxDb,
      table: "core.core_outbox",
      // With the test hooks on, rows stay in the outbox for tests to inspect
      // instead of being sent to tereo.
      dispatch: !testHooks,
    },
  });
  client = testHooks ? guardClient(created) : created;
  logger.info({ service: SERVICE_SLUG, testHooks }, "tereo client created");
};

export const stopTereo = async (): Promise<void> => {
  if (!client) return;
  const closing = client;
  client = null;
  await closing.stop();
};
