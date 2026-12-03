---
name: ui
description: Patterns for zeteo's admin UI (packages/zeteo-ui) — Vite + React on @kosmeo-ui/react, sign-in through @tereo-io/react, react-router, @tanstack/react-query with the authenticated axios client, Font Awesome, the reserved-paths check, the MCP preview card, Vitest component tests and the Playwright browser test in packages/zeteo-e2e/browser. Use when creating or editing pages, features, components, hooks, routes, styles or API calls in the UI.
paths:
  - packages/zeteo-ui/src/**
---

# UI Patterns (zeteo-ui)

`packages/zeteo-ui` is a **Vite + React** app on [`@kosmeo-ui/react`](https://github.com/vivo-us/kosmeo-ui)
(from npm). It signs in through Tereo with `@tereo-io/react`, routes with `react-router-dom`,
fetches with `@tanstack/react-query` over axios and uses Font Awesome icons. It is in the release
group `core` (its version is zeteo's). Dev server on port 4200 (`npm run dev`, `strictPort`),
forwarding `/v1` and `/ui-config.json` to zeteo (`VITE_ZETEO_URL`, default `http://localhost:4201`).
In production zeteo serves the build at `/` from its own image (when `UI_CLIENT_ID` is set), so the
UI calls the API on the page's own origin. Server side, screens and local setup:
`packages/zeteo/docs/admin-ui.md`. Paths below are relative to `packages/zeteo-ui/`.

## Layout: `src/`

```
main.tsx                  # Mounts <App />; imports "@kosmeo-ui/react/styles.css" and app/shared.css
app/
  index.tsx, router.tsx   # The route table; pages lazy-loaded from feature barrels
  sections.tsx            # SECTIONS: path, label, permission, group: "admin" (top bar and Admin menu)
  provider.tsx            # QueryClientProvider, ThemeProvider, ZeteoAuthProvider
  ZeteoAuthProvider.tsx, AuthGate.tsx
  layouts/                # RootLayout, TopBar, AdminMenu, UserMenu, ThemeToggleButton
  my/                     # My Zeteo, composed from several features
features/<feature>/       # auth, calendar, connections, dashboards, grants, identity, limits,
                          # runs, saved-queries, sources (with tables/, relations/, measures/, upload/)
  api/                    # Request functions and react-query hooks (useSource, useUpdateSource…)
  components/             # Pages and components, with styles.css and tests beside them
  index.ts                # The feature's public API
  routes.tsx              # Where a feature owns sub-routes (sources)
components/               # Shared: PageHeader, ConfirmButton, ErrorNotice, RequirePermission, …
lib/                      # api/ (client, errors, useCursorList), auth/, theme/, config.ts, useUrlFilters.ts, useUuidParam.ts
utils/                    # Pure helpers (formatDate, formatBytes, slugify…)
test/                     # setup.ts, render.tsx, mocks and helpers; never imported by app code
mcp-card/                 # The MCP preview card, a second entry (below)
```

Not every feature has every subfolder. Imports use the `@/` alias for `src/` with no extensions
(`@/lib/api`, `@/features/sources`); relative imports stay inside a folder. Page routes must have
no dot in a path segment (zeteo takes `/sources/a.b` for a file).

## Boundaries

Enforced by `import-x/no-restricted-paths` in `eslint.config.js` (Bulletproof React): imports flow
shared (`components/`, `hooks/`, `lib/`, `types/`, `utils/`) to `features/` to `app/`. A feature
never imports another feature or `app/`; shared code never imports a feature or `app/`; `app/`
imports a feature only through its barrel (`@/features/<feature>`). What two features need lives in
the shared folders; a screen that combines features is composed in `app/` (My Zeteo in `app/my/`, a
source's Sharing tab in `app/SourceSharingPage.tsx`). A source's tables, relations, measures and
metrics are folders of the `sources` feature, not features of their own.

## Components: `@kosmeo-ui/react` first

Check the library before building anything: `Centered`, `Spinner`, `IconButton` and the rest of its
catalogue are used throughout. Use the library component, ask upstream for a prop for a small
variation, put a genuinely new primitive upstream. An app-specific composition goes in
`features/<feature>/components/` (or `src/components/` if several features use it). Never copy
library source here. React and `@tanstack/react-query` are deduped in the Vite and Vitest configs
so the library shares the app's copies: keep `resolve.dedupe`.

## Styling

- Plain CSS next to the component (`features/sources/components/styles.css`), app classes prefixed
  `z-` (`z-sources-toolbar`) so they never collide with the library's. Shared rules in
  `app/shared.css`.
- Colours come from the library's `--k-*` variables; themes swap through the library's
  `ThemeProvider` (`lib/theme/`, with a toggle in the top bar). Never redefine the library's variables.
- Today some CSS still writes a fallback (`var(--k-danger-color, #c0392b)`), and the chart palette
  in `features/dashboards/charts/theme.ts` holds literal colours for ECharts. Inline `style={{}}`
  remains in `features/sources/components/Facts.tsx` and `components/RouteError.tsx`. Do not add
  new ones: use a class and a token.
- The page's CSP is `style-src 'self' 'unsafe-inline'` (admin-ui.md). There is one stylesheet
  (`cssCodeSplit: false`) so a library component shared by lazy pages is never unstyled.

## Sign-in and API calls

- Sign-in, tokens and refresh are `@tereo-io/react`'s (`ZeteoAuthProvider.tsx`, config from
  `/ui-config.json` via `lib/config.ts`). `useZeteoApi()` in `lib/api/client.ts` is the
  authenticated axios instance (`useApi("zeteo")`); every call goes through it. Never handle tokens
  by hand or use a bare `fetch`/`axios.create()`.
- Gate sections and actions on the **same permission the API requires** (`SECTIONS` in
  `app/sections.tsx`, `components/RequirePermission.tsx`, `lib/auth/me.ts` from `GET /v1/me`),
  and still handle a 403.
- Each feature's `api/` holds its hooks. Query keys start with the resource path so a mutation
  invalidates by prefix (`["sources"]`, `["sources", id, "tables"]`; see the comment in
  `lib/api/useCursorList.ts`). A mutation catches with `toApiError(err)` and invalidates what it
  changed.
- Lists page by cursor (`{ data, hasMore, limit, nextCursor, prevCursor }`) through `useCursorList`; filters that belong in
  the address use `useUrlFilters`. Read an id from the route with `useUuidParam`.
- Errors are `{ error, error_description, request_id, … }`: `lib/api/errors.ts` turns them into an
  `ApiError`, and `components/ErrorNotice.tsx` shows one (`issueFor` for field errors). There is no
  toast library; errors and results show in the page or dialog.
- An ungranted thing and a missing one look the same to the API; do not build a screen that
  guesses the cause.

## Routing and serving

- `react-router` (v7), imported from `react-router` everywhere, tests included. Do not add
  `react-router-dom`.
- Routes are declared in `app/router.tsx` from `SECTIONS`; pages are lazy-loaded. Links use `Link`
  or `NavLink` (a plain `href` is a full page load). Sign-in returns to `/callback`.
- Zeteo reserves `/v1`, `/health`, `/mcp`, `/.well-known`, `/assets` and `/ui-config.json`
  (case-insensitive). `scripts/check-routes.mjs` (part of `npm run check`) fails on a route path
  literal in `src/app` or `src/features`, or a `public/` file, under one of them; keep its list in
  step with `packages/zeteo/docs/admin-ui.md`.
- There is no realtime channel: data refreshes through react-query (invalidation, and intervals
  such as the dashboard `RefreshPicker`). `socket.io-client` is a dependency, but the app code does
  not open a socket; do not add one.

## Icons

Font Awesome, one icon per import (`import { faSun } from "@fortawesome/free-solid-svg-icons"`),
rendered with `@fortawesome/react-fontawesome`, so the bundle tree-shakes.

## The MCP preview card (`src/mcp-card/`)

A second Vite build (`vite.mcp-card.config.ts`, from `mcp-card.html`, one file through
`vite-plugin-singlefile`) to `dist-mcp/card.html`, run by `npm run build` after the app. Zeteo reads
it from `MCP_CARD_PATH` (`src/mcp/card.ts`) and refuses one larger than its `maxResultBytes`, so keep
it small. It talks to the host through `@modelcontextprotocol/ext-apps` (`host.ts`) and shows
`PanelCard` and `DashboardCard`; it has no sign-in or router.

## Tests

- **Component and unit**: Vitest + Testing Library in jsdom (`vitest.config.mts`, setup in
  `src/test/setup.ts`), beside the code (`SourcesPage.test.tsx`). Helpers in `src/test/`:
  `render.tsx` (`renderWithProviders`: QueryClient and MemoryRouter), `authMock.ts`,
  `searchSelect.ts`, `uiConfig.ts`, `cardHost.ts`. Query by role and accessible name, act with
  `userEvent`. `npm test` here; one file with `npx vitest run <path>`.
- **Browser**: Playwright in `packages/zeteo-e2e/browser/` (`admin.spec.ts`, `dashboards.spec.ts`,
  `uploads.spec.ts`), in the `zeteo-e2e` workspace, not a package of the UI. It drives the real
  UI against a real Tereo and zeteo; `npm run test:e2e -- --browser` runs only it, and CI runs it in
  its `e2e` job.

## Checks

From the repo root: `npm run format && npm run sort-imports && npm run lint && npm run check`.
In this package, `check` is `tsc --noEmit` plus `check-routes.mjs`, and `lint` is `eslint src/`. A
UI change needs a version plan (`npm run version-plan`; the `core` group).

## DO

- Look in `@kosmeo-ui/react` and `src/components/` before writing a component
- Keep a feature's API hooks and components in the feature; export what others use from `index.ts`
- Use `@/` imports without extensions, `z-` classes and `--k-*` tokens
- Call the API only through `useZeteoApi()`; gate on the API's permission

## DON'T

- Don't import another feature's internals, or `app/` from a feature or shared code
- Don't add `style={{}}` or a literal colour
- Don't add a route or `public/` file under a reserved path, or a dot in a route segment
- Don't build a component the library has, or vendor its source
- Don't handle tokens or sign-in redirects yourself
- Don't describe planned work (lint boundaries, `react-router`, toasts, realtime) as existing

Related skills: `comments`, `pr-description`.
