# zeteo-ui

The admin UI for zeteo: sources with their tables and relations, grants, concurrency limits and
the run record. A Vite + React app built on `@kosmeo-ui/react`; its production build ships in
zeteo's image (the Dockerfile's `ui` stage) and zeteo serves it at `/` when `UI_CLIENT_ID` is set.
The screens, the login client and local development (zeteo on 4201 with `UI_CLIENT_ID`, the redirect
and CORS entries for port 4200, why sign-in needs https or localhost) are in
[admin-ui.md](../zeteo/docs/admin-ui.md).

```sh
cp .env.example .env.development.local
npm run dev        # http://localhost:4200, forwarding /v1 to zeteo on :4201
npm run build      # dist/
npm run check      # tsc and the reserved-path check
npx vitest run
```

Fonts and icons are bundled: zeteo's content security policy allows no inline script and no remote
origin besides Tereo.

Layout (Bulletproof React, enforced by `eslint.config.js`): imports flow shared (`components/`,
`hooks/`, `lib/`, `types/`, `utils/`) to `features/` to `app/`. A feature never imports another
feature; what two need lives in the shared folders (the principal and sharing components, the
read hooks for sources, tables, identity keys and saved queries, their types), and a screen that
combines features is composed in `app/` (My Zeteo in `app/my/`, a source's Sharing tab in
`app/routes/SourceSharingPage.tsx`). `app/` and the MCP card (`mcp-card/`) import a feature only
through its barrel; the route table is in `app/routes/`. A feature holds `api/` (request functions,
react-query hooks, types), `components/`, and where it needs them `hooks/` (its other hooks),
`utils/` (pure helpers) and `testing/` (its test fixtures); shared test helpers are in
`src/testing/`. A source's tables, relations, measures and metrics are folders of the `sources`
feature. Imports use the `@/` alias, `./` only within a folder. Styling is CSS files with
`@kosmeo-ui/react`'s variables, never inline `style` or hard-coded colours.

Tests: component tests here (Vitest + jsdom), and a browser test of the built image against a real
Tereo, `packages/zeteo-e2e/browser/admin.spec.ts` (`npm run test:e2e -- --browser` from the root; see
[packages/zeteo-e2e/README.md](../zeteo-e2e/README.md)). Feature tests mock `@tereo-io/react` with
`src/testing/authMock.ts` (signed in, with zeteo's client answering what the test gives it).

Sign-in is [`@tereo-io/react`](https://www.npmjs.com/package/@tereo-io/react): access and ID tokens
in `localStorage`, the refresh token in Tereo's httpOnly cookie, one session shared by tabs, and
permissions reloaded live when Tereo pushes a change.
