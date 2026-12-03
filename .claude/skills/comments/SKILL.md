---
name: comments
description: How to write code comments in this repo. Use whenever writing or editing comments in any code — apply automatically, not just when invoked. Comments are local clarifications of non-obvious code, never process narratives, doc-block summaries, or records of changes made.
---

# Comments

A comment earns its place only by saying something the code at that spot cannot
say for itself. If a reader who knows the language could learn the same fact by
reading the adjacent lines, the comment is noise — delete it.

Apply this whenever you write or edit code, in any language and any file type
(TypeScript, CSS, YAML, SQL, shell). When you edit a file, also clean up existing
over-commenting throughout that file (see [Cleanup](#cleanup-when-editing)).

## The one rule

**A comment must be additive at the point where it sits.** It explains _why this
specific line is the way it is_ — a non-obvious constraint, a counter-intuitive
choice, a gotcha, a reason the easy thing wasn't done. It does not narrate, it
does not summarize, it does not document the system.

## Never write these

1. **Process / flow narratives.** Comments that describe the overall sequence of
   what happens ("first we migrate, then we seed, then services boot..."). That
   belongs in `docs/`, not inline. The code already shows the flow.
2. **Doc-block summaries on functions.** Do not add a `/** ... */` block that
   restates what a function does or walks through its steps. Only write a doc
   block when the _contract_ is genuinely non-obvious (a surprising precondition,
   an invariant the caller must uphold, units/ownership that aren't in the types).
   A short, readable function needs no block at all. Exception: a **published
   library's** public props and options, where JSDoc is what consumers see in
   their editor — document each prop whose name doesn't explain it
   (`/** Fill parent height */`), and nothing more.
3. **Cross-system comparisons.** "the dev analogue of the production job", "mirrors
   what X does" — architectural context lives in docs, not in the file.
4. **Asserted design facts.** "There are NO special-cased services",
   "This is the single source of truth" — these decay and aren't checkable.
5. **Records of changes made.** "Changed from X to Y", "Refactored to...",
   "Previously this used...", "We used to...". Git history is the changelog.
   **One exception:** a comment explaining a shim/quirk kept _for backwards
   compatibility_ — that's additive, because it explains why dead-looking code
   must stay.
6. **Restating the obvious.** `// loop over services`, `// import helper`,
   `// set the port`.
7. **Pointers to tickets or plans in place of a reason.** `// see #123` or
   `// per plan 3` tells the reader nothing at the line. Say the reason; add the
   link only if the reason needs more than a line.

## Do write these

- A non-obvious _why_: `// --no-deps so compose doesn't start peer services mid-bootstrap`
- A constraint that isn't visible locally: `// A block body: a function returned from beforeEach runs as cleanup.`
- A gotcha or footgun: `// isAxiosError, not instanceof: @dianemo/core may bring its own copy of axios`
- An ordering requirement: `// Before anything signs, verifies or decrypts: the first start generates the keys.`
- A backwards-compat reason to keep something: `// kept for v1 clients that still send the legacy field`

Keep them short — usually one line. If you need a paragraph to explain a line,
the explanation probably belongs in `docs/` with a one-line pointer.

## Worked examples

### A narrative on an entry point

❌ **Before** — a process narrative, a cross-system comparison, and asserted
design facts. None of it is local to the code below it; all of it belongs in docs.

```ts
/**
 * Process entry point — the counterpart of the image's CMD and the compose
 * service. Depending on ROLE it starts the API, the worker, or both,
 * EXACTLY as in production: keys are loaded FIRST, then the declaration is
 * registered, then the HTTP server listens...
 *
 * There are NO role-specific code paths outside this file. The worker and the
 * API share the same db object and the same env schema...
 * [20+ more lines]
 */
async function main(): Promise<void> {
```

✅ **After** — the narrative moves to `docs/`, leaving only locally-additive
notes on the two genuinely non-obvious lines.

```ts
// Before anything signs, verifies or decrypts: the first start generates the keys.
await loadKeys();
```

```ts
// The worker has no API to hang /health on, so it answers on a port of its own.
if (env.ROLE === "worker") startWorkerHealth(env.WORKER_HEALTH_PORT);
```

The function name and its short body already tell the reader what it does. What
they _couldn't_ know is why `loadKeys()` must come first and why the worker
needs its own port — so those are the only comments that survive.

### A history lesson above a line

❌ **Before** — how the code came to be, none of it local to the line below:

```js
// We used to look for a "." in the path to find CSS files, but that broke when
// the repo was checked out under a dotted directory, so now this copies every
// CSS file from src/ to dist/ and keeps the folder structure.
cpSync(`${root}/src`, `${root}/dist`, {
```

✅ **After** — only the part a reader couldn't infer survives, next to the line it explains:

```js
cpSync(`${root}/src`, `${root}/dist`, {
  recursive: true,
  // Checked with stat, not by looking for a "." — any dotted ancestor would match.
  filter: (src) => src.endsWith(".css") || statSync(src).isDirectory(),
});
```

## Cleanup when editing

When you touch a file, treat its existing comments by the same rule and strip the
ones that violate it, even in sections you didn't otherwise change. Don't preserve
a process narrative or a "// changed to..." note just because it was already there.
(This is intentionally aggressive — the goal is files trend toward clean over time.)
If removing comments would make a genuinely subtle section unclear, replace the
block with one local line rather than deleting outright.

Directives are not comments in this sense — leave `// eslint-disable-next-line …`,
`// @ts-expect-error …`, `"use client";` and test tags alone, but give a disable
or `@ts-expect-error` its reason on the same line.
