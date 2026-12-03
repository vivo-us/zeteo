---
zeteo: minor
---

Requires Tereo 0.9 (image `ghcr.io/vivo-us/tereo:0.9.1`), `@tereo-io/sdk` 0.6, `@tereo-io/mcp` 0.3 and, for the admin UI, `@tereo-io/react` 0.2. **Breaking:** Zeteo no longer works with Tereo 0.8.x or earlier, and Tereo 0.9 must be upgraded together with Zeteo (core's filters, cursors and `If-Match` rules differ), after which Zeteo's own provisioning is applied again. Zeteo treats `tereo.admin`, the superuser permission of Tereo 0.9, as covering every permission, and `GET /v1/me` lists it; a plain `admin` no longer does. A compose stack that runs Tereo runs its migrations from the new `ghcr.io/vivo-us/tereo-migrate` image (`TEREO_MIGRATE_IMAGE` in `local-instance` and `packages/zeteo-e2e`).
