---
zeteo: minor
---

A rate limit on `/v1`, as in standard 5.13 (shared limits in Redis) and as Tereo's `rateLimitGeneral`: one second window, `RATE_LIMIT_PER_SECOND` (default 100) per user after sign-in and `RATE_LIMIT_PRE_AUTH_PER_SECOND` (default 300, not below the first) per client address before it. One request over is `429 too_many_requests` with `Retry-After`, and every answer carries `X-RateLimit-Limit`, `X-RateLimit-Remaining` and `X-RateLimit-Reset`. A Redis that is down lets requests through. Behind a proxy, set `TRUST_PROXY` so the address is the client's. `/health`, `/mcp` and the admin UI's files are not counted. No migration.
