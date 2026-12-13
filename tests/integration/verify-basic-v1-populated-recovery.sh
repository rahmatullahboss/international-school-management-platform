#!/usr/bin/env bash
# Only invoked by the network-isolated PG18 harness after populated Basic V1 migrations.
set -euo pipefail
umask 077
: "${SCHOOL_V1_PG_CONTAINER:?run through isolated Basic V1 harness}"
: "${SCHOOL_V1_PG_ROOT:?run through isolated Basic V1 harness}"
: "${TMPDIR:?run through isolated Basic V1 harness}"
case "$SCHOOL_V1_PG_CONTAINER" in school-v1-pg18-*) ;; *) echo 'Unsafe source' >&2; exit 1;; esac
source_container="$SCHOOL_V1_PG_CONTAINER"
target_container="$source_container-restore"
dump="$TMPDIR/basic-v1-populated.dump"
roles="$TMPDIR/basic-v1-roles.sql"
started=0
cleanup(){ if [[ "$started" == 1 ]]; then docker stop "$target_container" >/dev/null; fi; }
trap cleanup EXIT
# The source is synthetic and disposable. Preserve roles and ACLs but never passwords.
pg_dump --format=custom --file="$dump" --dbname=postgres
test -s "$dump"
dump_sha="$(sha256sum "$dump" | awk '{print $1}')"
docker exec "$source_container" pg_dumpall -U postgres --roles-only --no-role-passwords | sed '/^CREATE ROLE postgres;$/d' > "$roles"
test -s "$roles"
docker run --pull never --rm --detach --name "$target_container" --network none \
 --tmpfs /var/lib/postgresql --mount "type=bind,source=$SCHOOL_V1_PG_ROOT,target=$SCHOOL_V1_PG_ROOT,readonly" \
 --mount "type=bind,source=$TMPDIR,target=$TMPDIR" \
 --env POSTGRES_HOST_AUTH_METHOD=trust "${SCHOOL_V1_PG_IMAGE:-postgres:18}" >/dev/null
started=1
for attempt in {1..60}; do
 if docker exec "$target_container" pg_isready -U postgres -h 127.0.0.1 -d postgres >/dev/null 2>&1; then break; fi
 if [[ "$attempt" == 60 ]]; then echo 'Isolated restore target not ready' >&2;exit 1;fi
 sleep 1
