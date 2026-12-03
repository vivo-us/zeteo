import { guardOf, type GuardAlternatives } from "../../../middleware/guards.js";
import type { RequestHandler } from "express";

interface Matched {
  path: string;
}
type Matcher = (path: string) => false | Matched;
interface Layer {
  /** A `use` without a path: it matches every url and consumes none of it. */
  slash?: boolean;
  matchers: Matcher[];
  handle: RequestHandler & { stack?: Layer[] };
  route?: {
    methods: Record<string, boolean>;
    stack: { handle: RequestHandler }[];
  };
}
interface RouterLike {
  stack: Layer[];
}

const firstMatch = (layer: Layer, url: string): Matched | false => {
  if (layer.slash) return { path: "" };
  for (const matcher of layer.matchers) {
    const found = matcher(url);
    if (found) return found;
  }
  return false;
};

/**
 * The guards a request to `method` and `url` passes before its handler: the
 * guards `use`d by the routers on the way, then those of the route itself.
 * Null when no route answers. Reads Express 5's router internals.
 */
const guardsAlong = (
  router: RouterLike,
  method: string,
  url: string,
  inherited: GuardAlternatives[]
): GuardAlternatives[] | null => {
  const chain = [...inherited];
  for (const layer of router.stack) {
    const matched = firstMatch(layer, url);
    if (!matched) continue;
    if (layer.route) {
      if (!layer.route.methods[method]) continue;
      for (const { handle } of layer.route.stack) {
        const guard = guardOf(handle);
        if (guard) chain.push(guard);
      }
      return chain;
    }
    const guard = guardOf(layer.handle);
    if (guard) {
      chain.push(guard);
      continue;
    }
    if (layer.handle.stack) {
      const rest = url.slice(matched.path.length) || "/";
      const found = guardsAlong(
        layer.handle as RouterLike,
        method,
        rest,
        chain
      );
      if (found) return found;
    }
  }
  return null;
};

/** `a` and `b` as one requirement: every alternative of `a` with every one of `b`. */
const both = (
  a: GuardAlternatives,
  b: GuardAlternatives
): GuardAlternatives => {
  const out: GuardAlternatives = [];
  for (const x of a) {
    for (const y of b) out.push([...new Set([...x, ...y])].sort());
  }
  return out;
};

/** Drops an alternative that another one already satisfies with fewer permissions. */
const minimal = (alternatives: GuardAlternatives): GuardAlternatives => {
  const unique = new Map(alternatives.map((alt) => [alt.join("\n"), alt]));
  return [...unique.values()].filter(
    (alt) =>
      !alternatives.some(
        (other) =>
          other !== alt &&
          other.length < alt.length &&
          other.every((p) => alt.includes(p))
      )
  );
};

/**
 * What the guards on `method` `url` of `router` require together, as
 * alternatives; undefined when no route answers, `[]` when it has no guard.
 */
export const requiredBy = (
  router: object,
  method: string,
  url: string
): GuardAlternatives | undefined => {
  const guards = guardsAlong(
    router as RouterLike,
    method.toLowerCase(),
    url,
    []
  );
  if (guards === null) return undefined;
  if (guards.length === 0) return [];
  return minimal(guards.reduce((all, g) => both(all, g)));
};

/**
 * Every handler a request to `method` and `url` passes, in order: those
 * `use`d by the routers on the way, then the route's own, its last included.
 * Empty when no route answers.
 */
export const handlersOf = (
  router: object,
  method: string,
  url: string
): RequestHandler[] => {
  const walk = (
    r: RouterLike,
    rest: string,
    inherited: RequestHandler[]
  ): RequestHandler[] | null => {
    const chain = [...inherited];
    for (const layer of r.stack) {
      const matched = firstMatch(layer, rest);
      if (!matched) continue;
      if (layer.route) {
        if (!layer.route.methods[method]) continue;
        return [...chain, ...layer.route.stack.map(({ handle }) => handle)];
      }
      if (layer.handle.stack) {
        const found = walk(
          layer.handle as RouterLike,
          rest.slice(matched.path.length) || "/",
          chain
        );
        if (found) return found;
        continue;
      }
      chain.push(layer.handle);
    }
    return null;
  };
  return walk(router as RouterLike, url, []) ?? [];
};
