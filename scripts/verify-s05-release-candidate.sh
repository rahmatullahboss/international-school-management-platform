#!/usr/bin/env bash
# S05 local release-candidate verification; never writes production state.
set -euo pipefail
umask 077
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

if [[ -n "$(git status --porcelain)" ]]; then
  echo 'S05 QA requires an isolated, clean source checkout.' >&2
  exit 2
fi
if ! command -v docker >/dev/null || ! command -v npm >/dev/null; then
  echo 'S05 QA requires cached PostgreSQL 17/18 Docker and installed npm dependencies.' >&2
  exit 2
fi

# Pure code checks must succeed before the database is created.
npx vitest run --maxWorkers=1 \
  tests/school-s05-component-command-source.test.ts \
  tests/school-s05-repeat-cas-source.test.ts \
  tests/school-basic-recovery-manifest.test.ts \
  apps/platform-api/src/basic-component-marks-api.test.ts \
  apps/platform-api/src/database-mobile-s05-exam-results.test.ts \
  apps/platform-web/src/basic-component-marks.test.tsx \
  tests/basic-v1/print-render.browser.test.tsx
npm run typecheck
npm run lint

# Fresh PostgreSQL 17 by default (production engine; optional postgres:18 override).
# Network isolated. Covers BASIC-29 through BASIC-37C (signed repeated revision CAS), identity boundary and two restores.
SCHOOL_V1_PG_IMAGE="${SCHOOL_V1_PG_IMAGE:-postgres:17}" \
SCHOOL_NATIVE_AUTH=1 \
SCHOOL_S04_CANDIDATE=1 \
SCHOOL_S05_CANDIDATE=1 \
SCHOOL_S05_BINDING_CANDIDATE=1 \
SCHOOL_S05_COMPONENT_CANDIDATE=1 \
SCHOOL_S05_WRITER_CANDIDATE=1 \
SCHOOL_S05_GPA_CANDIDATE=1 \
SCHOOL_S05_PUBLICATION_CANDIDATE=1 \
SCHOOL_S05_CORRECTION_CANDIDATE=1 \
SCHOOL_S05_RELEASE_E2E_CANDIDATE=1 \
SCHOOL_S05_FAMILY_CANDIDATE=1 \
SCHOOL_S05_REVISION_SOURCE_CANDIDATE=1 \
SCHOOL_S05_PROVENANCE_CANDIDATE=1 \
SCHOOL_S05_REPEAT_CANDIDATE=1 \
SCHOOL_BASIC_V1_RECOVERY=1 \
  bash tests/integration/verify-basic-v1-local-postgres.sh setup

npm run build
printf '%s\n' 'S05 automated local candidate verification PASS.'
printf '%s\n' 'This is not production sign-off: real Chromium desktop/mobile and student/guardian visibility UAT remain separately required.'
