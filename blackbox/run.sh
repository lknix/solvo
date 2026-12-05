#!/usr/bin/env bash
# Runs the black-box suite: a fresh local copy of the production build, then every scenario in
# desktop Chrome/Firefox/Safari and on Android/iPhone. Extra arguments go to Playwright, e.g.
#   blackbox/run.sh --project=android        blackbox/run.sh -g PDF-
# BLACKBOX_KEEP=1 reuses a running environment instead of starting a fresh one (the new install on :8081
# is still reset, since its scenarios build on an empty start).
set -euo pipefail
cd "$(dirname "$0")/.."

# Playwright 1.64.0's browsers (same builds as our 1.64.1), pinned by digest; image built 2026-10-08.
IMAGE=mcr.microsoft.com/playwright@sha256:bc72a8df40831ded821e3cbc79c318c21b44d6e51dff9fd89ace7a8249c5b462

if [[ ${BLACKBOX_KEEP:-} == 1 ]]; then blackbox/env/env.sh fresh; else blackbox/env/env.sh up; fi

CTR=${CONTAINER_CLI:-$(command -v podman >/dev/null && echo podman || echo docker)}
if [[ $CTR == podman ]]; then as_me=(--userns=keep-id); else as_me=(--user "$(id -u):$(id -g)"); fi
$CTR run --rm --network host "${as_me[@]}" --ipc=host -v "$PWD:/work:Z" -w /work \
  -e HOME=/tmp -e CI=1 "$IMAGE" \
  node_modules/.bin/playwright test -c blackbox/playwright.config.ts "$@"
