#!/usr/bin/env bash
# Run the existing database recovery gates against a fresh, network-isolated PostgreSQL 18.
set -euo pipefail
umask 077

# Native MFA AAL2 browser acceptance may run only against the disposable
# Native AUTH source and real HTTP harness; never silently skip the requested QA.
if [[ "${SCHOOL_S05_NATIVE_MFA_HTTP_QA:-0}" == 1 &&
      ( "${1:-}" != setup ||
        "${SCHOOL_BASIC_V1_HTTP:-0}" != 1 ||
        "${SCHOOL_NATIVE_AUTH:-0}" != 1 ) ]]; then
  echo 'S05 Native MFA AAL2 HTTP QA requires isolated Native AUTH and signed HTTP setup' >&2
  exit 2
fi
# Family signed-bearer HTTP QA requires the real published/corrected family
# fixture and exact preceding S04/S05 source steps, not a hand-built response.
if [[ "${SCHOOL_S05_FAMILY_HTTP_QA:-0}" == 1 &&
      ( "${1:-}" != setup ||
        "${SCHOOL_BASIC_V1_HTTP:-0}" != 1 ||
        "${SCHOOL_NATIVE_AUTH:-0}" != 1 ||
        "${SCHOOL_S04_CANDIDATE:-0}" != 1 ||
        "${SCHOOL_S05_BINDING_CANDIDATE:-0}" != 1 ||
        "${SCHOOL_S05_COMPONENT_CANDIDATE:-0}" != 1 ||
        "${SCHOOL_S05_WRITER_CANDIDATE:-0}" != 1 ||
        "${SCHOOL_S05_RELEASE_E2E_CANDIDATE:-0}" != 1 ||
        "${SCHOOL_S05_FAMILY_CANDIDATE:-0}" != 1 ) ]]; then
  echo 'S05 family mobile bearer HTTP QA requires isolated signed published family fixtures' >&2
  exit 2
fi
# Do not silently skip an explicitly requested original-Owner E2E. Reject
# misconfigured QA before starting even the isolated PostgreSQL container.
if [[ "${SCHOOL_S05_OWNER_FULL_E2E_QA:-0}" == 1 &&
      ( "${1:-}" != setup ||
        "${SCHOOL_NATIVE_AUTH:-0}" != 1 ||
        "${SCHOOL_REVIEWED_RELEASE_RUNNER_QA:-0}" != 1 ||
        "${SCHOOL_S05_OWNER_MFA_QA:-0}" != 1 ) ]]; then
  echo 'Full native Owner S05 E2E requires setup, native AUTH, isolated reviewed runner and Owner MFA QA' >&2
  exit 2
fi
if [[ "${SCHOOL_S05_OWNER_HTTP_QA:-0}" == 1 &&
      ( "${1:-}" != setup ||
        "${SCHOOL_NATIVE_AUTH:-0}" != 1 ||
        "${SCHOOL_BASIC_V1_HTTP:-0}" != 1 ||
        "${SCHOOL_REVIEWED_RELEASE_RUNNER_QA:-0}" != 1 ) ]]; then
  echo 'Native Owner S05 HTTP QA requires isolated native AUTH, signed HTTP and reviewed S05 release' >&2
  exit 2
fi

if [[ "${SCHOOL_S07_HTTP_ACTIVATION_QA:-0}" == 1 &&
      ( "${SCHOOL_S07_ATOMIC_GATE_QA:-0}" != 1 ||
        "${SCHOOL_BASIC_V1_HTTP:-0}" != 1 ||
        "${1:-}" != setup ) ]]; then
  echo 'S07-04 HTTP QA requires S07-03 source-gated database and isolated browser test' >&2
  exit 2
fi

if [[ "${SCHOOL_S07_ATOMIC_MIGRATION_QA:-0}" == 1 &&
      ( "${SCHOOL_S07_SIGNED_REVIEW_QA:-0}" != 1 || "${1:-}" != setup ) ]]; then
  echo 'S07 atomic migration QA requires full isolated signed review setup' >&2
  exit 2
fi

if [[ "${SCHOOL_S07_SIGNED_REVIEW_QA:-0}" == 1 &&
      ( "${SCHOOL_S07_TERMLY_QA:-0}" != 1 || "${1:-}" != setup ) ]]; then
  echo 'S07-07 signed review QA requires isolated S07-05 Termly setup' >&2
  exit 2
fi

if [[ "${SCHOOL_S07_TERMLY_QA:-0}" == 1 &&
      ( "${SCHOOL_S07_HTTP_ACTIVATION_QA:-0}" != 1 ||
        "${SCHOOL_S07_ATOMIC_GATE_QA:-0}" != 1 ||
        "${SCHOOL_BASIC_V1_RECOVERY:-0}" != 1 ||
        "${1:-}" != setup ) ]]; then
  echo 'S07-05 Termly QA requires isolated S07-04 HTTP, S07-03 release lock and double cold recovery' >&2
  exit 2
fi

if [[ "${SCHOOL_S07_ATOMIC_GATE_QA:-0}" == 1 &&
      ( "${SCHOOL_S07_TENANT_RELEASE_QA:-0}" != 1 ||
        "${SCHOOL_S07_RELEASE_SHAPE_QA:-0}" != 1 ||
        "${SCHOOL_S07_RECOVERY_QA:-0}" != 1 ||
        "${SCHOOL_BASIC_V1_RECOVERY:-0}" != 1 ||
        "${1:-}" != setup ) ]]; then
  echo 'S07-03 atomic QA requires source-pinned S07-01, tenant release, isolated recovery and setup' >&2
  exit 2
fi

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"
sandbox="$(mktemp -d)"
container="school-v1-pg18-$(basename "$sandbox" | tr -cd '[:alnum:]' | tr '[:upper:]' '[:lower:]')"
started=0
cleanup() {
  if [[ "$started" == 1 ]]; then
    docker stop "$container" >/dev/null
  fi
  rm -rf "$sandbox"
}
trap cleanup EXIT

# No published port, external network or persistent database volume.
# Signed HTTP tests use two bounded PostgreSQL connections on Linux instead
# of spawning a Docker CLI process for every SQL query. The socket is reachable
# only through the private mktemp directory; network isolation is unchanged.
http_socket_args=()
unset SCHOOL_V1_PG_HTTP_SOCKET
if [[ "${SCHOOL_BASIC_V1_HTTP:-0}" == 1 && "$(uname -s)" == Linux && "${SCHOOL_V1_HTTP_DOCKER_EXEC:-0}" != 1 ]]; then
  mkdir "$sandbox/http-socket"
  http_socket_args=(--mount "type=bind,source=$sandbox/http-socket,target=/var/run/postgresql")
  export SCHOOL_V1_PG_HTTP_SOCKET="$sandbox/http-socket"
