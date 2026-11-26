#!/usr/bin/env bash
set -euo pipefail

# The entrypoint's temporary initialization server listens on a Unix socket only.
# Wait for TCP so we only proceed once the final server is accepting connections.
for attempt in {1..180}; do
  if docker exec pg pg_isready -h 127.0.0.1 -U postgres -q; then
    exit 0
  fi
  if [[ "$(docker inspect --format '{{.State.Running}}' pg)" != true ]]; then
    break
  fi
  sleep 1
done

docker logs --tail 50 pg >&2
echo "PostgreSQL failed to become ready" >&2
exit 1
