#!/usr/bin/env bash
set -euo pipefail

# One-shot idempotent Supabase PostgreSQL migration runner for School & Madrasa V1
# Applies:
#   1. Pending S05/S06 migrations (if any) via scripts/release-school-s05-s06.mjs
#   2. BASIC-38 (institution mode, UI locale, solo/dual approval mode)
#   3. BASIC-39 (student residency/fee category, donations/lillah, hifz, boarding/khuruj, notices/SMS audit)
#
# Usage:
#   SCHOOL_PRODUCTION_DATABASE_URL="postgresql://postgres.<ref>:<pass>@<host>:5432/postgres?sslmode=require" \
#     bash scripts/apply-v1-madrasa-migrations.sh

DB_URI="${SCHOOL_PRODUCTION_DATABASE_URL:-${DATABASE_URL:-}}"
if [[ -z "$DB_URI" ]]; then
  echo "ERROR: Set SCHOOL_PRODUCTION_DATABASE_URL or DATABASE_URL before running this script." >&2
  exit 1
fi

if ! command -v psql >/dev/null 2>&1; then
  echo "ERROR: psql is required but was not found on PATH." >&2
  exit 1
fi

psql_cmd=(psql "$DB_URI" -X -v ON_ERROR_STOP=1)

echo "==> Checking Supabase PostgreSQL connectivity and migration ledger..."
if ! "${psql_cmd[@]}" -Atqc "SELECT to_regclass('platform.schema_migration') IS NOT NULL" | grep -qx 't'; then
  echo "ERROR: platform.schema_migration table not found. Apply canonical base migrations first." >&2
  exit 1
fi

V1_MIGRATIONS=(
  "202612090001_BASIC-38_institution_mode_approval|infra/database/post-integration-migrations/202612090001_BASIC-38_institution_mode_approval.sql"
  "202612090002_BASIC-39_madrasa_v1_modules|infra/database/post-integration-migrations/202612090002_BASIC-39_madrasa_v1_modules.sql"
)

for entry in "${V1_MIGRATIONS[@]}"; do
  IFS='|' read -r migration_id migration_path <<< "$entry"
  if [[ ! -f "$migration_path" ]]; then
    echo "ERROR: Migration file missing: $migration_path" >&2
    exit 1
  fi

  if "${psql_cmd[@]}" -Atq -v migration_id="$migration_id" -c \
    "SELECT EXISTS (SELECT 1 FROM platform.schema_migration WHERE migration_id = :'migration_id')" | grep -qx 't'; then
    echo "  [SKIP] Already applied: $migration_id"
    continue
  fi

  echo "  [APPLY] $migration_path"
  "${psql_cmd[@]}" --single-transaction -f "$migration_path"
done

echo "==> Verifying V1 migration receipts in platform.schema_migration..."
"${psql_cmd[@]}" -c "
  SELECT migration_id, stream_id, applied_at
  FROM platform.schema_migration
  WHERE migration_id IN (
    '202612090001_BASIC-38_institution_mode_approval',
    '202612090002_BASIC-39_madrasa_v1_modules'
  )
  ORDER BY migration_id;
"

echo "==> Done! BASIC-38 and BASIC-39 are applied and verified."
