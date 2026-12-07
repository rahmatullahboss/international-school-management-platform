\set ON_ERROR_STOP on
-- BASIC-36: isolated PostgreSQL only. No real school identities or production data.
DO $family$
DECLARE
 definition text; value jsonb;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM platform.schema_migration
  WHERE migration_id='202612070003_BASIC-36_family_published_exam_reports'
    AND stream_id='BASIC-36')
 THEN RAISE EXCEPTION 'BASIC-36 receipt missing'; END IF;

 SELECT pg_get_functiondef('platform.resolve_mobile_family_dashboard(text,text,uuid,uuid,text,uuid)'::regprocedure)
 INTO definition;
 IF definition NOT LIKE '%guardian_student_authority%'
  OR definition NOT LIKE '%verification_status = ''verified''%'
  OR definition NOT LIKE '%portal_access = true%'
  OR definition NOT LIKE '%grades.read.published%'
  OR definition NOT LIKE '%basic_exam_result_release%'
  OR definition NOT LIKE '%basic_exam_component_correction_decision%'
  OR definition NOT LIKE '%original_publication.available_from%'
  OR definition NOT LIKE '%revision_publication.available_from%'
  OR definition NOT LIKE '%''publishedExamReports'', exam_reports_payload%'
 THEN RAISE EXCEPTION 'verified student/guardian publication boundary absent'; END IF;

 IF EXISTS (
  SELECT 1 FROM pg_proc fn
  JOIN pg_namespace namespace ON namespace.oid=fn.pronamespace
  CROSS JOIN LATERAL aclexplode(fn.proacl) acl
  WHERE namespace.nspname='platform'
    AND fn.proname='resolve_mobile_family_dashboard'
    AND acl.grantee=0 AND acl.privilege_type='EXECUTE'
 )
 OR NOT has_function_privilege('app_runtime',
  'platform.resolve_mobile_family_dashboard(text,text,uuid,uuid,text,uuid)','EXECUTE')
 OR has_table_privilege('app_runtime','academics.basic_exam_result_student','SELECT')
 OR has_table_privilege('app_runtime','academics.basic_exam_component_correction_decision','SELECT')
 THEN RAISE EXCEPTION 'family results grant or direct table ACL widened'; END IF;

 SELECT platform.resolve_mobile_family_dashboard(
  'https://invalid-mobile-issuer.example','unknown-student',
  '95000000-0000-4000-8000-000000000001'::uuid,
  '95000000-0000-4000-8000-000000000002'::uuid,'student',
  '95000000-0000-4000-8000-000000000003'::uuid)
 INTO value;
 IF value IS NOT NULL THEN RAISE EXCEPTION 'unlinked student read disclosed grades'; END IF;
 SELECT platform.resolve_mobile_family_dashboard(
  'https://invalid-mobile-issuer.example','unknown-guardian',
  '95000000-0000-4000-8000-000000000001'::uuid,
  '95000000-0000-4000-8000-000000000002'::uuid,'guardian',
  '95000000-0000-4000-8000-000000000003'::uuid)
 INTO value;
 IF value IS NOT NULL THEN RAISE EXCEPTION 'unverified guardian read disclosed grades'; END IF;
END $family$;

SELECT 'BASIC-36 mobile verified-family result boundary / no direct ACL PASS (isolated SQL)' AS result;
