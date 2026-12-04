# syntax=docker/dockerfile:1
#
# Zeteo. Builds from source; run from the repo root:
#
#   docker build -f docker/Dockerfile -t zeteo .
#
# Two images. The app image runs every role (ROLE=all by default, api, or
# worker). The migrate image (the `migrate` stage) runs `./migrate.sh`:
# compose's `migrate` service, or the Helm chart's hook Job.

# ---------------------------------------------------------------------------
# Build: the service, compiled with dev dependencies.
# ---------------------------------------------------------------------------
# On the build host, not the target: its output (JS, and a Prisma client with
# a wasm query compiler, no native engine) is the same on every platform, and
# `prisma generate` under QEMU's arm64 emulation fails on a valid schema.
FROM --platform=$BUILDPLATFORM node:26-alpine AS build

WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/zeteo/package.json ./packages/zeteo/
COPY packages/zeteo-sdk/package.json ./packages/zeteo-sdk/
COPY packages/zeteo-ui/package.json ./packages/zeteo-ui/
COPY packages/zeteo/prisma.config.ts ./packages/zeteo/
COPY packages/zeteo/prisma ./packages/zeteo/prisma/

RUN --mount=type=cache,target=/root/.npm,sharing=shared \
    npm ci --workspace=packages/zeteo

RUN cd packages/zeteo && npx prisma generate

COPY packages/zeteo/tsconfig.json ./packages/zeteo/
COPY packages/zeteo/src ./packages/zeteo/src

RUN npx tsc -p packages/zeteo

# ---------------------------------------------------------------------------
# UI: the admin UI's static build. Only its dist/ reaches the runtime image.
# ---------------------------------------------------------------------------
# On the build host too: only its static files leave this stage.
FROM --platform=$BUILDPLATFORM node:26-alpine AS ui

WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/zeteo/package.json ./packages/zeteo/
COPY packages/zeteo-sdk/package.json ./packages/zeteo-sdk/
COPY packages/zeteo-ui/package.json ./packages/zeteo-ui/

RUN --mount=type=cache,target=/root/.npm,sharing=shared \
    npm ci --workspace=packages/zeteo-ui

COPY packages/zeteo-ui/index.html packages/zeteo-ui/tsconfig.json packages/zeteo-ui/vite.config.ts ./packages/zeteo-ui/
# The MCP preview card, built by the same `build` to dist-mcp/card.html.
COPY packages/zeteo-ui/mcp-card.html packages/zeteo-ui/vite.mcp-card.config.ts ./packages/zeteo-ui/
COPY packages/zeteo-ui/public ./packages/zeteo-ui/public/
COPY packages/zeteo-ui/src ./packages/zeteo-ui/src/

RUN npm run build --workspace=packages/zeteo-ui

# ---------------------------------------------------------------------------
# Migrate: ghcr.io/vivo-us/zeteo-migrate. The Prisma CLI and the migrations,
# nothing else. Run once per deploy (compose's `migrate` service, the chart's
# hook Job), never by the app image.
# ---------------------------------------------------------------------------
FROM node:26-alpine AS migrate

WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/zeteo/package.json ./packages/zeteo/
COPY packages/zeteo-sdk/package.json ./packages/zeteo-sdk/
COPY packages/zeteo-ui/package.json ./packages/zeteo-ui/

RUN --mount=type=cache,target=/root/.npm,sharing=shared \
    npm ci --workspace=packages/zeteo && \
    cd packages/zeteo && npx --no-install prisma --version

COPY packages/zeteo/prisma.config.ts ./packages/zeteo/
COPY packages/zeteo/prisma ./packages/zeteo/prisma/
COPY docker/migrate.sh ./packages/zeteo/

RUN chmod +x packages/zeteo/migrate.sh && \
    addgroup -g 1001 -S nodejs && \
    adduser -S nodejs -u 1001

USER nodejs

WORKDIR /app/packages/zeteo

ENV NODE_ENV=production

CMD ["./migrate.sh"]

# ---------------------------------------------------------------------------
# Runtime: production dependencies and compiled output only.
# ---------------------------------------------------------------------------
FROM node:26-alpine AS runtime

WORKDIR /app

# dumb-init for signal handling, wget for the health check.
RUN apk add --no-cache dumb-init wget

COPY package.json package-lock.json ./
COPY packages/zeteo/package.json ./packages/zeteo/
COPY packages/zeteo-sdk/package.json ./packages/zeteo-sdk/
COPY packages/zeteo-ui/package.json ./packages/zeteo-ui/
# No Prisma CLI here (it is a dev dependency): migrations run from the migrate
# image, and the client was generated in the build stage.
# --omit=dev keeps what the lockfile marks devOptional: dev dependencies that
# a production one also names as an optional peer, as @prisma/client does the
# Prisma CLI. They are removed here, with the bin links left dangling.
RUN --mount=type=cache,target=/root/.npm,sharing=shared \
    npm ci --workspace=packages/zeteo --omit=dev && \
    node -e ' \
      const fs = require("node:fs"); \
      const lock = JSON.parse(fs.readFileSync("package-lock.json", "utf8")); \
      for (const [path, meta] of Object.entries(lock.packages)) \
        if (meta.devOptional) fs.rmSync(path, { recursive: true, force: true }); \
      for (const dir of ["node_modules/.bin", "packages/zeteo/node_modules/.bin"]) \
        for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : []) \
          if (!fs.existsSync(dir + "/" + name)) fs.unlinkSync(dir + "/" + name); \
    ' && \
    ! test -e node_modules/prisma

COPY --from=build /app/packages/zeteo/prisma/generated ./packages/zeteo/prisma/generated
COPY --from=build /app/packages/zeteo/dist ./packages/zeteo/dist

# Served at / when UI_CLIENT_ID is set (UI_DIST_PATH's default). Root-owned
# and world-readable: the service only reads it.
COPY --from=ui --chmod=a+rX /app/packages/zeteo-ui/dist ./packages/zeteo-ui/dist
# The MCP preview card (MCP_CARD_PATH's default), read once at start.
COPY --from=ui --chmod=a+rX /app/packages/zeteo-ui/dist-mcp ./packages/zeteo-ui/dist-mcp

RUN addgroup -g 1001 -S nodejs && \
    adduser -S nodejs -u 1001 && \
    chown -R nodejs:nodejs /app/packages/zeteo

USER nodejs

WORKDIR /app/packages/zeteo

# Production unless overridden: JSON logs, and the PUBLIC_URL / TRUST_PROXY
# checks. docker-compose.yml sets development for its localhost stack.
ENV NODE_ENV=production
# Boot OpenTelemetry before any app code. A no-op without an OTLP endpoint.
ENV NODE_OPTIONS="--import ./dist/telemetry/register.js"

# ROLE=worker has no API; it answers on WORKER_HEALTH_PORT.
HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
  CMD if [ "$ROLE" = "worker" ]; then port="${WORKER_HEALTH_PORT:-4202}"; \
      else port="${PORT:-4201}"; fi; \
      wget --quiet --tries=1 --spider "http://localhost:$port/health/ready" || exit 1

EXPOSE 4201 4202

ENTRYPOINT ["dumb-init", "--"]

CMD ["node", "dist/index.js"]
