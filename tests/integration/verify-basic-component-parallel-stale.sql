\set ON_ERROR_STOP on
-- Two separate component corrections proposed against one source version:
-- approving one invalidates the other. Stale approval MUST fail; stale
-- rejection remains possible without writing a grade snapshot.
DO $parallel$
DECLARE
 tid uuid:='95000000-0000-4000-8000-000000000001';
 teacher uuid:='99000000-0000-4000-8000-000000000008';
 approver uuid:='97000000-0000-4000-8000-000000000099';
 exam_value uuid; subject_value uuid; student_value uuid;
 release_hash text; mcq_source jsonb; written_source jsonb;
 req_mcq jsonb; req_written jsonb; decision jsonb; result jsonb;
 mcq_id uuid; written_id uuid;
 snapshots_before bigint; snapshots_after bigint; student_result jsonb;
BEGIN
 SELECT exam.exam_id,release.evidence_hash INTO exam_value,release_hash
 FROM academics.basic_exam exam JOIN academics.basic_exam_result_release release
  ON release.tenant_id=exam.tenant_id AND release.exam_id=exam.exam_id
 WHERE exam.tenant_id=tid AND exam.title='S05 atomic publication E2E QA';
 SELECT student_profile_id INTO student_value FROM academics.basic_exam_candidate
 WHERE tenant_id=tid AND exam_id=exam_value AND roll=2;
 SELECT subject_id INTO subject_value FROM academics.basic_exam_subject
 WHERE tenant_id=tid AND exam_id=exam_value LIMIT 1;
 mcq_source:=platform.basic_exam_component_marks(teacher,'correction-source',
  jsonb_build_object('examId',exam_value,'studentId',student_value,
   'subjectId',subject_value,'code','MCQ'),'');
 written_source:=platform.basic_exam_component_marks(teacher,'correction-source',
  jsonb_build_object('examId',exam_value,'studentId',student_value,
   'subjectId',subject_value,'code','WRITTEN'),'');
 IF mcq_source->>'ok' IS DISTINCT FROM 'true'
  OR written_source->>'ok' IS DISTINCT FROM 'true'
  OR (mcq_source->>'sourceRevision')::integer<>3
  OR mcq_source->>'expectedSourceHash' IS DISTINCT FROM written_source->>'expectedSourceHash'
  OR (mcq_source->>'score')::numeric<>26
  OR (written_source->>'score')::numeric<>0
 THEN RAISE EXCEPTION 'common source revision3 unavailable % %',mcq_source,written_source; END IF;
 req_mcq:=platform.basic_exam_component_marks(teacher,'correct-request',
  jsonb_build_object('examId',exam_value,'subjectId',subject_value,
    'studentId',student_value,'code','MCQ','state','scored','score',27,
    'reason','Parallel evidence review changed MCQ score',
    'expectedVersion',(mcq_source->>'expectedVersion')::bigint,
    'releaseHash',release_hash,'expectedSourceHash',mcq_source->>'expectedSourceHash'),
  's05-basic37c-pending-mcq-001');
 req_written:=platform.basic_exam_component_marks(teacher,'correct-request',
  jsonb_build_object('examId',exam_value,'subjectId',subject_value,
    'studentId',student_value,'code','WRITTEN','state','scored','score',1,
    'reason','Parallel evidence review changed written score',
    'expectedVersion',(written_source->>'expectedVersion')::bigint,
    'releaseHash',release_hash,'expectedSourceHash',written_source->>'expectedSourceHash'),
  's05-basic37c-pending-written-001');
 IF req_mcq->>'ok' IS DISTINCT FROM 'true'
 OR req_written->>'ok' IS DISTINCT FROM 'true'
 THEN RAISE EXCEPTION 'parallel pending component requests failed % %',req_mcq,req_written; END IF;
 mcq_id:=(req_mcq->>'requestId')::uuid;
 written_id:=(req_written->>'requestId')::uuid;
 SELECT count(*) INTO snapshots_before FROM gradebook.grade_calculation_snapshot WHERE tenant_id=tid;
 decision:=platform.basic_exam_component_marks(approver,'correct-decide',
  jsonb_build_object('examId',exam_value,'requestId',written_id,'decision','approved',
   'note','Independent review approved newer written evidence',
   'expectedReleaseHash',release_hash),
  's05-basic37c-parallel-written-approve-001');
 IF decision->>'ok' IS DISTINCT FROM 'true' OR (decision->>'revision')::integer<>4
 THEN RAISE EXCEPTION 'first of parallel requests not approved %',decision; END IF;
 SELECT count(*) INTO snapshots_after FROM gradebook.grade_calculation_snapshot WHERE tenant_id=tid;
 IF snapshots_after<>snapshots_before+1
 THEN RAISE EXCEPTION 'parallel first approval did not insert exactly one snapshot'; END IF;
 decision:=platform.basic_exam_component_marks(approver,'correct-decide',
  jsonb_build_object('examId',exam_value,'requestId',mcq_id,'decision','approved',
   'note','Wrong stale MCQ approval must be denied',
   'expectedReleaseHash',release_hash),
  's05-basic37c-parallel-stale-mcq-approve-001');
 IF decision->>'reason' IS DISTINCT FROM 'revision-conflict'
 THEN RAISE EXCEPTION 'stale MCQ request incorrectly approved %',decision; END IF;
 IF (SELECT count(*) FROM gradebook.grade_calculation_snapshot WHERE tenant_id=tid)<>snapshots_after
 THEN RAISE EXCEPTION 'stale approval created an extra snapshot'; END IF;
 decision:=platform.basic_exam_component_marks(approver,'correct-decide',
  jsonb_build_object('examId',exam_value,'requestId',mcq_id,'decision','rejected',
   'note','Source superseded by a newer approved subject publication',
   'expectedReleaseHash',release_hash),
  's05-basic37c-parallel-stale-mcq-reject-001');
 IF decision->>'ok' IS DISTINCT FROM 'true' OR decision->>'snapshotPublished' IS DISTINCT FROM 'false'
  OR NOT EXISTS(SELECT 1 FROM gradebook.grade_change_request r
    WHERE r.tenant_id=tid AND r.request_id=mcq_id AND r.request_status='rejected')
 THEN RAISE EXCEPTION 'stale pending request could not be safely rejected %',decision; END IF;
 IF (SELECT count(*) FROM gradebook.grade_calculation_snapshot WHERE tenant_id=tid)<>snapshots_after
 THEN RAISE EXCEPTION 'stale rejection created a snapshot'; END IF;
 student_result:=platform.basic_exam_component_marks(approver,'published-result',
  jsonb_build_object('examId',exam_value,'studentId',student_value),'');
 IF student_result->>'ok' IS DISTINCT FROM 'true'
 OR (student_result->>'revision')::integer<>4
 OR (SELECT count(*) FROM jsonb_array_elements(student_result->'subjects'))<>1
 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(student_result->'subjects') s
  JOIN LATERAL jsonb_array_elements(s->'components') c ON true
  WHERE c->>'code'='WRITTEN' AND (c->>'score')::numeric=1)
 THEN RAISE EXCEPTION 'parallel event duplicated subject or lost latest revision %',student_result; END IF;
END $parallel$;
SELECT 'S05 BASIC-37C concurrent-source parallel requests / stale approval rejected / stale rejection PASS' AS result;
