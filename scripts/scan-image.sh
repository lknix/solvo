#!/usr/bin/env bash
# Scans a built image for known vulnerabilities (grype). Fails on high or critical ones that have a fix,
# so a fixable hole in the base image or a dependency stops CI; unfixed ones are listed, not fatal.
#   scripts/scan-image.sh [image]      default: the black-box copy of the production image
set -euo pipefail
cd "$(dirname "$0")/.."
image=${1:-localhost/invoices:blackbox}
ctr=${CONTAINER_CLI:-$(command -v podman || command -v docker)}
mkdir -p .scan
trap 'rm -f .scan/image.tar' EXIT
"$ctr" save -o .scan/image.tar "$image"
scripts/tool.sh grype docker-archive:.scan/image.tar --only-fixed --fail-on high