fi
docker run --pull never --rm --detach --name "$container" --network none \
  --tmpfs /var/lib/postgresql \
  --mount "type=bind,source=$root,target=$root,readonly" \
  --mount "type=bind,source=$sandbox,target=$sandbox" \
  "${http_socket_args[@]}" \
  --env POSTGRES_HOST_AUTH_METHOD=trust "${SCHOOL_V1_PG_IMAGE:-postgres:18}" >/dev/null
started=1

for attempt in {1..60}; do
  if docker exec "$container" pg_isready -U postgres -h 127.0.0.1 -d postgres >/dev/null 2>&1; then
    break
  fi
  if [[ "$attempt" == 60 ]]; then
    echo 'Isolated PostgreSQL failed readiness' >&2
    exit 1
  fi
  sleep 1
done

mkdir "$sandbox/bin"
export SCHOOL_V1_PG_CONTAINER="$container" SCHOOL_V1_PG_ROOT="$root"
for binary in psql pg_dump pg_restore; do
  cat > "$sandbox/bin/$binary" <<'WRAPPER'
#!/usr/bin/env bash
set -euo pipefail
exec docker exec -i --workdir "$SCHOOL_V1_PG_ROOT" \
  --env "PGDATABASE=${PGDATABASE:-postgres}" --env PGUSER=postgres \
  "$SCHOOL_V1_PG_CONTAINER" "${0##*/}" "$@"
WRAPPER
  chmod 700 "$sandbox/bin/$binary"
done

