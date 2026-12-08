-- School S06-01/S06-02 Production admission preflight — strictly READ ONLY.
-- Counts and catalog flags only; no student/staff rows, no migration, no approval.
-- Copy to authorized project and run via psql -X -v ON_ERROR_STOP=1 -f ...
BEGIN TRANSACTION READ ONLY;
SET LOCAL statement_timeout = '8s';

WITH expected_s05(stream_id,migration_id) AS (
 VALUES
 ('BASIC-29','202612060004_BASIC-29_exam_policy_binding'),
 ('BASIC-30','202612060005_BASIC-30_component_grade_preview'),
 ('BASIC-31','202612060006_BASIC-31_component_marks_commands'),
 ('BASIC-32','202612060007_BASIC-32_frozen_gpa_preview'),
 ('BASIC-33','202612060008_BASIC-33_atomic_component_publication'),
 ('BASIC-34','202612070001_BASIC-34_component_correction_request'),
 ('BASIC-35','202612070002_BASIC-35_component_correction_decision')
), s05 AS (
 SELECT count(*) FILTER(WHERE m.migration_id=e.migration_id)::int AS applied,
        coalesce(jsonb_agg(e.stream_id ORDER BY e.stream_id)
          FILTER(WHERE m.migration_id IS NULL),'[]'::jsonb) AS missing
 FROM expected_s05 e
 LEFT JOIN platform.schema_migration m
   ON m.stream_id=e.stream_id AND m.migration_id=e.migration_id
), receipts AS (
 SELECT
  (SELECT count(*) FROM platform.schema_migration) AS total,
  (SELECT count(*) FROM platform.schema_migration m
   JOIN expected_s05 e ON m.stream_id=e.stream_id
   WHERE m.migration_id<>e.migration_id) AS mismatched_s05,
  EXISTS(SELECT 1 FROM platform.schema_migration
    WHERE stream_id='S06-01'
      AND migration_id='202612070001_S06-01_school_instructional_calendar') AS s06_01,
  EXISTS(SELECT 1 FROM platform.schema_migration
    WHERE stream_id='S06-02'
      AND migration_id='202612070002_S06-02_calendar_amendments') AS s06_02,
  (SELECT count(*) FROM platform.schema_migration
    WHERE stream_id IN ('S06-01','S06-02')
    AND migration_id NOT IN ('202612070001_S06-01_school_instructional_calendar',
      '202612070002_S06-02_calendar_amendments')) AS unexpected_s06
), catalog AS (
 SELECT
 current_setting('server_version') AS postgres_version,
 (SELECT count(*) FROM academics.instructional_calendar) AS original_calendars,
 (SELECT count(*) FROM academics.calendar_day) AS original_days,
 (SELECT count(*) FROM academics.academic_year WHERE publication_state='published') AS published_academic_years,
 (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class
   WHERE oid=to_regclass('academics.instructional_calendar')) AS original_force_rls,
 EXISTS(SELECT 1 FROM information_schema.columns
   WHERE table_schema='academics' AND table_name='instructional_calendar'
   AND column_name='weekend_days') AS s06_weekend_column,
 EXISTS(SELECT 1 FROM pg_trigger
   WHERE tgrelid=to_regclass('academics.calendar_day')
   AND tgname='published_calendar_days_immutable' AND NOT tgisinternal) AS s06_original_day_guard,
 to_regprocedure('platform.basic_school_instructional_calendar(uuid,text,jsonb,text)') IS NOT NULL AS signed_publish,
 EXISTS(SELECT 1 FROM pg_proc f
   WHERE f.oid=to_regprocedure('platform.basic_school_instructional_calendar(uuid,text,jsonb,text)')
   AND f.prosecdef AND EXISTS(SELECT 1 FROM unnest(coalesce(f.proconfig,ARRAY[]::text[])) opt
     WHERE opt LIKE 'search_path=pg_catalog%')) AS publish_fixed_search_path,
 coalesce(has_function_privilege('app_production_runtime',
   to_regprocedure('platform.basic_school_instructional_calendar(uuid,text,jsonb,text)'),'EXECUTE'),false) AS publish_runtime_exec,
 CASE WHEN EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN
   coalesce(has_function_privilege('anon',
     to_regprocedure('platform.basic_school_instructional_calendar(uuid,text,jsonb,text)'),'EXECUTE'),false)
   ELSE false END AS publish_anon_exec,
 CASE WHEN EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
   coalesce(has_function_privilege('authenticated',
     to_regprocedure('platform.basic_school_instructional_calendar(uuid,text,jsonb,text)'),'EXECUTE'),false)
   ELSE false END AS publish_authenticated_exec,
 EXISTS(SELECT 1 FROM pg_proc f
   CROSS JOIN LATERAL aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) grant_acl
   WHERE f.oid=to_regprocedure('platform.basic_school_instructional_calendar(uuid,text,jsonb,text)')
     AND grant_acl.grantee=0 AND grant_acl.privilege_type='EXECUTE') AS publish_public_exec,
 to_regclass('academics.instructional_calendar_revision') IS NOT NULL AS revision_table,
 to_regclass('academics.instructional_calendar_revision_day') IS NOT NULL AS revision_day_table,
 to_regprocedure('platform.basic_school_calendar_amendment(uuid,text,jsonb,text)') IS NOT NULL AS signed_amend,
 EXISTS(SELECT 1 FROM pg_proc f
   WHERE f.oid=to_regprocedure('platform.basic_school_calendar_amendment(uuid,text,jsonb,text)')
   AND f.prosecdef AND EXISTS(SELECT 1 FROM unnest(coalesce(f.proconfig,ARRAY[]::text[])) opt
     WHERE opt LIKE 'search_path=pg_catalog%')) AS amend_fixed_search_path,
 coalesce(has_function_privilege('app_production_runtime',
   to_regprocedure('platform.basic_school_calendar_amendment(uuid,text,jsonb,text)'),'EXECUTE'),false) AS amend_runtime_exec,
 CASE WHEN EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN
   coalesce(has_function_privilege('anon',
     to_regprocedure('platform.basic_school_calendar_amendment(uuid,text,jsonb,text)'),'EXECUTE'),false)
   ELSE false END AS amend_anon_exec,
 CASE WHEN EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
   coalesce(has_function_privilege('authenticated',
     to_regprocedure('platform.basic_school_calendar_amendment(uuid,text,jsonb,text)'),'EXECUTE'),false)
   ELSE false END AS amend_authenticated_exec,
 EXISTS(SELECT 1 FROM pg_proc f
   CROSS JOIN LATERAL aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) grant_acl
   WHERE f.oid=to_regprocedure('platform.basic_school_calendar_amendment(uuid,text,jsonb,text)')
     AND grant_acl.grantee=0 AND grant_acl.privilege_type='EXECUTE') AS amend_public_exec,
 EXISTS(SELECT 1 FROM pg_trigger
   WHERE tgrelid=to_regclass('academics.instructional_calendar_revision')
   AND tgname='immutable_calendar_revision' AND NOT tgisinternal AND tgenabled='O') AS amendment_parent_guard,
 EXISTS(SELECT 1 FROM pg_trigger
   WHERE tgrelid=to_regclass('academics.instructional_calendar_revision_day')
   AND tgname='immutable_calendar_revision_day' AND NOT tgisinternal AND tgenabled='O') AS amendment_day_guard,
 EXISTS(SELECT 1 FROM pg_constraint
   WHERE conrelid=to_regclass('platform.operator_domain_command_receipt')
     AND conname='operator_domain_command_receipt_command_type_check'
     AND pg_get_constraintdef(oid) LIKE '%academics.calendar.publish%') AS publish_receipt_allowed,
 EXISTS(SELECT 1 FROM pg_constraint
   WHERE conrelid=to_regclass('platform.operator_domain_command_receipt')
     AND conname='operator_domain_command_receipt_command_type_check'
     AND pg_get_constraintdef(oid) LIKE '%academics.calendar.amend%') AS amend_receipt_allowed,
 (SELECT count(*) FROM pg_proc f JOIN pg_namespace n ON n.oid=f.pronamespace
   WHERE f.prosecdef AND n.nspname NOT IN ('pg_catalog','information_schema','pg_toast','public')
   AND has_function_privilege('app_production_runtime',f.oid,'EXECUTE')) AS signed_runtime_count,
 coalesce((SELECT relrowsecurity AND relforcerowsecurity FROM pg_class
   WHERE oid=to_regclass('academics.instructional_calendar_revision')),false) AS revision_force_rls,
 coalesce((SELECT relrowsecurity AND relforcerowsecurity FROM pg_class
   WHERE oid=to_regclass('academics.instructional_calendar_revision_day')),false) AS revision_days_force_rls,
 coalesce(has_table_privilege('app_production_runtime',
   to_regclass('academics.instructional_calendar_revision'),'SELECT,INSERT,UPDATE,DELETE'),false) AS revision_direct_read,
 coalesce(has_table_privilege('app_production_runtime',
   to_regclass('academics.instructional_calendar_revision_day'),'SELECT,INSERT,UPDATE,DELETE'),false) AS revision_days_direct_read
), campus_source AS (
 SELECT tenant_id, count(*)::int AS campus_count,
   count(*) FILTER (WHERE time_zone IS NULL OR btrim(time_zone)='')::int
     AS missing_timezones
 FROM tenancy.campus
 GROUP BY tenant_id
), year_source AS (
 -- Aggregate-only live compatibility for S06's signed one-campus, 1..731-day
 -- calendar writer. Never read or emit tenant/year IDs or personal records.
 SELECT count(*)::int AS source_published_years,
   count(*) FILTER (
     WHERE (y.ends_on-y.starts_on+1) NOT BETWEEN 1 AND 731
   )::int AS source_invalid_year_spans,
   count(*) FILTER (
     WHERE coalesce(c.campus_count,0)<>1
   )::int AS source_non_single_campus_years,
   count(*) FILTER (
     WHERE coalesce(c.missing_timezones,0)>0
   )::int AS source_missing_timezone_years,
   count(*) FILTER (
     WHERE EXISTS (
       SELECT 1 FROM academics.instructional_calendar existing
       WHERE existing.tenant_id=y.tenant_id
         AND existing.academic_year_id=y.academic_year_id
     )
   )::int AS source_years_with_calendar,
   count(*) FILTER (
     WHERE (y.ends_on-y.starts_on+1) BETWEEN 1 AND 731
       AND coalesce(c.campus_count,0)=1
       AND coalesce(c.missing_timezones,0)=0
       AND NOT EXISTS (
         SELECT 1 FROM academics.instructional_calendar existing
         WHERE existing.tenant_id=y.tenant_id
           AND existing.academic_year_id=y.academic_year_id
       )
   )::int AS source_publishable_years
 FROM academics.academic_year y
 LEFT JOIN campus_source c ON c.tenant_id=y.tenant_id
 WHERE y.publication_state='published'
), findings AS (
 SELECT s05.*,r.*,c.*,y.*,
   (y.source_published_years>0 AND y.source_invalid_year_spans=0 AND
     y.source_non_single_campus_years=0 AND y.source_missing_timezone_years=0 AND
     y.source_years_with_calendar=0) AS initial_publish_source_eligible,
 (c.s06_weekend_column OR c.s06_original_day_guard OR c.signed_publish OR
   c.publish_receipt_allowed) AS first_catalog_present,
 (c.revision_table OR c.revision_day_table OR c.signed_amend OR
   c.amend_receipt_allowed) AS second_catalog_present,
 (c.s06_weekend_column AND c.s06_original_day_guard AND c.signed_publish AND
   c.publish_receipt_allowed AND c.publish_fixed_search_path AND c.publish_runtime_exec AND
   NOT c.publish_anon_exec AND NOT c.publish_authenticated_exec AND NOT c.publish_public_exec) AS first_catalog_complete,
 (c.revision_table AND c.revision_day_table AND c.signed_amend AND
   c.amend_receipt_allowed AND c.amend_fixed_search_path AND c.amend_runtime_exec
   AND NOT c.amend_anon_exec AND NOT c.amend_authenticated_exec AND NOT c.amend_public_exec
   AND c.amendment_parent_guard AND c.amendment_day_guard AND c.revision_force_rls
   AND c.revision_days_force_rls AND NOT c.revision_direct_read AND
   NOT c.revision_days_direct_read) AS second_catalog_complete
 FROM s05 CROSS JOIN receipts r CROSS JOIN catalog c CROSS JOIN year_source y
)
SELECT
 'school-s06-01-02-readonly-admission-v1' AS assessment,
 postgres_version, total AS platform_receipts,
 applied AS required_s05_receipts_applied, missing AS required_s05_missing_streams,
 s06_01 AS s06_01_receipt, s06_02 AS s06_02_receipt,
 original_calendars,original_days,published_academic_years,
 source_invalid_year_spans,source_non_single_campus_years,
 source_missing_timezone_years,source_years_with_calendar,
 source_publishable_years,initial_publish_source_eligible,
 original_force_rls,s06_weekend_column,s06_original_day_guard,
 revision_table,revision_day_table,revision_force_rls,revision_days_force_rls,
 signed_publish,signed_amend,signed_runtime_count,
 publish_fixed_search_path,publish_runtime_exec,publish_anon_exec,publish_authenticated_exec,
 publish_public_exec, amend_public_exec,
 amend_fixed_search_path,amend_runtime_exec,amend_anon_exec,amend_authenticated_exec,
 amendment_parent_guard,amendment_day_guard,
 CASE
  WHEN original_force_rls IS DISTINCT FROM true
    OR mismatched_s05<>0 OR unexpected_s06<>0
    OR (s06_02 AND NOT s06_01)
    OR (s06_01 AND applied<>7)
    OR (NOT s06_01 AND first_catalog_present)
    OR (NOT s06_02 AND second_catalog_present)
    OR (s06_01 AND NOT first_catalog_complete)
    OR (s06_02 AND NOT second_catalog_complete)
  THEN 'BLOCKED_PARTIAL_APPLY_OR_CATALOG_DRIFT'
  WHEN s06_02 THEN
    CASE WHEN signed_runtime_count=58 THEN 'S06_02_APPLIED_NEEDS_LIVE_POSTFLIGHT'
         ELSE 'BLOCKED_RUNTIME_FUNCTION_DRIFT' END
  WHEN s06_01 THEN
    CASE WHEN signed_runtime_count=57 THEN 'S06_02_SCHEMA_ELIGIBLE_RELEASE_NOT_AUTHORIZED'
         ELSE 'BLOCKED_RUNTIME_FUNCTION_DRIFT' END
  WHEN applied=7 THEN
    CASE WHEN signed_runtime_count=56 THEN 'S06_01_SCHEMA_ELIGIBLE_RELEASE_NOT_AUTHORIZED'
         ELSE 'BLOCKED_RUNTIME_FUNCTION_DRIFT' END
  ELSE 'BLOCKED_S05_INCOMPLETE'
 END AS status,
 false AS production_authorized
FROM findings;

COMMIT;
