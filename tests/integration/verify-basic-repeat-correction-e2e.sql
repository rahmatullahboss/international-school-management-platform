\set ON_ERROR_STOP on
-- Runs after BASIC-33/34/35/36/37A/37B signed fixtures in a disposable PG17/18 DB.
-- First revision already published Written 65 -> 66 for roll 2.
DO $repeat$
DECLARE
 tid uuid:='95000000-0000-4000-8000-000000000001';
 campus uuid:='95000000-0000-4000-8000-000000000003';
 teacher uuid:='99000000-0000-4000-8000-000000000008';
 approver uuid:='97000000-0000-4000-8000-000000000099';
 exam_value uuid; student uuid; subject_value uuid; original_hash text;
 source jsonb; data jsonb; res jsonb; published jsonb;
 first_snapshot uuid; second_snapshot uuid; original_snapshot uuid;
 first_revision text; second_revision text;
 request_value uuid; before_count bigint; after_count bigint;
 family jsonb; report jsonb;
BEGIN
 SELECT e.exam_id,release.evidence_hash INTO exam_value,original_hash
 FROM academics.basic_exam e JOIN academics.basic_exam_result_release release USING(tenant_id,exam_id)
 WHERE e.tenant_id=tid AND e.title='S05 atomic publication E2E QA';
 SELECT student_profile_id INTO student FROM academics.basic_exam_candidate
 WHERE tenant_id=tid AND exam_id=exam_value AND roll=2;
 SELECT subject_id INTO subject_value FROM academics.basic_exam_subject
 WHERE tenant_id=tid AND exam_id=exam_value LIMIT 1;
 SELECT original.snapshot_id INTO original_snapshot
 FROM academics.basic_exam_result_subject original
 WHERE original.tenant_id=tid AND original.exam_id=exam_value
  AND original.subject_id=subject_value AND original.student_profile_id=student;
 SELECT revised_snapshot_id,revision_hash INTO first_snapshot,first_revision
 FROM academics.basic_exam_component_correction_decision d
 WHERE d.tenant_id=tid AND d.exam_id=exam_value AND d.subject_id=subject_value
  AND d.student_profile_id=student AND d.decision='approved' AND d.revision_seq=1;
 IF first_snapshot IS NULL OR first_revision IS NULL OR original_snapshot IS NULL
 THEN RAISE EXCEPTION 'original first approved revision fixture missing'; END IF;
 SELECT count(*) INTO before_count FROM gradebook.grade_calculation_snapshot
 WHERE tenant_id=tid AND student_profile_id=student;
 source:=platform.basic_exam_component_marks(teacher,'correction-source',
  jsonb_build_object('examId',exam_value,'subjectId',subject_value,
    'studentId',student,'code','WRITTEN'),'');
 IF source->>'ok' IS DISTINCT FROM 'true' OR (source->>'sourceRevision')::integer<>1
  OR source->>'expectedSourceHash' IS DISTINCT FROM first_revision
  OR source->>'releaseHash' IS DISTINCT FROM original_hash
  OR (source->>'score')::numeric<>66
 THEN RAISE EXCEPTION 'effective teacher correction source invalid %',source; END IF;
 data:=jsonb_build_object('examId',exam_value,'subjectId',subject_value,
  'studentId',student,'code','WRITTEN','state','scored','score',67,
  'reason','Second independently reviewed correction after publication',
  'expectedVersion',(source->>'expectedVersion')::bigint,'releaseHash',original_hash);
 res:=platform.basic_exam_component_marks(teacher,'correct-request',data,
  's05-repeat-missing-source-sha-001');
 IF res->>'reason' IS DISTINCT FROM 'revision-conflict'
 THEN RAISE EXCEPTION 'unsigned second source accepted %',res; END IF;
 res:=platform.basic_exam_component_marks(teacher,'correct-request',
  data||jsonb_build_object('expectedSourceHash',original_hash),
  's05-repeat-stale-source-sha-001');
 IF res->>'reason' IS DISTINCT FROM 'revision-conflict'
 THEN RAISE EXCEPTION 'stale original source accepted %',res; END IF;
 data:=data||jsonb_build_object('expectedSourceHash',first_revision);
 res:=platform.basic_exam_component_marks(teacher,'correct-request',data,'s05-repeat-request-001');
 IF res->>'ok' IS DISTINCT FROM 'true' OR res->>'status' IS DISTINCT FROM 'pending'
  OR (res->>'sourceRevision')::integer<>1
 THEN RAISE EXCEPTION 'second signed request failed %',res; END IF;
 request_value:=(res->>'requestId')::uuid;
 IF NOT EXISTS(SELECT 1 FROM academics.basic_exam_component_correction_link link
   WHERE link.tenant_id=tid AND link.request_id=request_value
    AND link.source_snapshot_id=first_snapshot
    AND link.source_hash=first_revision AND link.source_revision_seq=1)
 THEN RAISE EXCEPTION 'second signed request source/CAS not recorded'; END IF;
 res:=platform.basic_exam_component_marks(teacher,'correct-request',data,'s05-repeat-request-001');
 IF res->>'replayed' IS DISTINCT FROM 'true' OR res->>'requestId' IS DISTINCT FROM request_value::text
 THEN RAISE EXCEPTION 'repeat request replay mismatch %',res; END IF;
 res:=platform.basic_exam_component_marks(teacher,'correct-request',
  data||jsonb_build_object('score',68),'s05-repeat-pending-conflict-001');
 IF res->>'reason' IS DISTINCT FROM 'pending-correction'
 THEN RAISE EXCEPTION 'parallel pending changed request was accepted %',res; END IF;

 data:=jsonb_build_object('examId',exam_value,'requestId',request_value,'decision','approved',
   'note','Second correction independently approved after full source review',
   'expectedReleaseHash',original_hash);
 res:=platform.basic_exam_component_marks(teacher,'correct-decide',data,
  's05-repeat-teacher-self-approve-001');
 IF res->>'reason' IS DISTINCT FROM 'permission-denied'
 THEN RAISE EXCEPTION 'teacher self-approved second correction %',res; END IF;
 res:=platform.basic_exam_component_marks(approver,'correct-decide',data,
   's05-repeat-approved-002');
 IF res->>'ok' IS DISTINCT FROM 'true' OR res->>'snapshotPublished' IS DISTINCT FROM 'true'
  OR (res->>'revision')::integer<>2 OR length(res->>'revisionHash')<>64
 THEN RAISE EXCEPTION 'second independent approval failed %',res; END IF;
 second_revision:=res->>'revisionHash';
 SELECT revised_snapshot_id INTO second_snapshot
 FROM academics.basic_exam_component_correction_decision
 WHERE tenant_id=tid AND request_id=request_value;
 IF second_snapshot IS NULL OR second_snapshot=first_snapshot
 THEN RAISE EXCEPTION 'second immutable snapshot missing'; END IF;
 res:=platform.basic_exam_component_marks(approver,'correct-decide',data,
   's05-repeat-approved-002');
 IF res->>'replayed' IS DISTINCT FROM 'true' OR (res->>'revision')::integer<>2
 THEN RAISE EXCEPTION 'second approval replay mismatch %',res; END IF;
 SELECT count(*) INTO after_count FROM gradebook.grade_calculation_snapshot
 WHERE tenant_id=tid AND student_profile_id=student;
 IF after_count<>before_count+1
  OR NOT EXISTS(SELECT 1 FROM gradebook.grade_calculation_input i
      WHERE i.tenant_id=tid AND i.snapshot_id=original_snapshot AND i.raw_score=65)
  OR NOT EXISTS(SELECT 1 FROM gradebook.grade_calculation_input i
      WHERE i.tenant_id=tid AND i.snapshot_id=first_snapshot AND i.raw_score=66)
  OR NOT EXISTS(SELECT 1 FROM gradebook.grade_calculation_input i
      WHERE i.tenant_id=tid AND i.snapshot_id=second_snapshot AND i.raw_score=67)
 THEN RAISE EXCEPTION 'original or first revision mutated, or second snapshot missing'; END IF;
 IF NOT EXISTS(SELECT 1 FROM academics.basic_exam_component_correction_decision d
  WHERE d.tenant_id=tid AND d.request_id=request_value
   AND d.source_snapshot_id=first_snapshot AND d.source_hash=first_revision
   AND d.source_revision_seq=1 AND d.revision_hash=second_revision
   AND d.revision_seq=2)
 THEN RAISE EXCEPTION 'immutable second revision provenance chain mismatched'; END IF;

 published:=platform.basic_exam_component_marks(approver,'published-result',
  jsonb_build_object('examId',exam_value,'studentId',student),'');
 IF published->>'ok' IS DISTINCT FROM 'true'
  OR (published->>'revision')::integer<>2
  OR published->>'revisionHash' IS DISTINCT FROM second_revision
  OR (published->'gpa'->>'gpa')::numeric<>5
  OR jsonb_array_length(published->'subjects')<>(
      SELECT count(*) FROM academics.basic_exam_subject WHERE tenant_id=tid AND exam_id=exam_value)
  OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(published->'subjects') one_subject
    JOIN LATERAL jsonb_array_elements(one_subject->'components') input ON true
    WHERE input->>'code'='WRITTEN' AND (input->>'score')::numeric=67)
 THEN RAISE EXCEPTION 'second revision readback/GPA/subject dedupe failed %',published; END IF;
 source:=platform.basic_exam_component_marks(teacher,'correction-source',
  jsonb_build_object('examId',exam_value,'subjectId',subject_value,
    'studentId',student,'code','WRITTEN'),'');
 IF source->>'expectedSourceHash' IS DISTINCT FROM second_revision
  OR (source->>'sourceRevision')::integer<>2 OR (source->>'score')::numeric<>67
 THEN RAISE EXCEPTION 'teacher did not receive latest second revision source %',source; END IF;
 res:=platform.basic_exam_component_marks(teacher,'correct-request',
  jsonb_build_object('examId',exam_value,'subjectId',subject_value,
    'studentId',student,'code','WRITTEN','state','scored','score',68,
    'reason','Stale version intentionally refused after another approval',
    'expectedVersion',(source->>'expectedVersion')::bigint,
    'releaseHash',original_hash,'expectedSourceHash',first_revision),
  's05-repeat-reused-stale-source-sha-001');
 IF res->>'reason' IS DISTINCT FROM 'revision-conflict'
 THEN RAISE EXCEPTION 'stale second revision source accepted %',res; END IF;
 family:=platform.resolve_mobile_family_dashboard('https://s05-family.synthetic.test',
   's05-signed-student',tid,campus,'student',student);
 report:=family->'publishedExamReports'->0;
 IF report IS NULL OR (report->>'revision')::integer<>2
  OR report->>'revisionHash' IS DISTINCT FROM second_revision
  OR (report->'gpa'->>'gpa')::numeric<>5
  OR jsonb_array_length(report->'subjects')<>(
      SELECT count(*) FROM academics.basic_exam_subject WHERE tenant_id=tid AND exam_id=exam_value)
  OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(report->'subjects') one_subject
    JOIN LATERAL jsonb_array_elements(one_subject->'components') input ON true
    WHERE input->>'code'='WRITTEN' AND (input->>'score')::numeric=67)
 THEN RAISE EXCEPTION 'verified self latest published marks/GPA were not selected %',report; END IF;
 -- BASIC-36 earlier revoked this synthetic guardian. Re-enable only for
 -- a second-revision acceptance, then re-revoke immediately.
 UPDATE people.guardian_student_authority SET portal_access=true
 WHERE tenant_id=tid
  AND guardian_person_id='97200000-0000-4000-8000-000000000009'::uuid
  AND student_person_id=(SELECT person_id FROM student_lifecycle.student_profile
      WHERE tenant_id=tid AND student_profile_id=student);
 IF NOT FOUND THEN RAISE EXCEPTION 'verified guardian fixture missing'; END IF;
 family:=platform.resolve_mobile_family_dashboard('https://s05-family.synthetic.test',
   's05-signed-guardian',tid,campus,'guardian',student);
 report:=family->'publishedExamReports'->0;
 IF report IS NULL OR (report->>'revision')::integer<>2
  OR report->>'revisionHash' IS DISTINCT FROM second_revision
  OR (report->'gpa'->>'gpa')::numeric<>5
  OR jsonb_array_length(report->'subjects')<>(
       SELECT count(*) FROM academics.basic_exam_subject WHERE tenant_id=tid AND exam_id=exam_value)
  OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(report->'subjects') one_subject
    JOIN LATERAL jsonb_array_elements(one_subject->'components') input ON true
    WHERE input->>'code'='WRITTEN' AND (input->>'score')::numeric=67)
  OR report ? 'requestedBy' OR report ? 'decisionNote' OR report ? 'audit'
 THEN RAISE EXCEPTION 'guardian latest revision or private-data boundary failed %',report; END IF;
 IF platform.resolve_mobile_family_dashboard('https://s05-family.synthetic.test',
   's05-signed-guardian',tid,'95000000-0000-4000-8000-000000000009'::uuid,'guardian',student)
   IS NOT NULL
 THEN RAISE EXCEPTION 'guardian cross-campus second revision exposed'; END IF;
 UPDATE people.guardian_student_authority SET portal_access=false
 WHERE tenant_id=tid
  AND guardian_person_id='97200000-0000-4000-8000-000000000009'::uuid
  AND student_person_id=(SELECT person_id FROM student_lifecycle.student_profile
      WHERE tenant_id=tid AND student_profile_id=student);
 IF platform.resolve_mobile_family_dashboard('https://s05-family.synthetic.test',
   's05-signed-guardian',tid,campus,'guardian',student) IS NOT NULL
 THEN RAISE EXCEPTION 'revoked guardian read second revision'; END IF;
