#!/usr/bin/env bash
# A local Zeteo instance with a real Tereo to sign in to. From the repo root:
#
#   local-instance/start.sh          # pull the released images, start, print the sign-in
#   local-instance/start.sh --demo   # the same, plus Microsoft's AdventureWorks as a source
#   local-instance/start.sh --build  # with Zeteo built from this checkout (combines with --demo)
#   local-instance/start.sh stop     # stop the containers, keep the data
#   local-instance/start.sh logs     # follow Zeteo's and Tereo's logs
#   local-instance/start.sh status   # the containers and the URLs
#   local-instance/start.sh reset    # DELETE the instance: containers, volumes, secrets
#
# The first run writes local-instance/.env (secrets, ports, the admin's
# sign-in) and creates Tereo's first admin. Later runs reuse it and pull
# Zeteo's newest release (ghcr.io/vivo-us/zeteo:latest, or ZETEO_IMAGE, and zeteo-migrate), so
# `git pull && local-instance/start.sh` updates the instance in place.
# --demo is remembered in .env: later runs keep the demo database.
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$DIR/.." && pwd)"
ENV_FILE="$DIR/.env"
RUN_DIR="$DIR/.run"
COMPOSE=(docker compose -f "$DIR/docker-compose.yml" --env-file "$ENV_FILE")

log() { printf '\n==> %s\n' "$*" >&2; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

for tool in docker openssl curl; do
  command -v "$tool" >/dev/null || die "$tool is required"
done
command -v node >/dev/null || die "node is required: install nvm and run 'nvm install' in the checkout (see local-instance/README.md)"
if ! docker_error="$(docker info 2>&1 >/dev/null)"; then
  printf '%s\n' "$docker_error" >&2
  die "Docker is not running (start Docker Desktop or OrbStack; on Windows, see Troubleshooting in local-instance/README.md)"
fi

envval() { sed -n "s/^$1=//p" "$ENV_FILE" | tail -1; }
b64url() { openssl rand -base64 "$1" | tr '+/' '-_' | tr -d '=\n'; }
hex() { openssl rand -hex "$1"; }

# Adds KEY=VALUE to .env unless KEY is there: an instance made by an older
# start.sh gets what newer versions need.
ensure_env() {
  grep -q "^$1=" "$ENV_FILE" || printf '%s=%s\n' "$1" "$2" >>"$ENV_FILE"
}

# The demo database belongs to the compose profile "demo", on once --demo was
# used; every command then includes it.
demo_on() { [[ -f "$ENV_FILE" && "$(envval DEMO)" == "1" ]]; }
if demo_on; then export COMPOSE_PROFILES=demo; fi

print_access() {
  local zeteo tereo
  zeteo="http://localhost:$(envval ZETEO_PORT)"
  tereo="http://localhost:$(envval TEREO_PORT)"
  if [[ -z "$("${COMPOSE[@]}" ps --status running --quiet zeteo 2>/dev/null)" ]]; then
    printf '\nZeteo is stopped: local-instance/start.sh starts it.\n' >&2
    return 0
  fi
  cat >&2 <<EOF

Zeteo is running.

  Admin UI   $zeteo
  Sign in    $(envval ADMIN_EMAIL)
  Password   $(envval ADMIN_PASSWORD)
  Tereo      $tereo  (users, groups and roles; same sign-in)
  MCP        $zeteo/mcp  (client id zeteo-mcp)
EOF
  if demo_on; then
    printf '  Demo       the source "Adventure Works" (Microsoft'"'"'s AdventureWorks sample)\n' >&2
  fi
  printf '\nThe sign-in is also in local-instance/.env.\n' >&2
}

require_instance() { [[ -f "$ENV_FILE" ]] || die "no instance here ($ENV_FILE is missing)"; }

case "${1:-}" in
  stop)
    require_instance
    "${COMPOSE[@]}" stop
    exit 0
    ;;
  logs)
    require_instance
    exec "${COMPOSE[@]}" logs --follow --tail 50 zeteo tereo
    ;;
  status)
    require_instance
    "${COMPOSE[@]}" ps
    print_access
    exit 0
    ;;
  reset)
    require_instance
    if [[ "${2:-}" != "--yes" ]]; then
      [[ -t 0 ]] || die "reset asks for confirmation; without a terminal, run: local-instance/start.sh reset --yes"
      printf 'This deletes the instance: its sources, grants, users and uploads. Type "reset" to go on: ' >&2
      answer=""
      read -r answer || true
      [[ "$answer" == "reset" ]] || die "not reset"
    fi
    # The demo database too, whether or not this instance used --demo.
    export COMPOSE_PROFILES=demo
    # Your own containers connected to the instance's network (a database, as
    # the README suggests) would keep it alive: disconnect them first.
    network="zeteo-local_default"
    if docker network inspect "$network" >/dev/null 2>&1; then
      for c in $(docker network inspect "$network" --format '{{range .Containers}}{{.Name}} {{end}}'); do
        if [[ "$c" != zeteo-local-* ]]; then
          log "Disconnecting $c from $network (the container itself is kept)"
          docker network disconnect "$network" "$c"
        fi
      done
    fi
    "${COMPOSE[@]}" down --volumes --remove-orphans
    if docker network inspect "$network" >/dev/null 2>&1; then
      die "the network $network is still there; see the messages above"
    fi
    rm -rf "$RUN_DIR" "$ENV_FILE"
    log "Removed. local-instance/start.sh starts a new one."
    exit 0
    ;;
