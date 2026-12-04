-- School AUTH-14..18 — READ-ONLY production preflight (PostgreSQL 17).
-- Does NOT migrate data, waive recovery gates, certify UAT or authorize deployment.
WITH ledger AS (
 SELECT count(*)::int AS total,
        count(*) FILTER (WHERE stream_id IN ('AUTH-14','AUTH-15','AUTH-16','AUTH-17','AUTH-18'))::int AS auth_14_18,
        count(DISTINCT stream_id) FILTER (WHERE stream_id IN ('AUTH-14','AUTH-15','AUTH-16','AUTH-17','AUTH-18'))::int AS distinct_auth_14_18
 FROM platform.schema_migration
), checks AS (
 SELECT v.key, v.passed FROM (VALUES
 ('postgres_17', current_setting('server_version') LIKE '17.%'),
 ('operator_receipt_table', to_regclass('platform.operator_domain_command_receipt') IS NOT NULL),
 ('iam_role_table', to_regclass('iam.role') IS NOT NULL),
 ('iam_role_permission_table', to_regclass('iam.role_permission') IS NOT NULL),
 ('iam_membership_role_table', to_regclass('iam.membership_role') IS NOT NULL),
 ('iam_browser_sessions', to_regclass('iam.browser_session_registry') IS NOT NULL),
 ('iam_membership_binding', to_regclass('iam.oidc_membership_binding') IS NOT NULL),
 ('iam_membership_role_binding', to_regclass('iam.oidc_membership_role_binding') IS NOT NULL),
 ('iam_person_link', to_regclass('iam.person_link') IS NOT NULL),
 ('basic_staff_function', to_regprocedure('platform.basic_staff(uuid,text,jsonb,text)') IS NOT NULL),
 ('basic_school_setup_function', to_regprocedure('platform.basic_school_setup(uuid,text,jsonb,text)') IS NOT NULL),
 ('workspace_resolver', to_regprocedure('iam.resolve_browser_workspace(uuid)') IS NOT NULL),
 ('permission_evaluator', to_regprocedure('iam.evaluate_browser_permission(uuid,text)') IS NOT NULL),
 ('command_constraint', EXISTS (
    SELECT 1 FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid
    JOIN pg_namespace n ON n.oid=t.relnamespace
    WHERE n.nspname='platform' AND t.relname='operator_domain_command_receipt'
      AND c.conname='operator_domain_command_receipt_command_type_check'
 )),
 ('anon_role_table_private', coalesce(NOT has_table_privilege('anon',to_regclass('iam.role'),'SELECT'),false)),
 ('authenticated_role_table_private', coalesce(NOT has_table_privilege('authenticated',to_regclass('iam.role'),'SELECT'),false)),
 ('anon_role_function_private', coalesce(NOT has_function_privilege('anon',to_regprocedure('platform.basic_staff(uuid,text,jsonb,text)'),'EXECUTE'),false)),
 ('authenticated_role_function_private', coalesce(NOT has_function_privilege('authenticated',to_regprocedure('platform.basic_staff(uuid,text,jsonb,text)'),'EXECUTE'),false)),
 ('staff_function_fixed_search_path', EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='platform' AND p.proname='basic_staff' AND p.prosecdef
      AND EXISTS(SELECT 1 FROM unnest(coalesce(p.proconfig,ARRAY[]::text[])) AS setting
                 WHERE setting LIKE 'search_path=pg_catalog%')
 )),
 ('setup_function_fixed_search_path', EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='platform' AND p.proname='basic_school_setup' AND p.prosecdef
      AND EXISTS(SELECT 1 FROM unnest(coalesce(p.proconfig,ARRAY[]::text[])) AS setting
                 WHERE setting LIKE 'search_path=pg_catalog%')
 ))
 ) AS v(key,passed)
), result AS (
 SELECT count(*)::int AS check_count,
        count(*) FILTER (WHERE passed IS TRUE)::int AS check_passed,
        coalesce(jsonb_agg(key ORDER BY key) FILTER (WHERE passed IS DISTINCT FROM TRUE),'[]'::jsonb) AS failed_checks
 FROM checks
)
SELECT 'school-auth14-18-readonly-preflight-v1' AS assessment,
       current_setting('server_version') AS postgres_version,
       ledger.total AS recorded_migrations,
       ledger.auth_14_18 AS auth_migrations_applied,
       result.check_count, result.check_passed, result.failed_checks,
       CASE WHEN ledger.auth_14_18 > 0 AND ledger.distinct_auth_14_18 < 5 THEN 'BLOCKED_PARTIAL_APPLY'
            WHEN ledger.auth_14_18 = 5 AND ledger.distinct_auth_14_18 = 5 THEN 'ALREADY_APPLIED_NEEDS_ACCEPTANCE'
            WHEN ledger.auth_14_18 = 0 AND result.check_count=result.check_passed
                 THEN 'SCHEMA_PREFLIGHT_PASS_RELEASE_NOT_AUTHORIZED'
            ELSE 'BLOCKED_PREFLIGHT'
       END AS status,
       false AS production_authorized
FROM ledger CROSS JOIN result;
