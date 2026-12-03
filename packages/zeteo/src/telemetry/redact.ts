import type { Attributes, Span } from "@opentelemetry/api";

/**
 * Keeps credentials out of exported spans. URLs carry them in the query
 * (OAuth codes and states, signatures); Redis commands carry them as keys and
 * arguments.
 */

/** The URL or path without its query and fragment. */
export const redactUrl = (url: string): string => url.split(/[?#]/, 1)[0];

const URL_ATTRIBUTES = ["http.url", "http.target", "url.full", "url.path"];

/**
 * instrumentation-http `requestHook`, which runs once the span holds its
 * attributes: rewrites the URL ones. The SDK's spans expose `attributes`.
 */
export const redactHttpSpan = (span: Span): void => {
  const attributes = (span as Span & { attributes?: Attributes }).attributes;
  if (!attributes) return;
  for (const name of URL_ATTRIBUTES) {
    const value = attributes[name];
    if (typeof value === "string") span.setAttribute(name, redactUrl(value));
  }
  if (attributes["url.query"] !== undefined) {
    span.setAttribute("url.query", "[redacted]");
  }
};

/**
 * instrumentation-undici `requestHook`, for Zeteo's outbound `fetch` (Tereo,
 * Google). Those URLs are someone else's and may carry a secret in the path, so the span
 * keeps the origin alone. The hook runs once the URL attributes are set.
 */
export const redactClientSpan = (span: Span): void => {
  const attributes = (span as Span & { attributes?: Attributes }).attributes;
  if (!attributes) return;
  const full = attributes["url.full"];
  if (typeof full === "string") {
    let origin = "[redacted]";
    try {
      // `origin` also drops any user:password@.
      origin = new URL(full).origin;
    } catch {
      // Not parseable: keep nothing of it.
    }
    span.setAttribute("url.full", origin);
  }
  if (attributes["url.path"] !== undefined) {
    span.setAttribute("url.path", "[redacted]");
  }
  if (attributes["url.query"]) {
    span.setAttribute("url.query", "[redacted]");
  }
};

/** instrumentation-ioredis `dbStatementSerializer`: the command name only. */
export const redisStatement = (cmdName: string): string => cmdName;
