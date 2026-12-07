#!/usr/bin/env bash
# S05 local release-candidate verification; never writes production state.
set -euo pipefail
umask 077
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

if [[ -n "$(git status --porcelain)" ]]; then
  echo 'S05 QA requires an isolated, clean checkout of PR #285.' >&2
  exit 2
fi
if ! command -v docker >/dev/null || ! command -v npm >/dev/null; then
  echo 'S05 QA requires Docker (cached postgres:18) and installed npm dependencies.' >&2
  exit 2
fi

# Pure code checks must succeed before the database is created.
npx vitest run --maxWorkers=1 \
  tests/school-s05-component-command-source.test.ts \
  tests/school-basic-recovery-manifest.test.ts \
  apps/platform-api/src/basic-component-marks-api.test.ts \
  apps/platform-web/src/basic-component-marks.test.tsx \
  tests/basic-v1/print-render.browser.test.tsx
npm run typecheck
npm run lint

# Fresh PostgreSQL 18 with network disabled. Covers BASIC-29 through BASIC-35,
# signed release/revision E2E, role/ACL checks and two cold restores.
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
SCHOOL_BASIC_V1_RECOVERY=1 \
  bash tests/integration/verify-basic-v1-local-postgres.sh setup

npm run build
printf '%s\n' 'S05 automated local candidate verification PASS.'
printf '%s\n' 'This is not production sign-off: real Chromium desktop/mobile and student/guardian visibility UAT remain separately required.'