unset PGHOST PGHOSTADDR PGPORT PGUSER PGPASSWORD PGSERVICE PGSERVICEFILE PGOPTIONS PGDATABASE
export PATH="$sandbox/bin:$PATH" TMPDIR="$sandbox" PGDATABASE=postgres
psql -X -Atqc 'SELECT version()'
case "${1:-all}" in
  recovery) npm run verify:database-recovery ;;
  prod08) PROD08_RECOVERY_EPHEMERAL=1 npm run verify:prod08-recovery ;;
  admissions)
    npm run verify:auth-migrations
    bash tests/integration/verify-production-runtime.sh
    bash tests/integration/verify-production-operator-work-queue.sh
    bash tests/integration/verify-admissions-offer-command.sh
    bash tests/integration/verify-admissions-accept-convert.sh
    bash tests/integration/verify-admissions-lifecycle-work-queue.sh
    ;;
  office|cash|fees|attendance|cards|exams|setup)
    npm run verify:auth-migrations >/dev/null
    bash tests/integration/verify-production-runtime.sh >/dev/null
    bash tests/integration/verify-production-operator-work-queue.sh >/dev/null
    bash tests/integration/verify-runtime-projection-dead-letter-recovery.sh >/dev/null
    bash tests/integration/verify-security-definer-hygiene.sh >/dev/null
    bash tests/integration/verify-production-projection-worker-credential.sh >/dev/null
    psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612020001_BASIC-01_office_registration.sql
    bash tests/integration/verify-production-runtime-credential.sh
    psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-office-registration.sql
    if [[ "${1:-}" == office ]]; then
      psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612050001_BASIC-25_office_student_pagination.sql
      psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-office-pagination.sql
    fi
    if [[ "${1:-}" == cash || "${1:-}" == fees || "${1:-}" == attendance || "${1:-}" == cards || "${1:-}" == exams || "${1:-}" == setup ]]; then
      psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612020002_BASIC-02_cash_counter.sql
      bash tests/integration/verify-production-runtime-credential.sh
      psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-cash-counter.sql
      bash tests/integration/verify-basic-cash-concurrency.sh
      if [[ "${1:-}" == fees || "${1:-}" == attendance || "${1:-}" == cards || "${1:-}" == exams || "${1:-}" == setup ]]; then
        psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612020003_BASIC-03_fee_demands.sql
        bash tests/integration/verify-production-runtime-credential.sh
        psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-fee-demands.sql
        if [[ "${SCHOOL_S07_SERVICE_RANGE_QA:-0}" == 1 ]]; then
          psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-s07-fee-service-range-candidate.sql
        fi
        if [[ "${1:-}" == attendance || "${1:-}" == cards || "${1:-}" == exams || "${1:-}" == setup ]]; then
          psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612020004_BASIC-04_daily_attendance.sql
          bash tests/integration/verify-production-runtime-credential.sh
          psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-daily-attendance.sql
          if [[ "${1:-}" == cards || "${1:-}" == exams || "${1:-}" == setup ]]; then
            psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612020005_BASIC-05_student_cards.sql
            bash tests/integration/verify-production-runtime-credential.sh
            psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-student-cards.sql
            if [[ "${1:-}" == exams || "${1:-}" == setup ]]; then
              psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612020006_BASIC-06_exams.sql
              bash tests/integration/verify-production-runtime-credential.sh
              psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-exams.sql
              if [[ "${1:-}" == setup ]]; then
                psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612020007_BASIC-07_school_setup.sql
                bash tests/integration/verify-production-runtime-credential.sh
                psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-school-setup.sql
                psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612020008_BASIC-08_school_branding.sql
                bash tests/integration/verify-production-runtime-credential.sh
                psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-school-branding.sql
                psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612020009_BASIC-09_finance_setup.sql
                bash tests/integration/verify-production-runtime-credential.sh
                psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-finance-setup.sql
                psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612020010_BASIC-10_refund_review_readback.sql
                psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612020011_BASIC-11_staff.sql
                psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-staff.sql
                psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612020012_BASIC-12_exam_marks.sql
                psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-exam-marks.sql
                psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612020013_BASIC-13_timetable.sql
                psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-timetable.sql
                psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612020014_BASIC-14_staff_lifecycle.sql
                psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-staff-lifecycle.sql
                psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612020015_BASIC-15_student_lifecycle.sql
                if [[ "${SCHOOL_S07_RECOVERY_QA:-0}" == 1 ]]; then
                  if [[ "${SCHOOL_S07_CONCURRENCY_QA:-0}" == 1 ||
                        "${SCHOOL_S07_WEEKLY_SIGNED_QA:-0}" == 1 ||
                        "${SCHOOL_S07_SERVICE_RANGE_QA:-0}" == 1 ||
                        "${SCHOOL_BASIC_V1_RECOVERY:-0}" != 1 ]]; then
                    echo 'S07 cold-restore QA requires a single dedicated isolated test mode and recovery flag' >&2
                    exit 2
                  fi
                  python3 tests/integration/verify-s07-recurring-source-pins.py
                  if [[ "${SCHOOL_S07_RELEASE_SHAPE_QA:-0}" == 1 ]]; then
                    python3 tests/integration/verify-s07-release-source.py
                    python3 tests/integration/verify-s07-runtime-query-source.py
                    s07_expected_readiness='t|t|t|t|t|t|t|t|t'
                    s07_initial_readiness="$(psql -X -A -t -v ON_ERROR_STOP=1 -f infra/database/verification/s07-runtime-schema-readiness.sql)"
                    if [[ "$s07_initial_readiness" == "$s07_expected_readiness" ]]; then
                      echo 'S07 unadmitted baseline unexpectedly allowed runtime readiness' >&2
                      exit 2
                    fi
                    echo 'S07 runtime schema readiness blocked before migration receipt'
                  fi
                  s07_preflight="$(psql -X -A -t -v ON_ERROR_STOP=1 -f infra/database/verification/s07-recurring-readonly-preflight.sql)"
                  if [[ "$s07_preflight" != *'|BASELINE_READY_RELEASE_NOT_AUTHORIZED|f|'* ]]; then
                    echo 'S07 baseline/source mismatch; no candidate SQL applied' >&2
                    exit 2
                  fi
                  echo 'S07 read-only baseline eligible, production authorization false'
                  if [[ "${SCHOOL_S07_RELEASE_SHAPE_QA:-0}" == 1 ]]; then
                    s07_history="$(psql -X -A -t -v ON_ERROR_STOP=1 -f infra/database/verification/s07-history-readonly-admission.sql)"
                    s07_history_row="$(grep '^school-s07-history-readonly-admission-v1|' <<< "$s07_history")"
                    if [[ "$(wc -l <<< "$s07_history_row")" -ne 1 ||
                          "$s07_history_row" != *'|f|'* ||
                          ( "$s07_history_row" != *'|BASELINE_REVIEWABLE_NOT_AUTHORIZED|'* &&
                            "$s07_history_row" != *'|HISTORY_REVIEW_REQUIRED|'* ) ]]; then
                      echo 'S07 history preflight result is not a clean read-only baseline assessment' >&2
                      exit 2
                    fi
                    echo 'S07 historical finance preflight inspected; release authorization false'
                    psql -X -q -v ON_ERROR_STOP=1 -f tests/integration/verify-s07-history-negative-seed.sql
                    s07_negative="$(psql -X -A -t -v ON_ERROR_STOP=1 -f infra/database/verification/s07-history-readonly-admission.sql)"
                    s07_negative_row="$(grep '^school-s07-history-readonly-admission-v1|' <<< "$s07_negative")"
                    if [[ "$(cut -d'|' -f 2 <<< "$s07_negative_row")" != 'HISTORY_REVIEW_REQUIRED' ||
                          "$(cut -d'|' -f 18 <<< "$s07_negative_row")" -lt 1 ||
                          "$(cut -d'|' -f 20 <<< "$s07_negative_row")" -lt 1 ]]; then
                      echo 'S07 negative duplicate account / unknown period risk not flagged' >&2
                      exit 2
                    fi
                    psql -X -q -v ON_ERROR_STOP=1 -f tests/integration/verify-s07-history-negative-clean.sql
                    s07_restored="$(psql -X -A -t -v ON_ERROR_STOP=1 -f infra/database/verification/s07-history-readonly-admission.sql)"
                    s07_restored_row="$(grep '^school-s07-history-readonly-admission-v1|' <<< "$s07_restored")"
                    if [[ "$s07_restored_row" != "$s07_history_row" ]]; then
                      echo 'S07 isolated historical negative fixture was not fully cleaned' >&2
                      exit 2
                    fi
                    echo 'S07 historical risk negative cases and unchanged baseline PASS'
                  fi
                  if [[ "${SCHOOL_S07_RELEASE_SHAPE_QA:-0}" == 1 ]]; then
                    if [[ "${SCHOOL_S07_ATOMIC_MIGRATION_QA:-0}" == 1 ]]; then
                      node scripts/release-school-s07.mjs --qa
                      node tests/integration/verify-s07-schema-apply.mjs
                      node tests/integration/verify-s07-single-owner.mjs
                    fi
                    psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612080001_S07-01_recurring_fee.sql
                    echo 'S07-01 proposed release shape applied in isolated database only'
                    s07_final_readiness="$(psql -X -A -t -v ON_ERROR_STOP=1 -f infra/database/verification/s07-runtime-schema-readiness.sql)"
                    if [[ "$s07_final_readiness" != "$s07_expected_readiness" ]]; then
                      echo "S07 proposed schema lacks trusted runtime readiness prerequisites: $s07_final_readiness" >&2
                      exit 2
                    fi
                    echo 'S07 runtime schema readiness after pinned migration receipt PASS (no HTTP activation)'
                    s07_tamper_helper="$(psql -X -q -A -t -v ON_ERROR_STOP=1 -f tests/integration/verify-s07-runtime-helper-tamper.sql)"
                    if [[ "$s07_tamper_helper" != 't|t|t|f|t|t|t|t|t' ]]; then
                      echo 'S07 modified private helper source did not invalidate readiness' >&2
                      exit 2
                    fi
                    s07_tamper_writer="$(psql -X -q -A -t -v ON_ERROR_STOP=1 -f tests/integration/verify-s07-runtime-writer-tamper.sql)"
                    if [[ "$s07_tamper_writer" != 't|t|f|t|t|t|t|t|t' ]]; then
                      echo 'S07 modified canonical writer source did not invalidate readiness' >&2
                      exit 2
                    fi
                    s07_untampered="$(psql -X -q -A -t -v ON_ERROR_STOP=1 -f infra/database/verification/s07-runtime-schema-readiness.sql)"
                    if [[ "$s07_untampered" != "$s07_expected_readiness" ]]; then
                      echo 'S07 tamper test did not rollback to exact approved source' >&2
                      exit 2
                    fi
                    s07_security_tamper="$(psql -X -q -A -t -v ON_ERROR_STOP=1 -f tests/integration/verify-s07-runtime-helper-security-tamper.sql)"
                    if [[ "$s07_security_tamper" != 't|t|t|f|t|t|t|t|t' ]]; then
                      echo 'S07 private helper SECURITY change did not invalidate readiness' >&2
                      exit 2
                    fi
                    s07_path_tamper="$(psql -X -q -A -t -v ON_ERROR_STOP=1 -f tests/integration/verify-s07-runtime-writer-path-tamper.sql)"
                    if [[ "$s07_path_tamper" != 't|t|f|t|t|t|t|t|t' ]]; then
                      echo 'S07 canonical writer search_path drift did not invalidate readiness' >&2
                      exit 2
                    fi
                    s07_after_tamper="$(psql -X -q -A -t -v ON_ERROR_STOP=1 -f infra/database/verification/s07-runtime-schema-readiness.sql)"
                    if [[ "$s07_after_tamper" != "$s07_expected_readiness" ]]; then
                      echo 'S07 function metadata tamper test did not rollback safely' >&2
                      exit 2
                    fi
                    echo 'S07 function-source, SECURITY and search_path tamper denials + rollback PASS'
                  else
                    psql -X -v ON_ERROR_STOP=1 -f tests/integration/apply-s07-recurring-candidate-atomic.sql
                  fi
                  s07_reapply="$(psql -X -A -t -v ON_ERROR_STOP=1 -f infra/database/verification/s07-recurring-readonly-preflight.sql)"
                  if [[ "$s07_reapply" != *'|BLOCKED_SOURCE_OR_SCHEMA_DRIFT|f|'* ]]; then
                    echo 'S07 applied candidate unexpectedly passes pre-migration baseline; unsafe replay' >&2
                    exit 2
                  fi
                  echo 'S07 already-applied baseline correctly blocks repeat admission'
                  psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-s07-recurring-restore-fixture.sql
                  psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-s07-recurring-restore-postflight.sql
                  if [[ "${SCHOOL_S07_RELEASE_SHAPE_QA:-0}" == 1 ]]; then
                    psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-s07-release-shape-postflight.sql
                  fi
                  if [[ "${SCHOOL_S07_TENANT_RELEASE_QA:-0}" == 1 ]]; then
                    if [[ "${SCHOOL_S07_RELEASE_SHAPE_QA:-0}" != 1 ||
                          "${SCHOOL_BASIC_V1_RECOVERY:-0}" != 1 ]]; then
                      echo 'S07-02 candidate requires isolated S07-01 release-shape and cold recovery mode' >&2
                      exit 2
                    fi
                    python3 tests/integration/verify-s07-tenant-release-source.py
                    psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/verification/s07-tenant-release-admission-candidate.sql
                    psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-s07-tenant-release-admission.sql
                    psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-s07-tenant-release-restore-postflight.sql
                    echo 'S07-02 isolated tenant-specific release-decision candidate PASS; live HTTP activation remains disabled'
                    if [[ "${SCHOOL_S07_ATOMIC_GATE_QA:-0}" == 1 ]]; then
                      python3 tests/integration/verify-s07-atomic-writer-source.py
                      psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/verification/s07-atomic-writer-gate-candidate.sql
                      s07_legacy_ready="$(psql -X -q -A -t -v ON_ERROR_STOP=1 -f infra/database/verification/s07-runtime-schema-readiness.sql)"
                      if [[ "$s07_legacy_ready" != 't|t|f|t|t|t|t|t|t' ]]; then
                        echo 'S07-03 new canonical function unexpectedly passed old S07-01 source hash readiness' >&2
                        exit 2
                      fi
                      psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-s07-atomic-before-admission.sql
                      psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-s07-atomic-allow-positive.sql
                      psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-s07-atomic-revocation.sql
                      python3 tests/integration/verify-s07-atomic-revocation-race.py
                      psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-s07-atomic-restore-postflight.sql
                      echo 'S07-03 QA-only signed writer release lock, positive recurring billing and revocation PASS'
                      if [[ "${SCHOOL_S07_HTTP_ACTIVATION_QA:-0}" == 1 ]]; then
                        python3 tests/integration/verify-s07-http-release-source.py
                        psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/verification/s07-http-release-status-candidate.sql
                        psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-s07-http-release-postflight.sql
                        echo 'S07-04 source-pinned signed release-status QA installed on isolated PostgreSQL; no live rollout'
                        if [[ "${SCHOOL_S07_TERMLY_QA:-0}" == 1 ]]; then
                          python3 tests/integration/verify-s07-termly-source.py
                          psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/verification/s07-authoritative-termly-candidate.sql
                          psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-s07-termly-positive.sql
                          psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-s07-termly-restore-postflight.sql
                          echo 'S07-05 signed academic-term invoice, source immutability and finance parity PASS'
                          if [[ "${SCHOOL_S07_SIGNED_REVIEW_QA:-0}" == 1 ]]; then
                            psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-s07-signed-review-consumption.sql
                          fi
                        fi
                      fi
                    fi
                  fi
                fi
                if [[ "${SCHOOL_S07_CONCURRENCY_QA:-0}" == 1 ]]; then
                  python3 tests/integration/verify-s07-recurring-source-pins.py
                  psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/verification/s07-fee-occurrence-candidate.sql
                  psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/verification/s07-fee-service-range-candidate.sql
                  psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/verification/s07-weekly-signed-writer-candidate.sql
                  psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/verification/s07-fee-provenance-candidate.sql
                  psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/verification/s07-fee-account-holder-candidate.sql
                  python3 tests/integration/verify-s07-recurring-concurrency.py
                fi
                if [[ "${SCHOOL_S07_WEEKLY_SIGNED_QA:-0}" == 1 ]]; then
                  python3 tests/integration/verify-s07-recurring-source-pins.py
                  psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-s07-weekly-signed-candidate.sql
                fi
                psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-student-lifecycle.sql
                psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612020016_BASIC-16_expenses.sql
                psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-expenses.sql
                psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612020017_BASIC-17_staff_attendance.sql
                psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-staff-attendance.sql
                psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612020018_BASIC-18_salary.sql
                psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-salary.sql
                psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612020019_BASIC-19_expense_correction.sql
                psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-expense-correction.sql
                psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612020020_BASIC-20_marks_correction.sql
                psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-marks-correction.sql
                psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612020021_BASIC-21_timetable_change.sql
                psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-timetable-change.sql
                psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612020022_BASIC-22_device_adapter.sql
                psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-device-adapter.sql
                psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612020023_BASIC-23_fiscal_period.sql
                psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-fiscal-period.sql
                psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612020024_BASIC-24_management_reads.sql
                psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-management-reads.sql
                if [[ "${SCHOOL_NATIVE_AUTH:-0}" == 1 ]]; then
                  psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612030001_AUTH-09_native_school_owner.sql
                  psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-native-school-owner.sql
                  psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612030002_AUTH-10_native_staff_invitation.sql
                  psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-native-staff-invitation.sql
                  psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612030003_AUTH-11_native_password_reset.sql
                  psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-native-password-reset.sql
                  psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612030004_AUTH-12_optional_native_mfa.sql
                  psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-native-optional-mfa.sql
                  psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612030005_AUTH-13_native_owner_cashier_access.sql
                  psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-native-owner-cashier.sql
                  psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612030006_AUTH-14_staff_login_reactivation.sql
                  psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-native-staff-login-reactivation.sql
                  psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612030007_AUTH-15_school_role_creation.sql
                  psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-native-school-role-creation.sql
                  psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612030008_AUTH-16_staff_role_reassignment.sql
                  psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-native-staff-role-reassignment.sql
                  psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612030009_AUTH-17_custom_staff_workspace.sql
                  psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-native-custom-staff-workspace.sql
                  psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612030010_AUTH-18_personal_staff_permissions.sql
                  psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-native-personal-staff-permissions.sql
                  psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-native-staff-invitation.sql
                  psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-native-password-reset.sql
                  # Check exact AUTH-14..18 receipts and private-function catalog invariants.
                  # Isolated verification is not authorization for the live school.
                  postflight_output="$(psql -X -v ON_ERROR_STOP=1 -At -F '|' -f infra/database/verification/school-auth14-18-production-postflight.sql)"
                  if [[ "$postflight_output" != *'|POSTFLIGHT_PASS_RELEASE_NOT_AUTHORIZED|f' ]]; then
                    echo 'AUTH-14..18 isolated postflight failed; migration is not admitted' >&2
                    exit 1
                  fi
                  echo 'AUTH-14..18 isolated postflight PASS (not production admission)'
                fi
                if [[ "${SCHOOL_NATIVE_AUTH:-0}" == 1 ]]; then
                  psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612050001_BASIC-25_office_student_pagination.sql
                fi
                psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612060001_BASIC-26_monthly_finance.sql
                psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-monthly-finance.sql
                # S05 admission QA runs ONLY in this disposable PostgreSQL 18 fixture.
                verify_s05_admission_phase() {
                  local expected="$1"
                  local actual
                  actual="$(psql -X -v ON_ERROR_STOP=1 -A -t -f infra/database/verification/school-s05-29-35-production-preflight.sql)" || return 1
                  if [[ "$actual" != *"|${expected}|f"* ]]; then
                    echo "S05 read-only admission preflight failed: expected ${expected}" >&2
                    return 1
                  fi
                  printf 'S05 read-only admission phase %s PASS (release authorization false)\n' "$expected"
                }
                verify_s05_repeat_admission_phase() {
                  local expected="$1" actual
                  actual="$(psql -X -v ON_ERROR_STOP=1 -A -t -f infra/database/verification/school-s05-29-37c-production-preflight.sql)" || return 1
                  if [[ "$actual" != *"|${expected}|f"* ]]; then
                    echo "S05 repeat-chain read-only admission preflight failed: expected ${expected}" >&2
                    return 1
                  fi
                  printf 'S05 repeated correction read-only preflight %s PASS (authorization false)\n' "$expected"
                }
                if [[ "${SCHOOL_S05_REPEAT_PREFLIGHT_QA:-0}" == 1 &&
                      ( "${SCHOOL_NATIVE_AUTH:-0}" != 1 || "${SCHOOL_S05_REPEAT_CANDIDATE:-0}" != 1 ) ]]; then
                  echo 'S05 repeat-chain preflight QA requires disposable native AUTH fixture' >&2
                  exit 2
                fi
                if [[ "${SCHOOL_S05_PROD_PREFLIGHT_QA:-0}" == 1 && "${SCHOOL_NATIVE_AUTH:-0}" != 1 ]]; then
                  echo 'S05 admission QA requires disposable native AUTH fixture' >&2
                  exit 2
                fi
                # Opt-in S06 admission assessment: read-only, synthetic fixture only.
                  verify_s06_admission_phase() {
                    local expected="$1"
                    local actual
                    actual="$(psql -X -v ON_ERROR_STOP=1 -A -t -f infra/database/verification/school-s06-01-02-production-preflight.sql)" || return 1
                    if [[ "$actual" != *"|${expected}|f"* ]]; then
                      echo "S06 read-only admission preflight failed: expected ${expected}" >&2
                      return 1
                    fi
                    if [[ "${SCHOOL_S06_SOURCE_COMPAT_QA:-0}" == 1 &&
                          "$expected" == BLOCKED_S05_INCOMPLETE ]]; then
                      local year_source_metrics published_years publishable_years source_row
                      # psql READ ONLY BEGIN/COMMIT can emit blank rows.
                      # Select the exact preflight assessment before reading
                      # positional aggregate-only columns.
                      source_row="$(grep '^school-s06-01-02-readonly-admission-v1|' <<< "$actual")"
                      # Synthetic QA includes deliberately ineligible
                      # multi-campus schools alongside one legitimate school.
                      year_source_metrics="$(awk -F '|' '{print $10 "|" $11 "|" $12 "|" $13 "|" $14 "|" $15 "|" $16}' <<< "$source_row")"
                      published_years="$(awk -F '|' '{print $10}' <<< "$source_row")"
                      publishable_years="$(awk -F '|' '{print $15}' <<< "$source_row")"
                      if [[ ! "$published_years" =~ ^[0-9]+$ ||
                            ! "$publishable_years" =~ ^[0-9]+$ ||
                            "$publishable_years" == 0 ]]; then
                        echo "S06 isolated published-year source has no eligible school: ${year_source_metrics}" >&2
                        return 1
                      fi
                      printf 'S06 isolated year-source eligible=%s/%s PASS\n' "$publishable_years" "$published_years"
                    fi
                    printf 'S06 read-only admission phase %s PASS (release authorization false)\n' "$expected"
                  }
                  if [[ "${SCHOOL_S06_PROD_PREFLIGHT_QA:-0}" == 1 &&
                        ( "${SCHOOL_S06_CANDIDATE:-0}" != 1 || "${SCHOOL_S06_AMENDMENT_CANDIDATE:-0}" != 1 ) ]]; then
                    echo 'S06 admission phase QA requires both isolated signed S06 candidate flags' >&2
                    exit 2
                  fi
                  # BASIC-27 requires native AUTH-18/BASIC-25; legacy fixtures remain compatible.
                if [[ "${SCHOOL_NATIVE_AUTH:-0}" == 1 ]]; then
                  psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612060002_BASIC-27_grade_subject_policy.sql
                  if [[ "${SCHOOL_S04_CANDIDATE:-0}" == 1 ]]; then
                    psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-grade-subjects.sql
                    psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-grade-subject-guards.sql
                  fi
                  psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612060003_BASIC-28_school_grading_policies.sql
                  # Dedicated source-pinned migration controller rehearsal, disposable Docker only.
                  # The Docker container has --network none, no published port, no persistent DB volume.
                  if [[ "${SCHOOL_REVIEWED_RELEASE_RUNNER_QA:-0}" == 1 ]]; then
                    if [[ "${SCHOOL_NATIVE_AUTH:-0}" != 1 ||
                          -n "${DATABASE_URL:-}" || -n "${SCHOOL_PRODUCTION_DATABASE_URL:-}" ]]; then
                      echo 'Reviewed migration runner QA requires isolated native AUTH and no external database URL' >&2
                      exit 2
                    fi
                    baseline_receipts="$(psql -X -Atqc 'SELECT count(*) FROM platform.schema_migration')"
                    # Resume safety: emulate a previously committed BASIC-29..31 release.
                    if [[ "${SCHOOL_REVIEWED_RELEASE_RESUME_QA:-0}" == 1 ]]; then
                      for replay_sql in \
                        infra/database/post-integration-migrations/202612060004_BASIC-29_exam_policy_binding.sql \
                        infra/database/post-integration-migrations/202612060005_BASIC-30_component_grade_preview.sql \
                        infra/database/post-integration-migrations/202612060006_BASIC-31_component_marks_commands.sql; do
                        psql -X -v ON_ERROR_STOP=1 --single-transaction -f "$replay_sql" >/dev/null
                      done
                      echo 'Isolated partial migration fixture BASIC-29..31 committed'
                    fi
                    export SCHOOL_PRODUCTION_DATABASE_URL=postgres SCHOOL_RELEASE_DB_WRITE=AUTHORIZED
                    node scripts/release-school-s05-s06.mjs --inspect "--expected-baseline-ledger=${baseline_receipts}"
                    node scripts/release-school-s05-s06.mjs --apply "--expected-head=$(git rev-parse HEAD)" "--expected-baseline-ledger=${baseline_receipts}"
                    node scripts/release-school-s05-s06.mjs --inspect "--expected-baseline-ledger=${baseline_receipts}"
                    # The reviewed controller exits before the ordinary end-of-setup
                    # credential test. Test its exact S05 runtime login now, including
                    # rejection of direct table privileges and broad role membership.
                    bash tests/integration/verify-production-runtime-credential.sh
                    # Native Owner MFA-optional S05 acceptance, disposable fixture only.
                    if [[ "${SCHOOL_S05_OWNER_MFA_QA:-0}" == 1 ]]; then
                      psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-s05-native-owner-optional-mfa.sql
                      # Negative assurance-downgrade fixture runs only against the
                      # disposable isolated PG container and rolls back entirely.
                      psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-s05-marks-optional-mfa-assurance-drift.sql
                      if [[ "${SCHOOL_S05_OWNER_FULL_E2E_QA:-0}" == 1 ]]; then
                        psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-s05-original-native-owner-full-e2e.sql
                      fi
                    fi
                    echo 'S05-only reviewed release controller isolated 11/11 migration rehearsal PASS'
                    if [[ "${SCHOOL_S05_OWNER_HTTP_QA:-0}" == 1 ]]; then
                      # S05 schema exists only after the exact reviewed controller
                      # finishes. Use the same disposable PostgreSQL socket and real
                      # Worker/Chromium Native login route for owner publication QA.
                      npx vitest run --maxWorkers=1 --config tests/basic-v1/vitest.http.config.ts
                      echo 'S05 original Native Owner signed Worker HTTP publication QA PASS'
                    fi
                    # S06 must be separately authorized, even in disposable QA.
                    if [[ "${SCHOOL_REVIEWED_RELEASE_S06_QA:-0}" == 1 ]]; then
                      SCHOOL_S06_RELEASE_DB_WRITE=AUTHORIZED \
                        node scripts/release-school-s05-s06.mjs --apply --release-scope=s05-s06 \
                          "--expected-head=$(git rev-parse HEAD)" "--expected-baseline-ledger=${baseline_receipts}"
                      node scripts/release-school-s05-s06.mjs --inspect "--expected-baseline-ledger=${baseline_receipts}"
                      # S06 adds two signed runtime functions. A successful 13/13
                      # receipt alone does not prove the restrictive login still
                      # passes the deployed credential gate after coactivation.
                      bash tests/integration/verify-production-runtime-credential.sh
                      echo 'S05 then separately authorized S06 isolated 13/13 migration and runtime credential rehearsal PASS'
                    fi
                    exit 0
                  fi
                  if [[ "${SCHOOL_S05_PROD_PREFLIGHT_QA:-0}" == 1 ]]; then
                    verify_s05_admission_phase BLOCKED_S05_NOT_APPLIED
                  fi
                  if [[ "${SCHOOL_S05_REPEAT_PREFLIGHT_QA:-0}" == 1 ]]; then
                    verify_s05_repeat_admission_phase BLOCKED_S05_NOT_APPLIED
                  fi
                  if [[ "${SCHOOL_S06_PROD_PREFLIGHT_QA:-0}" == 1 ]]; then
                    verify_s06_admission_phase BLOCKED_S05_INCOMPLETE
                  fi
                  if [[ "${SCHOOL_S05_CANDIDATE:-0}" == 1 ]]; then
                    psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-school-grading-policy.sql
                  fi
                  psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612060004_BASIC-29_exam_policy_binding.sql
                  if [[ "${SCHOOL_S05_PROD_PREFLIGHT_QA:-0}" == 1 ]]; then
                    verify_s05_admission_phase BLOCKED_S05_PARTIAL_CHAIN
                  fi
                  if [[ "${SCHOOL_S05_BINDING_CANDIDATE:-0}" == 1 ]]; then
                    psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-exam-grading-policy.sql
                  fi
                  psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612060005_BASIC-30_component_grade_preview.sql
                  if [[ "${SCHOOL_S05_COMPONENT_CANDIDATE:-0}" == 1 ]]; then
                    psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-component-grade-preview.sql
                  fi
                  psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612060006_BASIC-31_component_marks_commands.sql
                  if [[ "${SCHOOL_S05_PROD_PREFLIGHT_QA:-0}" == 1 ]]; then
                    verify_s05_admission_phase BLOCKED_S05_PARTIAL_CHAIN
                  fi
                  if [[ "${SCHOOL_S05_WRITER_CANDIDATE:-0}" == 1 ]]; then
                    psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-component-marks-writer.sql
                  fi
                  psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612060007_BASIC-32_frozen_gpa_preview.sql
                  if [[ "${SCHOOL_S05_GPA_CANDIDATE:-0}" == 1 ]]; then
                    psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-frozen-gpa-preview.sql
                  fi
                  psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612060008_BASIC-33_atomic_component_publication.sql
                  if [[ "${SCHOOL_S05_PUBLICATION_CANDIDATE:-0}" == 1 ]]; then
                    psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-component-publication.sql
                  fi
                  psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612070001_BASIC-34_component_correction_request.sql
                  if [[ "${SCHOOL_S05_CORRECTION_CANDIDATE:-0}" == 1 ]]; then
                    psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-component-correction-request.sql
                  fi
                  psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612070002_BASIC-35_component_correction_decision.sql
                  if [[ "${SCHOOL_S05_PROD_PREFLIGHT_QA:-0}" == 1 ]]; then
                    verify_s05_admission_phase S05_SCHEMA_COMPLETE_RELEASE_NOT_AUTHORIZED
                    # Synthetic database privilege drift only, never run on live school data.
                    psql -X -v ON_ERROR_STOP=1 -c 'GRANT SELECT ON academics.basic_exam_component_correction_decision TO PUBLIC' >/dev/null
                    verify_s05_admission_phase BLOCKED_RECEIPT_ORDER_OR_CATALOG_DRIFT
                    psql -X -v ON_ERROR_STOP=1 -c 'REVOKE SELECT ON academics.basic_exam_component_correction_decision FROM PUBLIC' >/dev/null
                    psql -X -v ON_ERROR_STOP=1 -c 'GRANT EXECUTE ON FUNCTION platform.basic_exam_component_marks(uuid,text,jsonb,text) TO PUBLIC' >/dev/null
                    verify_s05_admission_phase BLOCKED_RECEIPT_ORDER_OR_CATALOG_DRIFT
                    psql -X -v ON_ERROR_STOP=1 -c 'REVOKE EXECUTE ON FUNCTION platform.basic_exam_component_marks(uuid,text,jsonb,text) FROM PUBLIC' >/dev/null
                    verify_s05_admission_phase S05_SCHEMA_COMPLETE_RELEASE_NOT_AUTHORIZED
                    psql -X -v ON_ERROR_STOP=1 -c 'ALTER TABLE academics.basic_exam_component_correction_decision DISABLE TRIGGER basic_component_decision_append_only' >/dev/null
                    verify_s05_admission_phase BLOCKED_RECEIPT_ORDER_OR_CATALOG_DRIFT
                    psql -X -v ON_ERROR_STOP=1 -c 'ALTER TABLE academics.basic_exam_component_correction_decision ENABLE TRIGGER basic_component_decision_append_only' >/dev/null
                    verify_s05_admission_phase S05_SCHEMA_COMPLETE_RELEASE_NOT_AUTHORIZED
                  fi
                  if [[ "${SCHOOL_S05_RELEASE_E2E_CANDIDATE:-0}" == 1 ]]; then
                    psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-component-release-e2e.sql
                    psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-component-correction-accepted.sql
                    psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-component-correction-decision.sql
                  fi
                  if [[ "${SCHOOL_S05_FAMILY_CANDIDATE:-0}" == 1 ]]; then
                    psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612070003_BASIC-36_family_published_exam_reports.sql
                    psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-family-published-reports.sql
                    psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-family-published-reports-positive.sql
                  fi
                  if [[ "${SCHOOL_S05_REVISION_SOURCE_CANDIDATE:-0}" == 1 ]]; then
                    if [[ "${SCHOOL_S05_RELEASE_E2E_CANDIDATE:-0}" != 1 || "${SCHOOL_S05_FAMILY_CANDIDATE:-0}" != 1 ]]; then
                      echo 'BASIC-37A requires signed BASIC-35 E2E and BASIC-36 admitted in the isolated fixture' >&2
                      exit 2
                    fi
                    psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612070004_BASIC-37A_effective_correction_source.sql
                    psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-component-effective-source.sql
                  fi
                  if [[ "${SCHOOL_S05_PROVENANCE_CANDIDATE:-0}" == 1 ]]; then
                    if [[ "${SCHOOL_S05_REVISION_SOURCE_CANDIDATE:-0}" != 1 || "${SCHOOL_S05_RELEASE_E2E_CANDIDATE:-0}" != 1 ]]; then
                      echo 'BASIC-37B requires verified BASIC-37A and signed correction E2E' >&2
                      exit 2
                    fi
                    psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612070005_BASIC-37B_correction_source_provenance.sql
                    psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-correction-source-provenance.sql
                  fi
                  if [[ "${SCHOOL_S06_PROD_PREFLIGHT_QA:-0}" == 1 ]]; then
                    verify_s06_admission_phase S06_01_SCHEMA_ELIGIBLE_RELEASE_NOT_AUTHORIZED
                  fi
                  if [[ "${SCHOOL_S05_REPEAT_CANDIDATE:-0}" == 1 ]]; then
                    if [[ "${SCHOOL_S05_PROVENANCE_CANDIDATE:-0}" != 1 || "${SCHOOL_S05_RELEASE_E2E_CANDIDATE:-0}" != 1 ]]; then
                      echo 'BASIC-37C requires signed BASIC-35 E2E and BASIC-37B provenance' >&2
                      exit 2
                    fi
                    psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612070006_BASIC-37C_atomic_repeat_correction.sql
                    psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-repeat-correction-e2e.sql
                    if [[ "${SCHOOL_S05_REPEAT_PREFLIGHT_QA:-0}" == 1 ]]; then
                      verify_s05_repeat_admission_phase S05_REPEAT_SCHEMA_COMPLETE_RELEASE_NOT_AUTHORIZED
                      # All following privilege/trigger mutations are disposable PG QA only.
                      psql -X -v ON_ERROR_STOP=1 -c 'ALTER TABLE academics.basic_exam_component_correction_link DISABLE TRIGGER aa_component_link_source_capture' >/dev/null
                      verify_s05_repeat_admission_phase BLOCKED_S05_REVISION_SECURITY_DRIFT
                      psql -X -v ON_ERROR_STOP=1 -c 'ALTER TABLE academics.basic_exam_component_correction_link ENABLE TRIGGER aa_component_link_source_capture' >/dev/null
                      verify_s05_repeat_admission_phase S05_REPEAT_SCHEMA_COMPLETE_RELEASE_NOT_AUTHORIZED
                      psql -X -v ON_ERROR_STOP=1 -c 'GRANT EXECUTE ON FUNCTION academics.basic_exam_component_effective_source(uuid,uuid,uuid,uuid,text) TO PUBLIC' >/dev/null
                      verify_s05_repeat_admission_phase BLOCKED_S05_REVISION_SECURITY_DRIFT
                      psql -X -v ON_ERROR_STOP=1 -c 'REVOKE EXECUTE ON FUNCTION academics.basic_exam_component_effective_source(uuid,uuid,uuid,uuid,text) FROM PUBLIC' >/dev/null
                      verify_s05_repeat_admission_phase S05_REPEAT_SCHEMA_COMPLETE_RELEASE_NOT_AUTHORIZED
                    fi
                  fi
                  # S06-01 must be applied after the full S05 migration chain.
                  # Candidate-only fixture: never auto-apply to Production.
                  if [[ "${SCHOOL_S06_CANDIDATE:-0}" == 1 ]]; then
                    psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612070001_S06-01_school_instructional_calendar.sql
                    psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-basic-instructional-calendar.sql
                    if [[ "${SCHOOL_S06_PROD_PREFLIGHT_QA:-0}" == 1 ]]; then
                      verify_s06_admission_phase S06_02_SCHEMA_ELIGIBLE_RELEASE_NOT_AUTHORIZED
                    fi
                    if [[ "${SCHOOL_S06_AMENDMENT_CANDIDATE:-0}" == 1 ]]; then
                      psql -X -v ON_ERROR_STOP=1 --single-transaction -f infra/database/post-integration-migrations/202612070002_S06-02_calendar_amendments.sql
                      psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-s06-calendar-amendments.sql
                      # Real native AAL1 Owner exception, still scoped to their own school.
                      psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-s06-native-owner-optional-mfa.sql
                      if [[ "${SCHOOL_S05_PROD_PREFLIGHT_QA:-0}" == 1 ]]; then
                        verify_s05_admission_phase S05_WITH_S06_SCHEMA_APPLIED_NOT_AUTHORIZED
                      fi
                      if [[ "${SCHOOL_S06_PROD_PREFLIGHT_QA:-0}" == 1 ]]; then
                        verify_s06_admission_phase S06_02_APPLIED_NEEDS_LIVE_POSTFLIGHT
                        # Negative ACL drift test against disposable PostgreSQL only.
                        psql -X -v ON_ERROR_STOP=1 -c 'GRANT EXECUTE ON FUNCTION platform.basic_school_calendar_amendment(uuid,text,jsonb,text) TO PUBLIC' >/dev/null
                        verify_s06_admission_phase BLOCKED_PARTIAL_APPLY_OR_CATALOG_DRIFT
                        psql -X -v ON_ERROR_STOP=1 -c 'REVOKE EXECUTE ON FUNCTION platform.basic_school_calendar_amendment(uuid,text,jsonb,text) FROM PUBLIC' >/dev/null
                        verify_s06_admission_phase S06_02_APPLIED_NEEDS_LIVE_POSTFLIGHT
                      fi
                    fi
                  elif [[ "${SCHOOL_S06_AMENDMENT_CANDIDATE:-0}" == 1 ]]; then
                    echo 'S06-02 requires verified S06-01 signed calendar publication' >&2
                    exit 2
                  fi
                fi
                bash tests/integration/verify-production-runtime-credential.sh
                if [[ "${SCHOOL_BASIC_V1_RECOVERY:-0}" == 1 ]]; then
                  bash tests/integration/verify-basic-v1-populated-recovery.sh
                fi
                if [[ "${SCHOOL_BASIC_V1_HTTP:-0}" == 1 ]]; then
                  # Keep signed HTTP assertions inside the host's bounded native-thread budget.
                  npx vitest run --maxWorkers=1 --config tests/basic-v1/vitest.http.config.ts
                fi
                # Dedicated committed S07-07 recovery uses a second isolated
                # restore run after the older HTTP/finance checks complete.
                if [[ "${SCHOOL_S07_SIGNED_REVIEW_QA:-0}" == 1 ]]; then
                  psql -X -v ON_ERROR_STOP=1 -v s07_commit_recovery=1 -f tests/integration/verify-s07-signed-review-consumption.sql
                  python3 tests/integration/verify-s07-signed-review-race.py
                  node tests/integration/verify-s07-consumption-bridge.mjs
                  SCHOOL_S07_SIGNED_REVIEW_RESTORE=1 bash tests/integration/verify-basic-v1-populated-recovery.sh
                fi
                # Optional destructive synthetic race runs only after canonical recovery checks.
                if [[ "${SCHOOL_S05_REPEAT_CONCURRENCY_QA:-0}" == 1 ]]; then
                  [[ "${SCHOOL_S05_REPEAT_CANDIDATE:-0}" == 1 ]] || { echo 'Race requires BASIC-37C fixtures' >&2; exit 2; }
                  python3 tests/integration/verify-basic-repeat-correction-concurrency.py
                fi
                # S12 only adds fixture records AFTER existing canonical QA; no
                # new migration, role or production writer. Never run against live DB.
                if [[ "${SCHOOL_S12_PG_CANDIDATE:-0}" == 1 ]]; then
                  psql -X -v ON_ERROR_STOP=1 -f tests/integration/verify-s12-school-tracks-postgresql.sql
                fi
              fi
            fi
          fi
        fi
      fi
    fi
    ;;
  mobile)
    npm run verify:mobile-migrations
    ;;
  security)
    npm run verify:auth-migrations
    bash tests/integration/verify-production-runtime.sh
    bash tests/integration/verify-production-operator-work-queue.sh
    npm run verify:projection-recovery
    npm run verify:security-definer-hygiene
    bash tests/integration/verify-production-runtime-credential.sh
    bash tests/integration/verify-production-projection-worker-credential.sh
    ;;
  persona)
    npm run verify:auth-migrations
    npm run verify:persona-e2e
    ;;
  all)
    npm run verify:database-recovery
    PROD08_RECOVERY_EPHEMERAL=1 npm run verify:prod08-recovery
    ;;
  *) echo 'Usage: verify-basic-v1-local-postgres.sh [recovery|prod08|admissions|office|cash|fees|attendance|cards|exams|setup|persona|mobile|security|all]' >&2; exit 2 ;;
esac
