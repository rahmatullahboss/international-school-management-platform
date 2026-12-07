\set ON_ERROR_STOP on
-- Candidate negative paths. Approved revision is deliberately unavailable.
DO $qa$
DECLARE res jsonb; eid uuid; sid uuid; tid uuid:='95000000-0000-4000-8000-000000000001';
 teacher uuid:='99000000-0000-4000-8000-000000000008';
 student uuid; before_count bigint;
BEGIN
 IF has_function_privilege('app_production_runtime',
 'academics.basic_exam_component_correction_hold()','EXECUTE')
 OR has_function_privilege('app_production_runtime',
  'academics.basic_exam_component_correction_request(uuid,jsonb,text)','EXECUTE')
 OR has_table_privilege('app_production_runtime','academics.basic_exam_component_correction_link','SELECT')
 THEN RAISE EXCEPTION 'private correction request boundary exposed'; END IF;
 SELECT e.exam_id INTO eid FROM academics.basic_exam e
 WHERE e.tenant_id=tid AND e.title='S05 signed component writer QA';
 SELECT b.subject_id INTO sid FROM academics.basic_exam_subject b
 WHERE b.tenant_id=tid AND b.exam_id=eid LIMIT 1;
 SELECT x.student_profile_id INTO student FROM academics.basic_exam_candidate x
 WHERE x.tenant_id=tid AND x.exam_id=eid LIMIT 1;
 IF eid IS NULL OR sid IS NULL OR student IS NULL THEN RAISE EXCEPTION 'synthetic fixture missing'; END IF;
 SELECT count(*) INTO before_count FROM gradebook.grade_change_request;
 res:=academics.basic_exam_component_correction_request(teacher,jsonb_build_object(
 'examId',eid,'subjectId',sid,'studentId',student,'code','WRITTEN','state','scored',
 'score',55,'expectedVersion',1,'reason','Correct recorded mark after review',
 'releaseHash',repeat('a',64)),'s05-component-correction-review-001');
 IF res->>'reason' IS DISTINCT FROM 'not-released'
 THEN RAISE EXCEPTION 'unpublished correction request accepted %',res; END IF;
 res:=academics.basic_exam_component_correction_request(teacher,jsonb_build_object(
 'examId',eid,'subjectId',sid,'studentId',student,'code','WRITTEN','state','scored',
 'score',55,'expectedVersion',1,'reason','short',
 'releaseHash',repeat('a',64)),'s05-component-correction-invalid-001');
 IF res->>'reason' IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'short reason %',res; END IF;
 res:=academics.basic_exam_component_correction_request(teacher,jsonb_build_object(
 'examId',eid,'subjectId',sid,'studentId',student,'code','WRITTEN','state',NULL,
 'score',55,'expectedVersion',1,'reason','Reason is sufficiently long',
 'releaseHash',repeat('a',64)),'s05-component-correction-state-001');
 IF res->>'reason' IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'null correction state %',res; END IF;
 IF (SELECT count(*) FROM gradebook.grade_change_request)<>before_count
 OR EXISTS(SELECT 1 FROM academics.basic_exam_component_correction_link)
 THEN RAISE EXCEPTION 'rejected request changed canonical evidence'; END IF;
END $qa$;
SELECT 'BASIC-34 private correction request, unapproved publication gate and ACL PASS' AS result;
