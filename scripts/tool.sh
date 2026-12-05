#!/usr/bin/env bash
# Runs a checker that isn't an npm package, at a pinned version (all released well over 10 days ago):
# the installed binary if it is exactly that version, otherwise the official image, pinned by digest.
#   scripts/tool.sh shellcheck scripts/*.sh     scripts/tool.sh gitleaks git     scripts/tool.sh actionlint
#   scripts/tool.sh zizmor .github              scripts/tool.sh grype docker-archive:.scan/image.tar
#   scripts/tool.sh trufflehog git file://.
set -euo pipefail
cd "$(dirname "$0")/.."
tool=${1:?usage: scripts/tool.sh shellcheck|gitleaks|actionlint|zizmor|trufflehog|grype [args...]}
shift

case $tool in
  shellcheck)
    version=0.11.0
    image=docker.io/koalaman/shellcheck:v0.11.0@sha256:61862eba1fcf09a484ebcc6feea46f1782532571a34ed51fedf90dd25f925a8d ;;
  gitleaks)
    version=8.28.0
    image=docker.io/zricethezav/gitleaks:v8.28.0@sha256:cdbb7c955abce02001a9f6c9f602fb195b7fadc1e812065883f695d1eeaba854 ;;
  actionlint)
    version=1.7.7
    image=docker.io/rhysd/actionlint:1.7.7@sha256:887a259a5a534f3c4f36cb02dca341673c6089431057242cdc931e9f133147e9 ;;
  zizmor)
    version=1.33.1
    image=ghcr.io/zizmorcore/zizmor:1.33.1@sha256:e308cf5848d9660e463ad07280f5bc009d4c4ea3a5ed4f851a1e1b72b5828248 ;;
  trufflehog)
    version=3.100.1
    image=docker.io/trufflesecurity/trufflehog:3.100.1@sha256:1137fe45b8cebc8d44a78ec699d7a976fd5b143ee4a9f47576a4674422c861ee ;;
  grype)
    version=0.122.1
    image=docker.io/anchore/grype:v0.122.1@sha256:f51a9094a94d5842328a89f11175dfbec7ca7cf148c7fdd0030d1747cff7df7f ;;
  *) echo "unknown tool: $tool" >&2; exit 2 ;;
esac

installed_version() {
  case $tool in
    gitleaks | grype) "$tool" version ;;
    *) "$tool" --version ;;
  esac 2>/dev/null | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -1
}
if command -v "$tool" >/dev/null && [[ $(installed_version) == "$version" ]]; then exec "$tool" "$@"; fi

ctr=${CONTAINER_CLI:-$(command -v podman || command -v docker || true)}
[[ -n $ctr ]] || { echo "$tool: install $tool $version, or podman/docker to run its image" >&2; exit 1; }
[[ $tool == gitleaks && ${1:-} == git ]] && set -- git /repo "${@:2}"
[[ $tool == trufflehog && ${2:-} == file://. ]] && set -- "$1" file:///repo "${@:3}"
exec "$ctr" run --rm -v "$PWD:/repo:ro,Z" -w /repo "$image" "$@"
