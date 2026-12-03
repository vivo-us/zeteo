import type { RequestHandler } from "express";

/**
 * What a guard lets through, as alternatives: a caller passes with every
 * permission of any one inner list (`[["a"], ["b", "c"]]` is `a`, or `b` with
 * `c`). Each permission is on its ladder, as in `requirePermission`.
 */
export type GuardAlternatives = string[][];

const guards = new WeakMap<RequestHandler, GuardAlternatives>();

/**
 * Records on `handler` the permissions it requires and returns it. The
 * conventions test reads them to check that every route is guarded and that
 * the OpenAPI scopes say what the guards do.
 */
export const asGuard = <H extends RequestHandler>(
  handler: H,
  alternatives: GuardAlternatives
): H => {
  guards.set(handler, alternatives);
  return handler;
};

/** The permissions `handler` requires, or undefined when it is no guard. */
export const guardOf = (
  handler: RequestHandler
): GuardAlternatives | undefined => guards.get(handler);