END $repeat$;
-- Simulate two pending component requests on the same published source.
-- Approving the first must stale the other, and this transaction rolls back
-- so the tested final public history still ends at revision 2.
BEGIN;
DO $same_source_race$
DECLARE
 tid uuid:='95000000-0000-4000-8000-000000000001';
 teacher uuid:='99000000-0000-4000-8000-000000000008';
 approver uuid:='97000000-0000-4000-8000-000000000099';
 exam_value uuid; student uuid; subject_value uuid;
 written jsonb; mcq jsonb; req_w uuid; req_m uuid; res jsonb;
 release_hash text; request_data jsonb; count_after bigint;
BEGIN
 SELECT e.exam_id,release.evidence_hash INTO exam_value,release_hash
 FROM academics.basic_exam e JOIN academics.basic_exam_result_release release USING(tenant_id,exam_id)
 WHERE e.tenant_id=tid AND e.title='S05 atomic publication E2E QA';
 SELECT student_profile_id INTO student FROM academics.basic_exam_candidate
 WHERE tenant_id=tid AND exam_id=exam_value AND roll=2;
 SELECT subject_id INTO subject_value FROM academics.basic_exam_subject
 WHERE tenant_id=tid AND exam_id=exam_value LIMIT 1;
 written:=platform.basic_exam_component_marks(teacher,'correction-source',
  jsonb_build_object('examId',exam_value,'subjectId',subject_value,
    'studentId',student,'code','WRITTEN'),'');
 mcq:=platform.basic_exam_component_marks(teacher,'correction-source',
  jsonb_build_object('examId',exam_value,'subjectId',subject_value,
    'studentId',student,'code','MCQ'),'');
 IF written->>'ok' IS DISTINCT FROM 'true' OR mcq->>'ok' IS DISTINCT FROM 'true'
  OR (written->>'sourceRevision')::int<>2
  OR mcq->>'expectedSourceHash' IS DISTINCT FROM written->>'expectedSourceHash'
 THEN RAISE EXCEPTION 'same-subject multi-component source missing % %',written,mcq; END IF;
 request_data:=jsonb_build_object('examId',exam_value,'subjectId',subject_value,
    'studentId',student,'code','WRITTEN','state','scored','score',68,
    'reason','Synthetic parallel review of Written assessment component',
    'expectedVersion',(written->>'expectedVersion')::bigint,'releaseHash',release_hash,
    'expectedSourceHash',written->>'expectedSourceHash');
 res:=platform.basic_exam_component_marks(teacher,'correct-request',
   request_data,'s05-repeat-race-written-001');
 IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'first race request %',res; END IF;
 req_w:=(res->>'requestId')::uuid;
 request_data:=jsonb_build_object('examId',exam_value,'subjectId',subject_value,
    'studentId',student,'code','MCQ','state','scored','score',27,
    'reason','Synthetic parallel review of MCQ assessment component',
    'expectedVersion',(mcq->>'expectedVersion')::bigint,'releaseHash',release_hash,
    'expectedSourceHash',mcq->>'expectedSourceHash');
 res:=platform.basic_exam_component_marks(teacher,'correct-request',
   request_data,'s05-repeat-race-mcq-001');
 IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'second race request %',res; END IF;
 req_m:=(res->>'requestId')::uuid;
 res:=platform.basic_exam_component_marks(approver,'correct-decide',
    jsonb_build_object('examId',exam_value,'requestId',req_w,
      'decision','approved','note','Independent first parallel approval',
      'expectedReleaseHash',release_hash),'s05-repeat-race-approve-w-001');
 IF res->>'ok' IS DISTINCT FROM 'true' OR (res->>'revision')::int<>3
 THEN RAISE EXCEPTION 'first source revision must commit %',res; END IF;
 SELECT count(*) INTO count_after FROM gradebook.grade_calculation_snapshot
 WHERE tenant_id=tid AND student_profile_id=student;
 res:=platform.basic_exam_component_marks(approver,'correct-decide',
    jsonb_build_object('examId',exam_value,'requestId',req_m,
      'decision','approved','note','Independent stale parallel approval',
      'expectedReleaseHash',release_hash),'s05-repeat-race-approve-m-001');
 IF res->>'reason' IS DISTINCT FROM 'revision-conflict'
  OR EXISTS(SELECT 1 FROM academics.basic_exam_component_correction_decision
    WHERE tenant_id=tid AND request_id=req_m)
  OR (SELECT count(*) FROM gradebook.grade_calculation_snapshot
    WHERE tenant_id=tid AND student_profile_id=student)<>count_after
 THEN RAISE EXCEPTION 'stale parallel approval mutated gradebook %',res; END IF;
END $same_source_race$;
ROLLBACK;

SELECT 'S05 BASIC-37C 65→66→67 signed CAS/approval/immutable GPA/staff-family latest PASS' AS result;
