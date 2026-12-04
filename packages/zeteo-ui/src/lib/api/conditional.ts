import {
  isAxiosError,
  type AxiosInstance,
  type InternalAxiosRequestConfig,
} from "axios";

/**
 * Optimistic concurrency for every screen at once (docs/concurrency.md in
 * zeteo). The client remembers the `ETag` of each resource it reads, by path,
 * and sends it as `If-Match` with the update of that resource, so a save
 * never silently overwrites what someone else changed since the page read
 * it. A `412` means that happened: the stored version is dropped, `onStale`
 * reloads what is on screen, and the user applies the change again. Creates
 * carry a fresh `Idempotency-Key`, so a double click or a retried request
 * makes one thing.
 *
 * The version sent is the last one this tab read, which a background refetch
 * may have refreshed under an open form; that narrows the protection to
 * changes since the last read rather than since the form opened.
 */

const installed = new WeakSet<AxiosInstance>();
const UPDATES = new Set(["patch", "put", "delete"]);

/**
 * `POST`s that only read, or stage a file: no key. Zeteo takes one on every
 * `POST`, but a fresh key per click would only keep a response nobody replays.
 */
const NO_KEY =
  /^\/v1\/(query|export|principals\/lookup|uploads)$|\/(run|export|preview|test)$/;

const pathOf = (config: { url?: string }): string => {
  const path = new URL(config.url ?? "", "http://zeteo.invalid").pathname;
  return path.length > 1 ? path.replace(/\/+$/, "") : path;
};

/**
 * The path whose version an update is checked against: the resource's own,
 * or for a dashboard's panel and a table's column or merged definition, its
 * parent's.
 */
export const versionKey = (path: string): string =>
  path
    .replace(/^(\/v1\/dashboards\/[^/]+)\/panels\/[^/]+$/, "$1")
    .replace(
      /^(\/v1\/sources\/[^/]+\/tables\/[^/]+)\/(columns\/[^/]+|merged)$/,
      "$1"
    );

const etagOf = (headers: unknown): string | undefined => {
  const h = headers as { etag?: unknown } | undefined;
  return typeof h?.etag === "string" ? h.etag : undefined;
};

let staleHandler: () => void = () => undefined;

/** What to do when an update is stale: the app sets it to reload what is on screen. */
export const setStaleHandler = (handler: () => void): void => {
  staleHandler = handler;
};

/**
 * Installs the interceptors once per client; safe to call on every render.
 * `onStale` defaults to the handler `setStaleHandler` set.
 */
export const installConditionalRequests = (
  api: AxiosInstance,
  onStale: () => void = () => staleHandler()
): void => {
  // A test double for the client has no interceptors.
  if (!api.interceptors || installed.has(api)) return;
  installed.add(api);
  const versions = new Map<string, string>();

  api.interceptors.request.use((config: InternalAxiosRequestConfig) => {
    const method = (config.method ?? "get").toLowerCase();
    const path = pathOf(config);
    if (UPDATES.has(method) && !config.headers.has("If-Match")) {
      const etag = versions.get(versionKey(path));
      if (etag) config.headers.set("If-Match", etag);
    }
    if (
      method === "post" &&
      !NO_KEY.test(path) &&
      !config.headers.has("Idempotency-Key")
    ) {
      config.headers.set("Idempotency-Key", crypto.randomUUID());
    }
    return config;
  });

  api.interceptors.response.use(
    (response) => {
      const method = (response.config.method ?? "get").toLowerCase();
      const path = pathOf(response.config);
      if (method === "delete") {
        versions.delete(versionKey(path));
        versions.delete(path);
        return response;
      }
      const etag = etagOf(response.headers);
      if (etag && (method === "get" || UPDATES.has(method))) {
        versions.set(UPDATES.has(method) ? versionKey(path) : path, etag);
      }
      return response;
    },
    (error: unknown) => {
      if (isAxiosError(error) && error.response?.status === 412) {
        const body = error.response.data as { error?: unknown } | undefined;
        if (
          body?.error === "precondition_failed" &&
          error.config?.headers?.has("If-Match")
        ) {
          versions.delete(versionKey(pathOf(error.config)));
          onStale();
        }
      }
      return Promise.reject(error);
    }
  );
};
