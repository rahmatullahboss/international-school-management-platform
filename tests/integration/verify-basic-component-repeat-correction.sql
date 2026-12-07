\set ON_ERROR_STOP on
-- Signed synthetic second correction. BASIC-35 first approved correction
-- and BASIC-36 positive family identity fixture must exist.
DO $repeat$
DECLARE
 tid uuid:='95000000-0000-4000-8000-000000000001';
 campus uuid:='95000000-0000-4000-8000-000000000003';
 teacher uuid:='99000000-0000-4000-8000-000000000008';
 approver uuid:='97000000-0000-4000-8000-000000000099';
 exam_value uuid; student uuid; subject_value uuid; released_hash text;
 original_snapshot uuid; revision1_snapshot uuid; revision2_snapshot uuid;
 source jsonb; req_payload jsonb; decision_payload jsonb; answer jsonb;
 first_hash text; second_hash text; version_value bigint;
 request_value uuid; old_grade numeric; original_grade numeric;
 before_count integer; after_count integer; family jsonb; published jsonb;
BEGIN
 SELECT e.exam_id,release.evidence_hash INTO exam_value,released_hash
 FROM academics.basic_exam e JOIN academics.basic_exam_result_release release USING(tenant_id,exam_id)
 WHERE e.tenant_id=tid AND e.title='S05 atomic publication E2E QA';
 SELECT student_profile_id INTO student FROM academics.basic_exam_candidate
 WHERE tenant_id=tid AND exam_id=exam_value AND roll=2;
 SELECT subject_id INTO subject_value FROM academics.basic_exam_subject
 WHERE tenant_id=tid AND exam_id=exam_value LIMIT 1;
 SELECT snapshot_id INTO original_snapshot FROM academics.basic_exam_result_subject
 WHERE tenant_id=tid AND exam_id=exam_value
  AND student_profile_id=student AND subject_id=subject_value;
 SELECT revised_snapshot_id,revision_hash INTO revision1_snapshot,first_hash
 FROM academics.basic_exam_component_correction_decision
 WHERE tenant_id=tid AND exam_id=exam_value AND student_profile_id=student
  AND subject_id=subject_value AND decision='approved';
 SELECT calculated_percent INTO original_grade
 FROM gradebook.grade_calculation_snapshot WHERE tenant_id=tid AND snapshot_id=original_snapshot;
 IF revision1_snapshot IS NULL OR original_grade<>91 THEN
  RAISE EXCEPTION 'first immutable correction was not ready'; END IF;
 SELECT count(*) INTO before_count FROM gradebook.grade_calculation_snapshot WHERE tenant_id=tid;
 source:=platform.basic_exam_component_marks(teacher,'correction-source',
  jsonb_build_object('examId',exam_value,'subjectId',subject_value,'studentId',student,
  'code','WRITTEN'),'');
 IF source->>'ok' IS DISTINCT FROM 'true'
  OR (source->>'sourceRevision')::int<>1
  OR (source->>'score')::numeric<>66
  OR source->>'expectedSourceHash' IS DISTINCT FROM first_hash
  OR source->>'releaseHash' IS DISTINCT FROM released_hash
 THEN RAISE EXCEPTION 'teacher did not receive latest revision source %',source; END IF;
 version_value:=(source->>'expectedVersion')::bigint;
 req_payload:=jsonb_build_object(
  'examId',exam_value,'subjectId',subject_value,'studentId',student,
  'code','WRITTEN','state','scored','score',67,
  'reason','Second signed correction verified from latest published source',
  'expectedVersion',version_value,'releaseHash',released_hash,
  'expectedSourceHash',repeat('0',64));
 answer:=platform.basic_exam_component_marks(teacher,'correct-request',
  req_payload,'s05-basic37c-stale-source-001');
 IF answer->>'reason' IS DISTINCT FROM 'revision-conflict'
 THEN RAISE EXCEPTION 'stale teacher source accepted %',answer; END IF;
 req_payload:=req_payload||jsonb_build_object('expectedSourceHash',first_hash);
 answer:=platform.basic_exam_component_marks(teacher,'correct-request',
   req_payload,'s05-basic37c-second-request-001');
 IF answer->>'ok' IS DISTINCT FROM 'true' OR (answer->>'sourceRevision')::integer<>1
 THEN RAISE EXCEPTION 'second correction request failed %',answer; END IF;
 request_value:=(answer->>'requestId')::uuid;
 IF NOT EXISTS(SELECT 1 FROM academics.basic_exam_component_correction_link link
  WHERE link.tenant_id=tid AND link.request_id=request_value
   AND link.source_snapshot_id=revision1_snapshot
   AND link.source_hash=first_hash AND link.source_revision_seq=1)
 THEN RAISE EXCEPTION 'second request source was not chained to revision1'; END IF;
 answer:=platform.basic_exam_component_marks(teacher,'correct-request',
   req_payload,'s05-basic37c-second-request-001');
 IF answer->>'replayed' IS DISTINCT FROM 'true'
  OR answer->>'requestId' IS DISTINCT FROM request_value::text
 THEN RAISE EXCEPTION 'second request idempotency failed %',answer; END IF;
 answer:=platform.basic_exam_component_marks(teacher,'correct-request',
   req_payload||jsonb_build_object('score',68),
   's05-basic37c-second-request-001');
 IF answer->>'reason' IS DISTINCT FROM 'conflict'
 THEN RAISE EXCEPTION 'replayed key accepted changed second correction %',answer; END IF;
 decision_payload:=jsonb_build_object('examId',exam_value,'requestId',request_value,
  'decision','approved','note','Independent second correction approved',
  'expectedReleaseHash',released_hash);
 answer:=platform.basic_exam_component_marks(teacher,'correct-decide',
  decision_payload,'s05-basic37c-self-approval-001');
 IF answer->>'reason' IS DISTINCT FROM 'permission-denied'
 THEN RAISE EXCEPTION 'teacher approved own second correction %',answer; END IF;
 answer:=platform.basic_exam_component_marks(approver,'correct-decide',
  decision_payload,'s05-basic37c-second-approval-001');
 IF answer->>'ok' IS DISTINCT FROM 'true'
  OR answer->>'snapshotPublished' IS DISTINCT FROM 'true'
  OR (answer->>'revision')::integer<>2 OR length(answer->>'revisionHash')<>64
 THEN RAISE EXCEPTION 'second correction approval failed %',answer; END IF;
 second_hash:=answer->>'revisionHash';
 answer:=platform.basic_exam_component_marks(approver,'correct-decide',
  decision_payload,'s05-basic37c-second-approval-001');
 IF answer->>'replayed' IS DISTINCT FROM 'true'
  OR (answer->>'revision')::integer<>2
 THEN RAISE EXCEPTION 'second approval replay failed %',answer; END IF;
 SELECT revised_snapshot_id INTO revision2_snapshot
 FROM academics.basic_exam_component_correction_decision
 WHERE tenant_id=tid AND request_id=request_value AND decision='approved'
 AND revision_seq=2 AND source_snapshot_id=revision1_snapshot
 AND source_hash=first_hash AND source_revision_seq=1;
 IF revision2_snapshot IS NULL THEN RAISE EXCEPTION 'revision2 provenance not immutable'; END IF;
 SELECT calculated_percent INTO old_grade FROM gradebook.grade_calculation_snapshot
 WHERE tenant_id=tid AND snapshot_id=revision1_snapshot;
 IF old_grade<>92 OR
  NOT EXISTS(SELECT 1 FROM gradebook.grade_calculation_input i
   WHERE i.tenant_id=tid AND i.snapshot_id=revision1_snapshot AND i.raw_score=66)
  OR NOT EXISTS(SELECT 1 FROM gradebook.grade_calculation_input i
   WHERE i.tenant_id=tid AND i.snapshot_id=original_snapshot AND i.raw_score=65)
 THEN RAISE EXCEPTION 'old revisions mutated'; END IF;
 IF NOT EXISTS(SELECT 1 FROM gradebook.grade_calculation_input i
  WHERE i.tenant_id=tid AND i.snapshot_id=revision2_snapshot AND i.raw_score=67)
 THEN RAISE EXCEPTION 'revision2 new input missing'; END IF;
 SELECT count(*) INTO after_count FROM gradebook.grade_calculation_snapshot WHERE tenant_id=tid;
 IF after_count<>before_count+1 THEN RAISE EXCEPTION 'unexpected snapshots % -> %',before_count,after_count; END IF;
 answer:=platform.basic_exam_component_marks(teacher,'correction-source',
  jsonb_build_object('examId',exam_value,'subjectId',subject_value,'studentId',student,'code','WRITTEN'),'');
 IF answer->>'expectedSourceHash' IS DISTINCT FROM second_hash
  OR (answer->>'sourceRevision')::integer<>2
  OR (answer->>'score')::numeric<>67
 THEN RAISE EXCEPTION 'third correction source did not advance %',answer; END IF;
 answer:=platform.basic_exam_component_marks(teacher,'correct-request',
   req_payload,'s05-basic37c-old-approval-source-001');
 IF answer->>'reason' IS DISTINCT FROM 'revision-conflict'
 THEN RAISE EXCEPTION 'old approved source accepted again %',answer; END IF;
 published:=platform.basic_exam_component_marks(approver,'published-result',
  jsonb_build_object('examId',exam_value,'studentId',student),'');
 IF published->>'ok' IS DISTINCT FROM 'true'
  OR (published->>'revision')::integer<>2
  OR (published->'gpa'->>'gpa')::numeric<>5
  OR (SELECT count(*) FROM jsonb_array_elements(published->'subjects'))<>1
  OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(published->'subjects') subj
   JOIN LATERAL jsonb_array_elements(subj->'components') comp ON true
   WHERE comp->>'code'='WRITTEN' AND (comp->>'score')::numeric=67)
 THEN RAISE EXCEPTION 'latest corrected published subject not selected %',published; END IF;
 family:=platform.resolve_mobile_family_dashboard(
  'https://s05-family.synthetic.test','s05-signed-student',
  tid,campus,'student',student);
 IF family IS NULL OR family->'publishedExamReports'->0->>'examId' IS DISTINCT FROM exam_value::text
  OR (family->'publishedExamReports'->0->>'revision')::integer<>2
  OR (family->'publishedExamReports'->0->'gpa'->>'gpa')::numeric<>5
  OR (SELECT count(*) FROM jsonb_array_elements(family->'publishedExamReports'->0->'subjects'))<>1
  OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(family->'publishedExamReports'->0->'subjects') subj
   JOIN LATERAL jsonb_array_elements(subj->'components') comp ON true
   WHERE comp->>'code'='WRITTEN' AND (comp->>'score')::numeric=67)
 THEN RAISE EXCEPTION 'student revised GPA source wrong %',family; END IF;
END $repeat$;
SELECT 'S05 BASIC-37C signed 65 -> 66 -> 67 CAS, immutable receipt, GPA and student readback PASS' AS result;
