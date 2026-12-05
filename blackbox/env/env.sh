#!/usr/bin/env bash
# The black-box test environment: the production container image, run locally against the local
# Supabase (sign-in + its own database), its own Mailpit (every inbox the app mails; it can be told to
# fail, like a mail outage), a folder standing in for Drive and a stand-in ECB. Nothing leaves the laptop.
#
#   blackbox/env/env.sh up     build the image and start everything on a fresh database
#   blackbox/env/env.sh fresh  reset only the new install (:8081) to an empty database
#   blackbox/env/env.sh down   stop the app and the stand-in ECB
#
# Sign-in redirects to :8080 and :8081 must be allowed in supabase/config.toml; after changing that file,
# restart the local Supabase (pnpm db:stop && pnpm db:start).
set -euo pipefail
cd "$(dirname "$0")/../.."
# shellcheck source=/dev/null
source .env # local Supabase connection details (SUPABASE_URL, SUPABASE_JWT_SECRET, DATABASE_URL)

STATE=blackbox/.state
APP=invoices-blackbox
# A second copy on an empty database: a new install, as someone who just deployed it sees it.
FRESH_APP=invoices-blackbox-fresh
FRESH_DB=invoices_blackbox_fresh
FRESH_PORT=8081
MAIL=invoices-blackbox-mail
# the Mailpit image the local Supabase already uses (v1.31.3, built 2026-09-27)
MAIL_IMAGE=public.ecr.aws/supabase/mailpit:v1.31.3
IMAGE=localhost/invoices:blackbox
DB=invoices_blackbox
PORT=8080
ECB_PORT=54400
export CRON_SECRET=blackbox-cron-secret

# Podman if installed, else Docker; override with CONTAINER_CLI=docker|podman.
CTR=${CONTAINER_CLI:-$(command -v podman >/dev/null && echo podman || echo docker)}
if [[ $CTR == podman ]]; then as_me=(--userns=keep-id); else as_me=(--user "$(id -u):$(id -g)"); fi
pnpm_() { if command -v mise >/dev/null; then mise exec -- pnpm "$@"; else pnpm "$@"; fi; }

psql_() { $CTR exec -i supabase_db_invoices psql -U postgres -v ON_ERROR_STOP=1 -q "$@"; }

# start_app <container> <port> <database> <drive folder under $STATE>
start_app() {
  $CTR run -d --name "$1" --network host "${as_me[@]}" -v "$PWD/$STATE/$4:/drive:Z" \
    -e PORT="$2" -e APP_URL="http://localhost:$2" -e API_URL="http://localhost:$2" \
    -e DATABASE_URL="${DATABASE_URL%/*}/$3" -e SUPABASE_URL="$SUPABASE_URL" -e SUPABASE_JWT_SECRET="$SUPABASE_JWT_SECRET" \
    -e ALLOWED_EMAIL=owner@example.com -e CRON_SECRET -e GOOGLE_MODE=dev \
    -e DEV_SMTP_HOST=127.0.0.1 -e DEV_SMTP_PORT=54335 -e DEV_STORAGE_DIR=/drive \
    -e ECB_API_URL=http://127.0.0.1:$ECB_PORT/service/data/EXR \
    "$IMAGE" >/dev/null
}

wait_for() {
  for _ in $(seq 60); do curl -sf "http://localhost:$2/api/openapi.json" >/dev/null && return; sleep 1; done
  $CTR logs "$1" | tail -30
  exit 1
}

down() {
  $CTR rm -f "$APP" "$FRESH_APP" "$MAIL" >/dev/null 2>&1 || true
  if [[ -f $STATE/ecb.pid ]]; then kill "$(cat $STATE/ecb.pid)" 2>/dev/null || true; fi
  rm -f $STATE/ecb.pid
}

up() {
  down
  mkdir -p $STATE
  rm -rf $STATE/drive $STATE/drive-fresh && mkdir -p $STATE/drive $STATE/drive-fresh

  $CTR ps --format '{{.Names}}' | grep -qx supabase_db_invoices || pnpm_ db:start

  echo "• fresh database $DB"
  psql_ -c "drop database if exists $DB with (force)" -c "create database $DB"
  psql_ -c "drop database if exists $FRESH_DB with (force)" -c "create database $FRESH_DB"

  echo "• stand-in ECB on :$ECB_PORT"
  PORT=$ECB_PORT nohup node blackbox/env/fake-ecb.mjs >$STATE/ecb.log 2>&1 &
  echo $! >$STATE/ecb.pid
  for _ in $(seq 20); do curl -s -o /dev/null "http://127.0.0.1:$ECB_PORT/" && break; sleep 0.2; done
  curl -s -o /dev/null "http://127.0.0.1:$ECB_PORT/" || { cat $STATE/ecb.log; exit 1; }

  echo "• app inbox (Mailpit) on :54334, SMTP :54335"
  $CTR run -d --name "$MAIL" --network host "$MAIL_IMAGE" \
    --listen 127.0.0.1:54334 --smtp 127.0.0.1:54335 --enable-chaos --smtp-auth-accept-any --smtp-auth-allow-insecure >/dev/null

  echo "• building the production image (web config: local Supabase)"
  $CTR build -q -t "$IMAGE" --build-arg WEB_MODE=blackbox . >/dev/null

  echo "• starting the app on :$PORT, and a new install (empty database) on :$FRESH_PORT"
  start_app "$APP" $PORT $DB drive
  start_app "$FRESH_APP" $FRESH_PORT $FRESH_DB drive-fresh
  wait_for "$APP" $PORT
  wait_for "$FRESH_APP" $FRESH_PORT

  echo "• seeding the owner's business, clients, schedule and the nine 2026 invoices"
  # from the checkout (the image has only the server); never with a local signature image
  DATABASE_URL="${DATABASE_URL%/*}/$DB" SEED_SIGNATURE=none pnpm_ --filter @invoices/api exec tsx src/db/seed.ts >/dev/null
  echo "ready: http://localhost:$PORT (seeded), http://localhost:$FRESH_PORT (new install)"
}

# The new-install scenarios change that install as they go, so each run starts it empty again.
fresh() {
  $CTR rm -f "$FRESH_APP" >/dev/null 2>&1 || true
  rm -rf $STATE/drive-fresh && mkdir -p $STATE/drive-fresh
  psql_ -c "drop database if exists $FRESH_DB with (force)" -c "create database $FRESH_DB"
  start_app "$FRESH_APP" $FRESH_PORT $FRESH_DB drive-fresh
  wait_for "$FRESH_APP" $FRESH_PORT
}

"${1:?usage: blackbox/env/env.sh up|fresh|down}"
