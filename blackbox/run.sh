#!/usr/bin/env bash
# Runs the black-box suite: a fresh local copy of the production build, then every scenario in
# desktop Chrome/Firefox/Safari and on Android/iPhone. Extra arguments go to Playwright, e.g.
#   blackbox/run.sh --project=android        blackbox/run.sh -g PDF-
# BLACKBOX_KEEP=1 reuses a running environment instead of starting a fresh one (the new install on :8081
# is still reset, since its scenarios build on an empty start).
set -euo pipefail
cd "$(dirname "$0")/.."

# Playwright 1.65.1's browsers (same version as @playwright/test), pinned by digest; image built 2026-11-13.
IMAGE=mcr.microsoft.com/playwright@sha256:1507cbfc550a63a6b7396791ca4f00df17beb56342d2447b3f106c306f525579

if [[ ${BLACKBOX_KEEP:-} == 1 ]]; then blackbox/env/env.sh fresh; else blackbox/env/env.sh up; fi

CTR=${CONTAINER_CLI:-$(command -v podman >/dev/null && echo podman || echo docker)}
if [[ $CTR == podman ]]; then as_me=(--userns=keep-id); else as_me=(--user "$(id -u):$(id -g)"); fi
$CTR run --rm --network host "${as_me[@]}" --ipc=host -v "$PWD:/work:Z" -w /work \
  -e HOME=/tmp -e CI=1 "$IMAGE" \
  node_modules/.bin/playwright test -c blackbox/playwright.config.ts "$@"
