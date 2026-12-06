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
    # aria2 (multi-connection + resume + retry) when present; curl otherwise (CI has no aria2).
    if command -v aria2c >/dev/null 2>&1; then
      aria2c -x 8 -s 8 -k 1M --retry-wait=5 -m 12 --allow-overwrite=true --auto-file-renaming=false \
        --summary-interval=0 --console-log-level=warn -d "$cache" -o "$archive.part" "$dist/$archive" >/dev/null 2>&1
    else
      curl -fsSL "$dist/$archive" -o "$cache/$archive.part"
    fi
    mv "$cache/$archive.part" "$cache/$archive"
  fi
  grep " $archive\$" "$sums" | (cd "$cache" && sha256sum -c --quiet -)
done
