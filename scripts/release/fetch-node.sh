#!/usr/bin/env bash
# Fetch the release's Node archives and check them against Node's published sums.
set -euo pipefail
cd "$(dirname "$0")/../.."

version=${NODE_VERSION:-$(node -p 'process.versions.node')}
cache=${NODE_CACHE:-.cache/node}
dist=https://nodejs.org/dist/v$version
mkdir -p "$cache"
sums=$(mktemp)
trap 'rm -f "$sums"' EXIT
curl -fsSL "$dist/SHASUMS256.txt" -o "$sums"

for arch in "$@"; do
  case "$arch" in x64 | arm64) ;; *) echo "Unsupported Node architecture: $arch" >&2; exit 2 ;; esac
  archive=node-v$version-linux-$arch.tar.xz
  if [[ ! -f "$cache/$archive" ]]; then
    curl -fsSL "$dist/$archive" -o "$cache/$archive.part"
    mv "$cache/$archive.part" "$cache/$archive"
  fi
  grep " $archive\$" "$sums" | (cd "$cache" && sha256sum -c --quiet -)
done
