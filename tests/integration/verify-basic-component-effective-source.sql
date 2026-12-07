\set ON_ERROR_STOP on
-- Execute only after signed BASIC-33/34/35 E2E in network-isolated PostgreSQL.
DO $basic37a$
DECLARE
 tenant uuid:='95000000-0000-4000-8000-000000000001';
 exam_value uuid; subject_value uuid; corrected uuid; unchanged uuid;
 original_snapshot uuid; original_hash text; latest_hash text;
 result jsonb; before_count bigint;
BEGIN
 SELECT exam.exam_id,released.evidence_hash INTO exam_value,original_hash
 FROM academics.basic_exam exam
 JOIN academics.basic_exam_result_release released USING(tenant_id,exam_id)
 WHERE exam.tenant_id=tenant AND exam.title='S05 atomic publication E2E QA';
 SELECT subject.subject_id INTO subject_value
 FROM academics.basic_exam_subject subject
 WHERE subject.tenant_id=tenant AND subject.exam_id=exam_value LIMIT 1;
 SELECT student_profile_id INTO corrected FROM academics.basic_exam_candidate
 WHERE tenant_id=tenant AND exam_id=exam_value AND roll=2;
 SELECT student_profile_id INTO unchanged FROM academics.basic_exam_candidate
 WHERE tenant_id=tenant AND exam_id=exam_value AND roll=3;
 SELECT orig.snapshot_id INTO original_snapshot FROM academics.basic_exam_result_subject orig
 WHERE orig.tenant_id=tenant AND orig.exam_id=exam_value
 AND orig.subject_id=subject_value AND orig.student_profile_id=corrected;
 SELECT d.revision_hash INTO latest_hash FROM academics.basic_exam_component_correction_decision d
 WHERE d.tenant_id=tenant AND d.exam_id=exam_value AND d.subject_id=subject_value
 AND d.student_profile_id=corrected AND d.decision='approved'
 ORDER BY d.revision_seq DESC LIMIT 1;
 IF original_snapshot IS NULL OR original_hash IS NULL OR latest_hash IS NULL
 THEN RAISE EXCEPTION 'BASIC-35 signed source fixture missing'; END IF;
 SELECT count(*) INTO before_count FROM gradebook.grade_calculation_snapshot
 WHERE tenant_id=tenant;
 result:=academics.basic_exam_component_effective_source(
  tenant,exam_value,subject_value,corrected,'WRITTEN');
 IF result IS NULL OR result->>'sourceHash' IS DISTINCT FROM latest_hash
 OR result->>'originalReleaseHash' IS DISTINCT FROM original_hash
 OR (result->>'sourceRevision')::integer IS DISTINCT FROM 1
 OR (result->>'score')::numeric IS DISTINCT FROM 66
 OR result->>'state' IS DISTINCT FROM 'scored'
 OR result->>'snapshotId' IS NOT DISTINCT FROM original_snapshot::text
 OR result->>'readOnly' IS DISTINCT FROM 'true'
 THEN RAISE EXCEPTION 'approved revision source not selected %',result; END IF;
 result:=academics.basic_exam_component_effective_source(
  tenant,exam_value,subject_value,unchanged,'WRITTEN');
 IF result IS NULL OR (result->>'sourceRevision')::integer IS DISTINCT FROM 0
 OR result->>'sourceHash' IS DISTINCT FROM original_hash
 OR (result->>'score')::numeric IS DISTINCT FROM 60
 THEN RAISE EXCEPTION 'unmodified subject source not original %',result; END IF;
 IF academics.basic_exam_component_effective_source(
  '99300000-0000-4000-8000-000000000001'::uuid,exam_value,subject_value,corrected,'WRITTEN')
  IS NOT NULL OR academics.basic_exam_component_effective_source(
  tenant,exam_value,subject_value,corrected,'INVALID-COMPONENT')
  IS NOT NULL
 THEN RAISE EXCEPTION 'tenant/invalid component source was disclosed'; END IF;
 IF has_function_privilege('app_runtime',
   'academics.basic_exam_component_effective_source(uuid,uuid,uuid,uuid,text)','EXECUTE')
 OR has_function_privilege('app_production_runtime',
   'academics.basic_exam_component_effective_source(uuid,uuid,uuid,uuid,text)','EXECUTE')
 OR EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a
    WHERE p.oid='academics.basic_exam_component_effective_source(uuid,uuid,uuid,uuid,text)'::regprocedure
    AND a.grantee=0 AND a.privilege_type='EXECUTE')
 THEN RAISE EXCEPTION 'private source ACL widened'; END IF;
 IF (SELECT count(*) FROM gradebook.grade_calculation_snapshot WHERE tenant_id=tenant)<>before_count
 THEN RAISE EXCEPTION 'private effective source wrote snapshots'; END IF;
END $basic37a$;
SELECT 'BASIC-37A effective immutable revision readback and private ACL PASS' AS result;