esac

BUILD=0
DEMO_FLAG=0
for arg in "$@"; do
  case "$arg" in
    start) ;;
    --build) BUILD=1 ;;
    --demo) DEMO_FLAG=1 ;;
    *) die "unknown command: $arg (start, --demo, --build, stop, logs, status or reset)" ;;
  esac
done

# --- First run: secrets and ports -------------------------------------------
if [[ ! -f "$ENV_FILE" ]]; then
  log "First run: writing local-instance/.env"
  cat >"$ENV_FILE" <<EOF
# This instance's settings and secrets, written by start.sh on its first run.
# Keep it: Zeteo's master key encrypts the sources' passwords, and the data
# cannot be read without it. reset deletes it with the instance.

# Host ports, on 127.0.0.1. Change them before the first run, or run
# start.sh again after changing them.
ZETEO_PORT=${ZETEO_PORT:-4201}
TEREO_PORT=${TEREO_PORT:-4001}

# Where sources may connect, comma separated: hostnames, *.suffix, IPs and
# CIDRs. Empty means no source can be added (uploads still work). Run
# start.sh again after changing it. See local-instance/README.md. (The demo
# database is allowed without being listed.)
SOURCE_ALLOWED_HOSTS=

# Tereo's first admin, created on the first run.
ADMIN_EMAIL=${ADMIN_EMAIL:-admin@example.com}
ADMIN_PASSWORD=Local-$(hex 8)-Pw!

# Secrets.
SETUP_TOKEN=$(hex 16)
ZETEO_CLIENT_SECRET=tereo_sk_$(b64url 32)
ZETEO_MASTER_KEY=$(b64url 32)
REQUEST_HANDLER_KEY=$(hex 32)
EOF
  chmod 0600 "$ENV_FILE"
fi
# Added after the first version of start.sh: the setup client that registers
# the demo, and the demo database's read-only login.
ensure_env CURSOR_KEY "$(b64url 32)"
ensure_env SETUP_CLIENT_SECRET "tereo_sk_$(b64url 32)"
ensure_env DEMO_READER_PASSWORD "$(hex 16)"
if [[ $DEMO_FLAG -eq 1 ]] && ! demo_on; then
  printf '\n# Microsoft'"'"'s AdventureWorks as the source "Adventure Works" (--demo).\nDEMO=1\n' >>"$ENV_FILE"
  export COMPOSE_PROFILES=demo
fi

ZETEO_PORT="$(envval ZETEO_PORT)"
TEREO_PORT="$(envval TEREO_PORT)"
[[ "$ZETEO_PORT" != "$TEREO_PORT" ]] || die "ZETEO_PORT and TEREO_PORT must differ"

# The hosts Zeteo may connect to: yours, and the demo database when it's on.
allowed="$(envval SOURCE_ALLOWED_HOSTS)"
if demo_on; then allowed="demo-db${allowed:+,$allowed}"; fi
export SOURCE_ALLOWED_HOSTS="$allowed"

