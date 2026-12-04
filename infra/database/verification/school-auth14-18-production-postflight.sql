-- School AUTH-14..18 — READ-ONLY postflight (production PG17, isolated PG18 rehearsal).
-- Execute ONLY after independently authorized migration admission.
-- This checks catalog/ledger and direct grants; it does not authorize production.
WITH expected(stream_id, migration_id) AS (
  VALUES
    ('AUTH-14','202612030006_AUTH-14_staff_login_reactivation'),
    ('AUTH-15','202612030007_AUTH-15_school_role_creation'),
    ('AUTH-16','202612030008_AUTH-16_staff_role_reassignment'),
    ('AUTH-17','202612030009_AUTH-17_custom_staff_workspace'),
    ('AUTH-18','202612030010_AUTH-18_personal_staff_permissions')
), receipts AS (
  SELECT m.stream_id, m.migration_id, e.migration_id IS NOT NULL AS exact_match
  FROM platform.schema_migration m
  LEFT JOIN expected e ON e.stream_id=m.stream_id AND e.migration_id=m.migration_id
  WHERE m.stream_id IN (SELECT stream_id FROM expected)
), ledger AS (
  SELECT
    (SELECT count(*)::int FROM platform.schema_migration) AS total,
    count(*)::int AS recorded,
    count(DISTINCT stream_id)::int AS distinct_streams,
    count(*) FILTER (WHERE exact_match)::int AS exact,
    count(*) FILTER (WHERE NOT exact_match)::int AS drifted
  FROM receipts
), checks AS (
  SELECT v.key, v.passed FROM (VALUES
    ('supported_postgres_17_or_18', current_setting('server_version_num')::int BETWEEN 170000 AND 189999),
    ('exact_five_migration_receipts',
      (SELECT recorded=5 AND exact=5 AND distinct_streams=5 AND drifted=0 FROM ledger)),
    ('staff_function_fixed_search_path', EXISTS (
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='platform' AND p.proname='basic_staff' AND p.prosecdef
        AND EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig,ARRAY[]::text[])) AS setting
                    WHERE setting LIKE 'search_path=pg_catalog%')
    )),
    ('setup_function_fixed_search_path', EXISTS (
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='platform' AND p.proname='basic_school_setup' AND p.prosecdef
        AND EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig,ARRAY[]::text[])) AS setting
                    WHERE setting LIKE 'search_path=pg_catalog%')
    )),
    ('custom_staff_role_function', to_regprocedure('iam.is_school_custom_staff_role(uuid,uuid)') IS NOT NULL),
    ('custom_staff_role_function_fixed_search_path', EXISTS (
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='iam' AND p.proname='is_school_custom_staff_role' AND p.prosecdef
        AND EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig,ARRAY[]::text[])) AS setting
                    WHERE setting LIKE 'search_path=pg_catalog%')
    )),
    ('custom_staff_role_function_private_anon', coalesce(NOT has_function_privilege(
      to_regrole('anon'),to_regprocedure('iam.is_school_custom_staff_role(uuid,uuid)'),'EXECUTE'),to_regrole('anon') IS NULL)),
    ('custom_staff_role_function_private_authenticated', coalesce(NOT has_function_privilege(
      to_regrole('authenticated'),to_regprocedure('iam.is_school_custom_staff_role(uuid,uuid)'),'EXECUTE'),to_regrole('authenticated') IS NULL)),
    ('custom_staff_role_function_private_app', coalesce(NOT has_function_privilege(
      'app_production_runtime',to_regprocedure('iam.is_school_custom_staff_role(uuid,uuid)'),'EXECUTE'),false)),
    ('staff_function_private_anon', coalesce(NOT has_function_privilege(
      to_regrole('anon'),to_regprocedure('platform.basic_staff(uuid,text,jsonb,text)'),'EXECUTE'),to_regrole('anon') IS NULL)),
    ('staff_function_private_authenticated', coalesce(NOT has_function_privilege(
      to_regrole('authenticated'),to_regprocedure('platform.basic_staff(uuid,text,jsonb,text)'),'EXECUTE'),to_regrole('authenticated') IS NULL)),
    ('setup_function_private_anon', coalesce(NOT has_function_privilege(
      to_regrole('anon'),to_regprocedure('platform.basic_school_setup(uuid,text,jsonb,text)'),'EXECUTE'),to_regrole('anon') IS NULL)),
    ('setup_function_private_authenticated', coalesce(NOT has_function_privilege(
      to_regrole('authenticated'),to_regprocedure('platform.basic_school_setup(uuid,text,jsonb,text)'),'EXECUTE'),to_regrole('authenticated') IS NULL)),
    ('command_constraint_contains_role_create', EXISTS (
      SELECT 1 FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid
      JOIN pg_namespace n ON n.oid=t.relnamespace
      WHERE n.nspname='platform' AND t.relname='operator_domain_command_receipt'
        AND c.conname='operator_domain_command_receipt_command_type_check'
        AND position('school.basic.role.create' in pg_get_constraintdef(c.oid))>0
    )),
    ('command_constraint_contains_staff_reactivation', EXISTS (
      SELECT 1 FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid
      JOIN pg_namespace n ON n.oid=t.relnamespace
      WHERE n.nspname='platform' AND t.relname='operator_domain_command_receipt'
        AND c.conname='operator_domain_command_receipt_command_type_check'
        AND position('school.basic.staff.reactivate-login' in pg_get_constraintdef(c.oid))>0
    )),
    ('command_constraint_contains_staff_assignment', EXISTS (
      SELECT 1 FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid
      JOIN pg_namespace n ON n.oid=t.relnamespace
      WHERE n.nspname='platform' AND t.relname='operator_domain_command_receipt'
        AND c.conname='operator_domain_command_receipt_command_type_check'
        AND position('school.basic.staff.assign-role' in pg_get_constraintdef(c.oid))>0
    )),
    ('command_constraint_contains_personal_permission', EXISTS (
      SELECT 1 FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid
      JOIN pg_namespace n ON n.oid=t.relnamespace
      WHERE n.nspname='platform' AND t.relname='operator_domain_command_receipt'
        AND c.conname='operator_domain_command_receipt_command_type_check'
        AND position('school.basic.staff.personal-permission' in pg_get_constraintdef(c.oid))>0
    ))
  ) AS v(key,passed)
), result AS (
  SELECT count(*)::int AS check_count,
         count(*) FILTER (WHERE passed IS TRUE)::int AS check_passed,
         coalesce(jsonb_agg(key ORDER BY key) FILTER (WHERE passed IS DISTINCT FROM TRUE),'[]'::jsonb) AS failed_checks
  FROM checks
)
SELECT 'school-auth14-18-readonly-postflight-v1' AS assessment,
       current_setting('server_version') AS postgres_version,
       ledger.total AS recorded_migrations,
       ledger.recorded AS auth_migrations_recorded,
       ledger.exact AS exact_auth_migrations,
       ledger.drifted AS drifted_auth_migrations,
       result.check_count, result.check_passed, result.failed_checks,
       CASE
         WHEN ledger.recorded=0 THEN 'NOT_APPLIED_READ_ONLY'
         WHEN ledger.recorded<>5 OR ledger.exact<>5 OR ledger.distinct_streams<>5 OR ledger.drifted<>0
           THEN 'BLOCKED_INCOMPLETE_OR_DRIFT'
         WHEN result.check_count=result.check_passed THEN 'POSTFLIGHT_PASS_RELEASE_NOT_AUTHORIZED'
         ELSE 'BLOCKED_POSTFLIGHT'
       END AS status,
       false AS production_authorized
FROM ledger CROSS JOIN result;
