\set ON_ERROR_STOP on
-- Repeated correction changing the actual grade scale/GPA. No previous
-- publication or correction may be modified or duplicated.
DO $gradechange$
DECLARE
 tid uuid:='95000000-0000-4000-8000-000000000001';
 teacher uuid:='99000000-0000-4000-8000-000000000008';
 approver uuid:='97000000-0000-4000-8000-000000000099';
 exam_value uuid; student_value uuid; subject_value uuid;
 source jsonb; request jsonb; approval jsonb; published jsonb;
 source_hash_value text; original_hash text; previous_snapshot uuid;
 new_snapshot uuid; request_value uuid;
BEGIN
 SELECT e.exam_id,release.evidence_hash INTO exam_value,original_hash
 FROM academics.basic_exam e
 JOIN academics.basic_exam_result_release release USING(tenant_id,exam_id)
 WHERE e.tenant_id=tid AND e.title='S05 atomic publication E2E QA';
 SELECT student_profile_id INTO student_value FROM academics.basic_exam_candidate
 WHERE tenant_id=tid AND exam_id=exam_value AND roll=2;
 SELECT subject_id INTO subject_value FROM academics.basic_exam_subject
 WHERE tenant_id=tid AND exam_id=exam_value LIMIT 1;
 SELECT revised_snapshot_id INTO previous_snapshot
 FROM academics.basic_exam_component_correction_decision
 WHERE tenant_id=tid AND exam_id=exam_value AND student_profile_id=student_value
 AND subject_id=subject_value AND decision='approved' ORDER BY revision_seq DESC LIMIT 1;
 source:=platform.basic_exam_component_marks(teacher,'correction-source',
  jsonb_build_object('examId',exam_value,'subjectId',subject_value,
   'studentId',student_value,'code','WRITTEN'),'');
 source_hash_value:=source->>'expectedSourceHash';
 IF source->>'ok' IS DISTINCT FROM 'true' OR (source->>'sourceRevision')::integer<>2
  OR (source->>'score')::numeric<>67 OR length(source_hash_value)<>64
 THEN RAISE EXCEPTION 'third revision source missing %',source; END IF;
 request:=platform.basic_exam_component_marks(teacher,'correct-request',
  jsonb_build_object('examId',exam_value,'subjectId',subject_value,
   'studentId',student_value,'code','WRITTEN','state','scored','score',0,
   'reason','Third verified correction changes grade classification',
   'expectedVersion',(source->>'expectedVersion')::bigint,
   'releaseHash',original_hash,'expectedSourceHash',source_hash_value),
  's05-basic37c-gradechange-request-001');
 IF request->>'ok' IS DISTINCT FROM 'true' OR (request->>'sourceRevision')::integer<>2
 THEN RAISE EXCEPTION 'third correction request %',request; END IF;
 request_value:=(request->>'requestId')::uuid;
 approval:=platform.basic_exam_component_marks(approver,'correct-decide',
  jsonb_build_object('examId',exam_value,'requestId',request_value,
   'decision','approved','note','Independently verified grade-changing correction',
   'expectedReleaseHash',original_hash),
  's05-basic37c-gradechange-decision-001');
 IF approval->>'ok' IS DISTINCT FROM 'true'
  OR (approval->>'revision')::integer<>3
 THEN RAISE EXCEPTION 'third correction approval failed %',approval; END IF;
 SELECT revised_snapshot_id INTO new_snapshot FROM academics.basic_exam_component_correction_decision d
 WHERE d.tenant_id=tid AND d.request_id=request_value AND d.decision='approved'
 AND d.source_snapshot_id=previous_snapshot AND d.source_hash=source_hash_value AND d.source_revision_seq=2;
 IF new_snapshot IS NULL THEN RAISE EXCEPTION 'third revision source chain broken'; END IF;
 IF NOT EXISTS(SELECT 1 FROM gradebook.grade_calculation_input input
  WHERE input.tenant_id=tid AND input.snapshot_id=new_snapshot AND input.raw_score=0)
 THEN RAISE EXCEPTION 'grade-changing correction input not in new snapshot'; END IF;
 IF NOT EXISTS(SELECT 1 FROM gradebook.grade_calculation_input input
  WHERE input.tenant_id=tid AND input.snapshot_id=previous_snapshot AND input.raw_score=67)
 THEN RAISE EXCEPTION 'previous correction input overwritten'; END IF;
 published:=platform.basic_exam_component_marks(approver,'published-result',
  jsonb_build_object('examId',exam_value,'studentId',student_value),'');
 IF published->>'ok' IS DISTINCT FROM 'true'
 OR (published->>'revision')::integer<>3
 OR (published->'subjects'->0->>'passing')::boolean IS DISTINCT FROM false
 OR (published->'subjects'->0->>'gradePoint')::numeric<>0
 OR (published->'gpa'->>'status') IS DISTINCT FROM 'failed'
 OR (SELECT count(*) FROM jsonb_array_elements(published->'subjects'))<>1
 THEN RAISE EXCEPTION 'GPA did not reflect latest failing correction %',published; END IF;
END $gradechange$;
SELECT 'S05 BASIC-37C third correction grade-changing GPA and immutable prior snapshots PASS' AS result;