# Tereo matches redirect URIs exactly, port included: the UI's login client
# gets this instance's Zeteo origin.
mkdir -p "$RUN_DIR"
node -e '
  const fs = require("fs");
  const [template, origin] = process.argv.slice(1);
  const doc = JSON.parse(fs.readFileSync(template, "utf8"));
  const ui = doc.clients.find((c) => c.clientId === "zeteo-ui");
  ui.redirectUris = [`${origin}/callback`];
  ui.postLogoutRedirectUris = [`${origin}/`];
  console.log(JSON.stringify(doc, null, 2));
' "$DIR/provisioning/clients.json" "http://localhost:$ZETEO_PORT" >"$RUN_DIR/clients.json"

# --- Images and stack -------------------------------------------------------
if [[ $BUILD -eq 1 ]]; then
  export ZETEO_IMAGE="${ZETEO_IMAGE:-zeteo:local-instance}"
  log "Building $ZETEO_IMAGE from this checkout (a few minutes the first time)"
  docker build -f "$ROOT/docker/Dockerfile" --target runtime -t "$ZETEO_IMAGE" "$ROOT"
  export ZETEO_MIGRATE_IMAGE="${ZETEO_MIGRATE_IMAGE:-zeteo-migrate:local-instance}"
  docker build -f "$ROOT/docker/Dockerfile" --target migrate -t "$ZETEO_MIGRATE_IMAGE" "$ROOT"
  log "Pulling Tereo's image"
  "${COMPOSE[@]}" pull --quiet tereo tereo-migrate
else
  log "Pulling Zeteo's and Tereo's images (${ZETEO_IMAGE:-ghcr.io/vivo-us/zeteo:latest})"
  "${COMPOSE[@]}" pull --quiet zeteo zeteo-migrate tereo tereo-migrate
fi
if demo_on; then
  log "Building the demo database's image (downloads Microsoft's AdventureWorks the first time)"
  "${COMPOSE[@]}" build --quiet demo-db
fi

log "Starting Tereo on $TEREO_PORT and Zeteo on $ZETEO_PORT"
if ! "${COMPOSE[@]}" up --detach --wait --wait-timeout 600 --remove-orphans; then
  "${COMPOSE[@]}" ps -a >&2 || true
  "${COMPOSE[@]}" logs --no-color --tail 60 tereo zeteo >&2 || true
  if demo_on; then "${COMPOSE[@]}" logs --no-color --tail 40 demo-db >&2 || true; fi
  die "the instance did not start; the logs above say why (a port in use: change it in local-instance/.env)"
fi

# --- Tereo's first admin ----------------------------------------------------
TEREO="http://localhost:$TEREO_PORT"
if curl -fsS "$TEREO/v1/setup/status" | grep -q '"setupComplete":false'; then
  log "Creating Tereo's first admin, $(envval ADMIN_EMAIL)"
  body="$(ADMIN_EMAIL="$(envval ADMIN_EMAIL)" ADMIN_PASSWORD="$(envval ADMIN_PASSWORD)" \
    SETUP_TOKEN="$(envval SETUP_TOKEN)" node -e '
    const e = process.env;
    console.log(JSON.stringify({
      token: e.SETUP_TOKEN,
      admin: { email: e.ADMIN_EMAIL, name: "Admin", password: e.ADMIN_PASSWORD },
      organization: { name: "Local", slug: "local", code: "LOCAL" },
    }));
  ')"
  status="$(curl -sS -o "$RUN_DIR/setup-response.json" -w '%{http_code}' \
    -X POST "$TEREO/v1/setup" -H 'Content-Type: application/json' --data-binary @- <<<"$body")"
  if [[ "$status" != "201" ]]; then
    cat "$RUN_DIR/setup-response.json" >&2
    die "Tereo's setup answered $status"
  fi
  rm -f "$RUN_DIR/setup-response.json"
fi

# --- The demo source --------------------------------------------------------
if demo_on; then
  log "Registering the demo source in Zeteo"
  TEREO_URL="$TEREO" ZETEO_URL="http://localhost:$ZETEO_PORT" \
    SETUP_CLIENT_SECRET="$(envval SETUP_CLIENT_SECRET)" \
    DEMO_READER_PASSWORD="$(envval DEMO_READER_PASSWORD)" \
    ADMIN_EMAIL="$(envval ADMIN_EMAIL)" \
    node "$DIR/demo/register.mjs" || die "registering the demo source failed (above); run start.sh again to retry"
fi

print_access
printf '\nNext: add data and let people query (local-instance/README.md).\n' >&2
