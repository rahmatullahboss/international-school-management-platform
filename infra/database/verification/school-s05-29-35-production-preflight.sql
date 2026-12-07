-- S05 BASIC-29..35 admission preflight. Pure catalog/receipt readback; no student data.
-- May be executed on live PostgreSQL 17 or disposable PostgreSQL 18.
BEGIN TRANSACTION READ ONLY;
SET LOCAL statement_timeout = '8s';

WITH expected(id,stream,step) AS (VALUES
 ('202612060004_BASIC-29_exam_policy_binding','BASIC-29',1),
 ('202612060005_BASIC-30_component_grade_preview','BASIC-30',2),
 ('202612060006_BASIC-31_component_marks_commands','BASIC-31',3),
 ('202612060007_BASIC-32_frozen_gpa_preview','BASIC-32',4),
 ('202612060008_BASIC-33_atomic_component_publication','BASIC-33',5),
 ('202612070001_BASIC-34_component_correction_request','BASIC-34',6),
 ('202612070002_BASIC-35_component_correction_decision','BASIC-35',7)
), receipts AS (
 SELECT e.*, (m.migration_id IS NOT NULL) AS applied
 FROM expected e LEFT JOIN platform.schema_migration m
  ON m.migration_id=e.id AND m.stream_id=e.stream
), ordered AS (
 SELECT count(*) FILTER (WHERE applied)::int AS applied,
   coalesce(jsonb_agg(stream ORDER BY step) FILTER(WHERE NOT applied),'[]'::jsonb) AS missing,
   EXISTS(SELECT 1 FROM receipts earlier JOIN receipts later ON earlier.step<later.step
    WHERE NOT earlier.applied AND later.applied) AS order_drift,
   (SELECT count(*) FROM platform.schema_migration m JOIN expected e ON m.stream_id=e.stream
    WHERE m.migration_id<>e.id)::int AS wrong_receipt,
   (SELECT count(*) FROM platform.schema_migration m WHERE m.stream_id IN ('S06-01','S06-02'))::int AS s06_count,
   EXISTS(SELECT 1 FROM platform.schema_migration
     WHERE stream_id='202612060003_BASIC-28_school_grading_policies'
       OR (stream_id='BASIC-28' AND migration_id='202612060003_BASIC-28_school_grading_policies')) AS basic28_present
 FROM receipts
), expected_tables(stream,table_name,immutable_trigger) AS (VALUES
 ('BASIC-29','basic_exam_grading_policy_selection','basic_exam_grade_selection_draft_only'),
 ('BASIC-29','basic_exam_grading_policy_history','basic_exam_grade_history_append_only'),
 ('BASIC-30','basic_exam_component_assessment','basic_exam_component_assessment_immutable'),
 ('BASIC-32','basic_exam_grade_course_binding','basic_exam_grade_course_binding_immutable'),
 ('BASIC-33','basic_exam_result_release','result_append_only'),
 ('BASIC-33','basic_exam_result_student','result_append_only'),
 ('BASIC-33','basic_exam_result_subject','result_append_only'),
 ('BASIC-34','basic_exam_component_correction_link','component_correction_link_immutable'),
 ('BASIC-35','basic_exam_component_correction_decision','basic_component_decision_append_only')
), catalog AS (
 SELECT t.*,r.applied,
  c.oid AS table_oid, c.relrowsecurity,c.relforcerowsecurity,
  EXISTS(SELECT 1 FROM pg_trigger g
    WHERE g.tgrelid=c.oid AND g.tgname=t.immutable_trigger AND NOT g.tgisinternal
      AND g.tgenabled='O') AS immutable_guard,
  coalesce(has_table_privilege('app_runtime',c.oid,'SELECT,INSERT,UPDATE,DELETE'),false) AS app_grant,
  coalesce(has_table_privilege('app_production_runtime',c.oid,'SELECT,INSERT,UPDATE,DELETE'),false) AS production_grant,
  CASE WHEN EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN
    coalesce(has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE'),false)
    ELSE false END AS anon_grant,
  CASE WHEN EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    coalesce(has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE'),false)
    ELSE false END AS authenticated_grant,
  EXISTS(SELECT 1 FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
    WHERE a.grantee=0 AND a.privilege_type IN('SELECT','INSERT','UPDATE','DELETE')) AS public_grant
 FROM expected_tables t JOIN receipts r USING(stream)
 LEFT JOIN pg_class c ON c.oid=to_regclass(format('academics.%I',t.table_name))
), table_checks AS (
 SELECT count(*) FILTER (WHERE applied AND table_oid IS NULL)::int AS missing_expected,
   count(*) FILTER (WHERE NOT applied AND table_oid IS NOT NULL)::int AS unexpected_before_receipt,
   count(*) FILTER(WHERE applied AND
    (relrowsecurity IS DISTINCT FROM true OR relforcerowsecurity IS DISTINCT FROM true
     OR NOT immutable_guard OR app_grant OR production_grant OR
     anon_grant OR authenticated_grant OR public_grant))::int AS unsafe_catalog,
   coalesce(jsonb_agg(table_name ORDER BY table_name) FILTER(
    WHERE (applied AND (table_oid IS NULL OR relrowsecurity IS DISTINCT FROM true
      OR relforcerowsecurity IS DISTINCT FROM true OR NOT immutable_guard
      OR app_grant OR production_grant OR anon_grant OR authenticated_grant OR public_grant))
      OR (NOT applied AND table_oid IS NOT NULL)),'[]'::jsonb) AS table_findings
 FROM catalog
), expected_functions(stream,function_name) AS (VALUES
 ('BASIC-29','platform.basic_exam_grading_policy(uuid,text,jsonb,text)'),
 ('BASIC-31','platform.basic_exam_component_marks(uuid,text,jsonb,text)')
), functions AS (
 SELECT x.stream,x.function_name,r.applied,p.oid AS function_oid,
   coalesce(p.prosecdef,false) AS security_definer,
   EXISTS(SELECT 1 FROM unnest(coalesce(p.proconfig,ARRAY[]::text[])) setting
     WHERE setting LIKE 'search_path=pg_catalog%') AS fixed_search_path,
   coalesce(has_function_privilege('app_production_runtime',p.oid,'EXECUTE'),false) AS runtime_exec,
   coalesce(has_function_privilege('app_runtime',p.oid,'EXECUTE'),false) AS app_exec,
   CASE WHEN EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN
     coalesce(has_function_privilege('anon',p.oid,'EXECUTE'),false)
     ELSE false END AS anon_exec,
   CASE WHEN EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
     coalesce(has_function_privilege('authenticated',p.oid,'EXECUTE'),false)
     ELSE false END AS authenticated_exec,
   EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
     WHERE a.grantee=0 AND a.privilege_type='EXECUTE') AS public_exec
 FROM expected_functions x JOIN receipts r USING(stream)
 LEFT JOIN pg_proc p ON p.oid=to_regprocedure(x.function_name)
), function_checks AS (
 SELECT count(*) FILTER (WHERE applied AND
    (function_oid IS NULL OR NOT security_definer OR NOT fixed_search_path
      OR NOT runtime_exec OR app_exec OR anon_exec OR authenticated_exec OR public_exec)
   )::int AS invalid_applied,
   count(*) FILTER(WHERE NOT applied AND function_oid IS NOT NULL)::int AS premature,
   coalesce(jsonb_agg(function_name ORDER BY function_name) FILTER(WHERE
     (applied AND (function_oid IS NULL OR NOT security_definer OR NOT fixed_search_path
       OR NOT runtime_exec OR app_exec OR anon_exec OR authenticated_exec OR public_exec))
     OR (NOT applied AND function_oid IS NOT NULL)),'[]'::jsonb) AS function_findings
 FROM functions
), runtime AS (
 SELECT count(*)::int AS actual_signed_functions FROM pg_proc f
 JOIN pg_namespace n ON n.oid=f.pronamespace
 WHERE f.prosecdef AND n.nspname NOT IN('pg_catalog','information_schema','pg_toast','public')
  AND has_function_privilege('app_production_runtime',f.oid,'EXECUTE')
), s06 AS (
 SELECT count(*) FILTER(WHERE stream_id='S06-01'
      AND migration_id='202612070001_S06-01_school_instructional_calendar')::int AS first,
        count(*) FILTER(WHERE stream_id='S06-02'
      AND migration_id='202612070002_S06-02_calendar_amendments')::int AS second
 FROM platform.schema_migration
), evidence AS (
 SELECT o.*,t.*,f.*,ru.actual_signed_functions,s.first,s.second,
 (54 + (SELECT count(*) FROM receipts WHERE applied AND stream IN('BASIC-29','BASIC-31'))
   + s.first + s.second)::int AS expected_signed_functions
 FROM ordered o CROSS JOIN table_checks t CROSS JOIN function_checks f
 CROSS JOIN runtime ru CROSS JOIN s06 s
)
SELECT 'school-s05-29-35-readonly-admission-v1' AS assessment,
 current_setting('server_version') AS postgres_version,
 applied AS s05_receipts_applied, missing AS s05_missing_streams,
 expected_signed_functions, actual_signed_functions,
 missing_expected,unexpected_before_receipt,unsafe_catalog,table_findings,
 invalid_applied,premature,function_findings,
 CASE
  WHEN NOT basic28_present OR order_drift OR wrong_receipt>0 OR
       (s06_count<>(first+second)) OR (second>first) OR
       (s06_count>0 AND applied<>7) OR
       missing_expected>0 OR unexpected_before_receipt>0 OR unsafe_catalog>0 OR
       invalid_applied>0 OR premature>0
   THEN 'BLOCKED_RECEIPT_ORDER_OR_CATALOG_DRIFT'
  WHEN actual_signed_functions<>expected_signed_functions
   THEN 'BLOCKED_SIGNED_RUNTIME_COUNT_DRIFT'
  WHEN applied=7 THEN
    CASE WHEN s06_count>0 THEN 'S05_WITH_S06_SCHEMA_APPLIED_NOT_AUTHORIZED'
         ELSE 'S05_SCHEMA_COMPLETE_RELEASE_NOT_AUTHORIZED' END
  WHEN applied=0 THEN 'BLOCKED_S05_NOT_APPLIED'
  ELSE 'BLOCKED_S05_PARTIAL_CHAIN'
 END AS status,
 false AS production_authorized
FROM evidence;
COMMIT;