done
target_psql(){ docker exec -i --workdir "$SCHOOL_V1_PG_ROOT" "$target_container" psql -U postgres -X -v ON_ERROR_STOP=1 "$@"; }
target_psql -d postgres -f "$roles" >/dev/null
fingerprint(){
 local instance="$1" database="$2"
 docker exec -i --workdir "$SCHOOL_V1_PG_ROOT" "$instance" psql -U postgres -X -qAt -v ON_ERROR_STOP=1 -d "$database" -f tests/integration/basic-v1-recovery-fingerprint.sql | sha256sum | awk '{print $1}'
}
source_sha="$(fingerprint "$source_container" postgres)"
restore_once(){
 target_psql -d postgres -c 'CREATE DATABASE basic_v1_restored;' >/dev/null
 docker exec -i "$target_container" pg_restore -U postgres --exit-on-error --dbname=basic_v1_restored "$dump" >/dev/null
 local restored_sha
 restored_sha="$(fingerprint "$target_container" basic_v1_restored)"
 [[ "$restored_sha" == "$source_sha" ]] || { echo "Recovery fingerprint differs: source=$source_sha restored=$restored_sha" >&2;exit 1; }
 # The dedicated S07-07 restore runs after the signed browser suite, which
 # intentionally adds other fixtures. The original pre-browser recovery
 # still enforces every fixed legacy count; this second recovery verifies
 # the entire later source fingerprint and the committed review contract.
 if [[ "${SCHOOL_S07_SIGNED_REVIEW_RESTORE:-0}" == 1 ]]; then
   SCHOOL_V1_PG_CONTAINER="$target_container" PGDATABASE=basic_v1_restored bash tests/integration/verify-production-runtime-credential.sh >/dev/null
   target_psql -d basic_v1_restored -f tests/integration/verify-s07-signed-review-restore-postflight.sql
   target_psql -d basic_v1_restored -f tests/integration/verify-s07-http-release-postflight.sql >/dev/null
   return
 fi
 local expected_basic_receipts=25 # Legacy mode skips native-only BASIC-25 and BASIC-27.
 if [[ "${SCHOOL_NATIVE_AUTH:-0}" == 1 ]]; then
  expected_basic_receipts=35 # Native AUTH-18 includes BASIC-25 and BASIC-27 through BASIC-35.
   if [[ "${SCHOOL_S05_FAMILY_CANDIDATE:-0}" == 1 ]]; then
    expected_basic_receipts=36
     if [[ "${SCHOOL_S05_REVISION_SOURCE_CANDIDATE:-0}" == 1 ]]; then
      expected_basic_receipts=37
      if [[ "${SCHOOL_S05_PROVENANCE_CANDIDATE:-0}" == 1 ]]; then
       expected_basic_receipts=38
        if [[ "${SCHOOL_S05_REPEAT_CANDIDATE:-0}" == 1 ]]; then
         expected_basic_receipts=39
        fi
      fi
     fi
   fi
 fi
 target_psql -d basic_v1_restored -v expected_basic_receipts="$expected_basic_receipts" <<'SQL' >/dev/null
SELECT set_config('school.expected_basic_receipts', :'expected_basic_receipts', false);
DO $contract$ BEGIN
 IF (SELECT count(*) FROM platform.schema_migration WHERE stream_id LIKE 'BASIC-%')<>current_setting('school.expected_basic_receipts')::int THEN RAISE EXCEPTION 'BASIC migration receipts'; END IF;
 IF current_setting('school.expected_basic_receipts')::int>=35 AND NOT EXISTS (SELECT 1 FROM platform.schema_migration WHERE stream_id='BASIC-25') THEN RAISE EXCEPTION 'BASIC-25 pagination receipt missing'; END IF;
  IF current_setting('school.expected_basic_receipts')::int>=35 AND NOT EXISTS (SELECT 1 FROM platform.schema_migration WHERE stream_id='BASIC-27') THEN RAISE EXCEPTION 'BASIC-27 grade-subject receipt missing'; END IF;
 IF current_setting('school.expected_basic_receipts')::int>=35 AND NOT EXISTS(SELECT 1 FROM platform.schema_migration WHERE stream_id='BASIC-28') THEN RAISE EXCEPTION 'BASIC-28 grading policy receipt missing'; END IF;
  IF current_setting('school.expected_basic_receipts')::int>=35 AND NOT EXISTS(SELECT 1 FROM platform.schema_migration WHERE stream_id='BASIC-29') THEN RAISE EXCEPTION 'BASIC-29 exam policy binding receipt missing'; END IF;
  IF current_setting('school.expected_basic_receipts')::int>=35 AND NOT EXISTS(SELECT 1 FROM platform.schema_migration WHERE stream_id='BASIC-30') THEN RAISE EXCEPTION 'BASIC-30 component preview receipt missing'; END IF;
  IF current_setting('school.expected_basic_receipts')::int>=35 AND NOT EXISTS(SELECT 1 FROM platform.schema_migration WHERE stream_id='BASIC-31') THEN RAISE EXCEPTION 'BASIC-31 component writer receipt missing'; END IF;
  IF current_setting('school.expected_basic_receipts')::int>=35 AND NOT EXISTS(SELECT 1 FROM platform.schema_migration WHERE stream_id='BASIC-32') THEN RAISE EXCEPTION 'BASIC-32 frozen GPA receipt missing'; END IF;
  IF current_setting('school.expected_basic_receipts')::int>=35 AND NOT EXISTS(SELECT 1 FROM platform.schema_migration WHERE stream_id='BASIC-33') THEN RAISE EXCEPTION 'BASIC-33 atomic publication receipt missing'; END IF;
  IF current_setting('school.expected_basic_receipts')::int>=35 AND NOT EXISTS(SELECT 1 FROM platform.schema_migration WHERE stream_id='BASIC-34') THEN RAISE EXCEPTION 'BASIC-34 correction request receipt missing'; END IF;
   IF current_setting('school.expected_basic_receipts')::int>=35 AND NOT EXISTS(SELECT 1 FROM platform.schema_migration WHERE stream_id='BASIC-35') THEN RAISE EXCEPTION 'BASIC-35 correction decision receipt missing'; END IF;
   IF current_setting('school.expected_basic_receipts')::int>=36 AND NOT EXISTS(SELECT 1 FROM platform.schema_migration WHERE stream_id='BASIC-36') THEN RAISE EXCEPTION 'BASIC-36 family published reports receipt missing'; END IF;
   IF current_setting('school.expected_basic_receipts')::int>=37 AND NOT EXISTS(SELECT 1 FROM platform.schema_migration WHERE stream_id='BASIC-37A') THEN RAISE EXCEPTION 'BASIC-37A effective correction source receipt missing'; END IF;
   IF current_setting('school.expected_basic_receipts')::int>=38 AND NOT EXISTS(SELECT 1 FROM platform.schema_migration WHERE stream_id='BASIC-37B') THEN RAISE EXCEPTION 'BASIC-37B correction source provenance receipt missing'; END IF;
   IF current_setting('school.expected_basic_receipts')::int=39 AND NOT EXISTS(SELECT 1 FROM platform.schema_migration WHERE stream_id='BASIC-37C') THEN RAISE EXCEPTION 'BASIC-37C atomic repeat correction receipt missing'; END IF;
  IF (SELECT count(*) FROM integration_core.basic_private_image)<>2 OR (SELECT count(*) FROM academics.basic_exam_candidate x JOIN academics.basic_exam e USING(tenant_id,exam_id) WHERE e.tenant_id='95000000-0000-4000-8000-000000000001' AND e.title='বার্ষিক পরীক্ষা')<>3 OR (SELECT count(*) FROM academics.basic_exam_question WHERE finalized_by IS NOT NULL)<>1 THEN RAISE EXCEPTION 'Populated print/photo recovery'; END IF;
 IF (SELECT count(*) FROM attendance.attendance_amendment)<>1 THEN RAISE EXCEPTION 'Attendance correction recovery'; END IF;
 IF has_table_privilege('app_production_runtime','integration_core.basic_private_image','SELECT') OR has_table_privilege('app_production_runtime','academics.basic_exam_question','SELECT') THEN RAISE EXCEPTION 'Private ACL recovery'; END IF;
 IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE (n.nspname,c.relname) IN(('integration_core','basic_private_image'),('academics','basic_exam'),('academics','basic_exam_subject'),('academics','basic_exam_candidate'),('academics','basic_exam_question'),('student_lifecycle','basic_section_placement')) AND NOT(c.relrowsecurity AND c.relforcerowsecurity)) THEN RAISE EXCEPTION 'RLS recovery'; END IF;
