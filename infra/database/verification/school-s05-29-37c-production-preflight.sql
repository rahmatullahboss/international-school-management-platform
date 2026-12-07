-- S05 BASIC-29..37C: read-only receipt/order/privilege check; NO user data reads.
-- Report "schema present" separately from live authorization; never mutates data.
BEGIN TRANSACTION READ ONLY;
SET LOCAL statement_timeout = '8s';

WITH expected(migration_id,stream_id,step) AS (VALUES
 ('202612060004_BASIC-29_exam_policy_binding','BASIC-29',1),
 ('202612060005_BASIC-30_component_grade_preview','BASIC-30',2),
 ('202612060006_BASIC-31_component_marks_commands','BASIC-31',3),
 ('202612060007_BASIC-32_frozen_gpa_preview','BASIC-32',4),
 ('202612060008_BASIC-33_atomic_component_publication','BASIC-33',5),
 ('202612070001_BASIC-34_component_correction_request','BASIC-34',6),
 ('202612070002_BASIC-35_component_correction_decision','BASIC-35',7),
 ('202612070003_BASIC-36_family_published_exam_reports','BASIC-36',8),
 ('202612070004_BASIC-37A_effective_correction_source','BASIC-37A',9),
 ('202612070005_BASIC-37B_correction_source_provenance','BASIC-37B',10),
 ('202612070006_BASIC-37C_atomic_repeat_correction','BASIC-37C',11)
), receipt AS (
 SELECT e.*, m.migration_id IS NOT NULL AS applied
 FROM expected e LEFT JOIN platform.schema_migration m
 ON m.migration_id=e.migration_id AND m.stream_id=e.stream_id
), chain AS (
 SELECT count(*) FILTER(WHERE applied)::int AS applied,
   coalesce(jsonb_agg(stream_id ORDER BY step) FILTER(WHERE NOT applied),'[]'::jsonb) AS missing,
   EXISTS(SELECT 1 FROM receipt earlier JOIN receipt later ON earlier.step<later.step
     WHERE NOT earlier.applied AND later.applied) AS out_of_order,
   (SELECT count(*) FROM platform.schema_migration existing JOIN expected required
     ON existing.stream_id=required.stream_id
     WHERE existing.migration_id<>required.migration_id)::int AS wrong_id,
   EXISTS(SELECT 1 FROM platform.schema_migration
     WHERE migration_id='202612060003_BASIC-28_school_grading_policies'
       AND stream_id='BASIC-28') AS baseline_applied,
   EXISTS(SELECT 1 FROM platform.schema_migration
     WHERE stream_id IN('S06-01','S06-02')) AS s06_applied
 FROM receipt
), facts AS (
 SELECT
  (SELECT applied FROM receipt WHERE stream_id='BASIC-37B') AS provenance_applied,
  (SELECT applied FROM receipt WHERE stream_id='BASIC-37C') AS repeat_applied,
  (SELECT applied FROM receipt WHERE stream_id='BASIC-37A') AS source_applied,
  (SELECT applied FROM receipt WHERE stream_id='BASIC-36') AS family_applied
), provenance_columns AS (
 SELECT count(*)::int AS present
 FROM (VALUES
  ('basic_exam_component_correction_link','source_snapshot_id'),
  ('basic_exam_component_correction_link','source_hash'),
  ('basic_exam_component_correction_link','source_revision_seq'),
  ('basic_exam_component_correction_decision','source_snapshot_id'),
  ('basic_exam_component_correction_decision','source_hash'),
  ('basic_exam_component_correction_decision','source_revision_seq')
 ) AS requirement(table_name,column_name)
 JOIN pg_attribute a ON a.attrelid=to_regclass(format('academics.%I',requirement.table_name))
  AND a.attname=requirement.column_name AND a.attnum>0 AND NOT a.attisdropped
), invariants AS (
 SELECT
  (SELECT count(*) FROM pg_trigger t
    WHERE t.tgenabled='O' AND NOT t.tgisinternal
      AND (t.tgrelid,t.tgname) IN (
        (to_regclass('academics.basic_exam_component_correction_link'),'aa_component_link_source_capture'),
        (to_regclass('academics.basic_exam_component_correction_link'),'basic_component_correction_one_revision'),
        (to_regclass('academics.basic_exam_component_correction_decision'),'aa_component_decision_source_capture'),
        (to_regclass('academics.basic_exam_component_correction_decision'),'basic_component_decision_append_only')
      ))::int AS protected_triggers,
  EXISTS(SELECT 1 FROM pg_indexes
    WHERE schemaname='academics' AND indexname='basic_component_one_approved_subject') AS old_unique_index,
  EXISTS(SELECT 1 FROM pg_indexes
    WHERE schemaname='academics' AND indexname='basic_component_one_approved_per_source'
      AND indexdef LIKE '%source_snapshot_id%') AS new_unique_index,
  EXISTS(SELECT 1 FROM pg_proc p
    WHERE p.oid=to_regprocedure('academics.basic_exam_component_effective_source(uuid,uuid,uuid,uuid,text)')
      AND NOT p.prosecdef AND p.provolatile='v'
      AND EXISTS(SELECT 1 FROM unnest(coalesce(p.proconfig,ARRAY[]::text[])) settings
        WHERE settings LIKE 'search_path=pg_catalog%')
      AND NOT has_function_privilege('app_runtime',p.oid,'EXECUTE')
      AND NOT has_function_privilege('app_production_runtime',p.oid,'EXECUTE')
      AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
        WHERE acl.grantee=0 AND acl.privilege_type='EXECUTE')) AS private_volatile_reader,
  EXISTS(SELECT 1 FROM pg_proc p
    WHERE p.oid=to_regprocedure('platform.basic_exam_component_marks(uuid,text,jsonb,text)')
      AND p.prosecdef
      AND has_function_privilege('app_production_runtime',p.oid,'EXECUTE')
      AND NOT has_function_privilege('app_runtime',p.oid,'EXECUTE')
      AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
        WHERE acl.grantee=0 AND acl.privilege_type='EXECUTE')) AS signed_actor_private,
  EXISTS(SELECT 1 FROM pg_proc p
    WHERE p.oid=to_regprocedure('platform.resolve_mobile_family_dashboard(text,text,uuid,uuid,text,uuid)')
      AND has_function_privilege('app_runtime',p.oid,'EXECUTE')
      AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
        WHERE acl.grantee=0 AND acl.privilege_type='EXECUTE')) AS verified_family_private
), evidence AS (
 SELECT chain.*, facts.*, provenance_columns.present AS source_columns,
  invariants.*,
  ((SELECT provenance_applied FROM facts) AND present=6 AND protected_triggers=4) AS provenance_safe,
  ((SELECT repeat_applied FROM facts) AND new_unique_index AND NOT old_unique_index
      AND private_volatile_reader AND signed_actor_private AND verified_family_private) AS repeat_safe
 FROM chain CROSS JOIN facts CROSS JOIN provenance_columns CROSS JOIN invariants
)
SELECT 'school-s05-29-37c-readonly-admission-v1' AS assessment,
 current_setting('server_version') AS postgres_version,
 applied AS s05_receipts_applied,
 missing AS s05_missing_streams,
 source_columns,protected_triggers,old_unique_index,new_unique_index,
 private_volatile_reader,signed_actor_private,verified_family_private,
 CASE
  WHEN NOT baseline_applied OR out_of_order OR wrong_id>0 OR (s06_applied AND applied<7)
   THEN 'BLOCKED_RECEIPT_ORDER_OR_CATALOG_DRIFT'
  WHEN (provenance_applied AND NOT provenance_safe)
    OR (repeat_applied AND NOT repeat_safe)
    OR (NOT repeat_applied AND new_unique_index)
   THEN 'BLOCKED_S05_REVISION_SECURITY_DRIFT'
  WHEN applied=11 THEN 'S05_REPEAT_SCHEMA_COMPLETE_RELEASE_NOT_AUTHORIZED'
  WHEN applied=0 THEN 'BLOCKED_S05_NOT_APPLIED'
  ELSE 'BLOCKED_S05_REVISION_CHAIN_PARTIAL'
 END AS status,
 false AS production_authorized
FROM evidence;
COMMIT;
