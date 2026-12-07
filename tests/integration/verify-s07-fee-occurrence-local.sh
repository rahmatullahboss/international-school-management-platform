#!/usr/bin/env bash
# Standalone synthetic PG18 verification. No network, ports, volumes or production credentials.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
container="school-s07-$(date +%s)-$$"
cleanup() { docker stop "$container" >/dev/null 2>&1 || true; }
trap cleanup EXIT
docker run --pull never --rm --detach --name "$container" --network none \
  --tmpfs /var/lib/postgresql --mount "type=bind,source=$root,target=/repo,readonly" \
  --env POSTGRES_HOST_AUTH_METHOD=trust postgres:18 >/dev/null
for attempt in {1..60}; do
  if docker exec "$container" pg_isready -U postgres -h 127.0.0.1 -d postgres >/dev/null 2>&1; then
    break
  fi
  if [[ "$attempt" == 60 ]]; then exit 1; fi
  sleep 1
done
docker exec "$container" psql -X -U postgres -d postgres -Atqc 'SELECT version()'
docker exec "$container" psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -f /repo/tests/integration/verify-s07-fee-occurrence-candidate.sql