END $contract$;
SQL
 SCHOOL_V1_PG_CONTAINER="$target_container" PGDATABASE=basic_v1_restored bash tests/integration/verify-production-runtime-credential.sh >/dev/null
 if [[ "${SCHOOL_S07_RECOVERY_QA:-0}" == 1 ]]; then
   target_psql -d basic_v1_restored -f tests/integration/verify-s07-recurring-restore-postflight.sql >/dev/null
   if [[ "${SCHOOL_S07_RELEASE_SHAPE_QA:-0}" == 1 ]]; then
     target_psql -d basic_v1_restored -f tests/integration/verify-s07-release-shape-postflight.sql >/dev/null
   fi
   if [[ "${SCHOOL_S07_TENANT_RELEASE_QA:-0}" == 1 ]]; then
     target_psql -d basic_v1_restored -f tests/integration/verify-s07-tenant-release-restore-postflight.sql >/dev/null
   fi
   if [[ "${SCHOOL_S07_ATOMIC_GATE_QA:-0}" == 1 ]]; then
     target_psql -d basic_v1_restored -f tests/integration/verify-s07-atomic-restore-postflight.sql >/dev/null
   fi
   if [[ "${SCHOOL_S07_HTTP_ACTIVATION_QA:-0}" == 1 ]]; then
     target_psql -d basic_v1_restored -f tests/integration/verify-s07-http-release-postflight.sql >/dev/null
   fi
   if [[ "${SCHOOL_S07_TERMLY_QA:-0}" == 1 ]]; then
     target_psql -d basic_v1_restored -f tests/integration/verify-s07-termly-restore-postflight.sql >/dev/null
   fi
   echo 'S07 restored fee, ledger, service-range, provenance and role ACL PASS'
 fi
}
restore_once
target_psql -d basic_v1_restored -c "UPDATE platform.tenant SET display_name='RESTORE-ONLY-DRIFT' WHERE tenant_id='99300000-0000-4000-8000-000000000001';" >/dev/null
[[ "$(fingerprint "$target_container" basic_v1_restored)" != "$source_sha" ]] || { echo 'Restore-only drift undetected' >&2;exit 1; }
[[ "$(fingerprint "$source_container" postgres)" == "$source_sha" ]] || { echo 'Source changed during drift' >&2;exit 1; }
target_psql -d postgres -c 'DROP DATABASE basic_v1_restored;' >/dev/null
restore_once
[[ "$(fingerprint "$source_container" postgres)" == "$source_sha" ]]
echo "Populated Basic V1 ${SCHOOL_V1_PG_IMAGE:-postgres:18} separate-instance cold restore, all-table/ACL/RLS/role parity and second restore rollback PASS. dump_sha256=$dump_sha fingerprint=$source_sha"
