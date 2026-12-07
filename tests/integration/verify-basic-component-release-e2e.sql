\set ON_ERROR_STOP on
-- BASIC-33 full publication path: synthetic signed sessions, disposable PG18 only.
-- S04's existing policy setup was already verified in its own fixture.
-- This isolated fixture adds a newer immutable S04 revision without altering history.
DO $allocate$
DECLARE tid uuid:='95000000-0000-4000-8000-000000000001';
 section_value uuid:='96000000-0000-4000-8000-000000000015';
 course_value uuid:='99100000-0000-4000-8000-000000000001';
 program_value uuid; grade_value uuid; pol academics.basic_grade_course_policy%ROWTYPE;
 actor uuid:='97000000-0000-4000-8000-000000000099';
 assignment jsonb;
BEGIN
 SELECT m.program_version_id,m.grade_level_id INTO program_value,grade_value
 FROM student_lifecycle.basic_section_placement m
 WHERE m.tenant_id=tid AND m.section_id=section_value LIMIT 1;
 IF program_value IS NULL OR grade_value IS NULL THEN
  RAISE EXCEPTION 'S04 placement missing for signed release fixture'; END IF;
 SELECT * INTO pol FROM academics.basic_grade_course_policy
 WHERE tenant_id=tid AND program_version_id=program_value AND grade_level_id=grade_value FOR UPDATE;
 IF pol.policy_id IS NULL THEN
  INSERT INTO academics.basic_grade_course_policy(tenant_id,program_version_id,grade_level_id,revision,created_by,updated_by)
  VALUES(tid,program_value,grade_value,1,actor,actor) RETURNING * INTO pol;
 ELSE
  UPDATE academics.basic_grade_course_policy SET revision=revision+1,updated_by=actor,updated_at=clock_timestamp()
  WHERE tenant_id=tid AND policy_id=pol.policy_id RETURNING * INTO pol;
  DELETE FROM academics.basic_grade_course_assignment
  WHERE tenant_id=tid AND policy_id=pol.policy_id;
 END IF;
 INSERT INTO academics.basic_grade_course_assignment(tenant_id,policy_id,course_version_id,requirement)
 VALUES(tid,pol.policy_id,course_value,'required');
 assignment:=jsonb_build_array(jsonb_build_object('courseId',course_value,'requirement','required'));
 INSERT INTO academics.basic_grade_course_policy_revision(tenant_id,policy_id,revision,assignments,actor_account_id)
 VALUES(tid,pol.policy_id,pol.revision,assignment,actor);
END $allocate$;

SELECT set_config('school.s05_release_policy',(
 SELECT v.policy_version_id::text FROM gradebook.grading_policy_version v
 WHERE v.tenant_id='95000000-0000-4000-8000-000000000001'
 AND v.policy_key='school-config:COMPONENT30' LIMIT 1),false);
SET ROLE app_production_runtime;
DO $release$
DECLARE manager uuid:='96000000-0000-4000-8000-000000000001';
 approver uuid:='97000000-0000-4000-8000-000000000099';
 teacher uuid:='99000000-0000-4000-8000-000000000008';
 policy_id uuid:=current_setting('school.s05_release_policy')::uuid;
 exam_id uuid; subject_id uuid; student1 uuid; student2 uuid; student3 uuid;
 scope jsonb; res jsonb; roster jsonb; version_value bigint;
 components jsonb; written_version bigint; mcq_version bigint; stamp text;
 date_value date:=(clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date;
BEGIN
 res:=platform.basic_exams(manager,'create',
 jsonb_build_object('sectionId','96000000-0000-4000-8000-000000000015','title','S05 atomic publication E2E QA'),
 's05-final-e2e-exam-create-001');
 IF res->>'ok'<>'true' THEN RAISE EXCEPTION 'signed E2E exam create %',res; END IF;
 exam_id:=(res->>'examId')::uuid;scope:=jsonb_build_object('examId',exam_id);
 res:=platform.basic_exam_grading_policy(approver,'select',
 scope||jsonb_build_object('policyId',policy_id,'expectedVersion',0),'s05-final-e2e-policy-bind-001');
 IF res->>'ok'<>'true' THEN RAISE EXCEPTION 'signed E2E policy bind %',res; END IF;
 res:=platform.basic_exams(manager,'subject',
 scope||jsonb_build_object('version',1,'courseId','99100000-0000-4000-8000-000000000001',
  'teacherId','99000000-0000-4000-8000-000000000006','date',date_value,
  'startsAt','15:00','endsAt','16:00','maxMarks',100),'s05-final-e2e-subject-001');
 IF res->>'ok'<>'true' THEN RAISE EXCEPTION 'signed E2E subject setup %',res; END IF;
 subject_id:=(res->>'subjectId')::uuid;version_value:=(res->>'version')::bigint;
 res:=platform.basic_exams(approver,'detail',scope,'');
 SELECT jsonb_agg(x.value->>'studentId') INTO roster
 FROM jsonb_array_elements(res->'roster') x(value);
 SELECT (x.value->>'studentId')::uuid INTO student1
 FROM jsonb_array_elements(res->'roster') x(value) WHERE x.value->>'roll'='1';
 SELECT (x.value->>'studentId')::uuid INTO student2
 FROM jsonb_array_elements(res->'roster') x(value) WHERE x.value->>'roll'='2';
 SELECT (x.value->>'studentId')::uuid INTO student3
 FROM jsonb_array_elements(res->'roster') x(value) WHERE x.value->>'roll'='3';
 IF jsonb_array_length(roster)<>3 OR student1 IS NULL OR student2 IS NULL OR student3 IS NULL
 THEN RAISE EXCEPTION 'signed E2E roster incomplete %',res; END IF;
 res:=platform.basic_exams(approver,'publish',
 scope||jsonb_build_object('version',version_value,'studentIds',roster),'s05-final-e2e-publish-001');
 IF res->>'ok'<>'true' THEN RAISE EXCEPTION 'signed E2E exam publish %',res; END IF;
 res:=platform.basic_exam_component_marks(approver,'prepare',
 scope||jsonb_build_object('expectedVersion',version_value+1),'s05-final-e2e-prepare-001');
 IF res->>'ok'<>'true' THEN RAISE EXCEPTION 'signed E2E component prepare %',res; END IF;
 res:=platform.basic_exam_component_marks(teacher,'detail',
 scope||jsonb_build_object('subjectId',subject_id),'');
 components:=res->'components';
 SELECT (v->>'version')::bigint INTO written_version
 FROM jsonb_array_elements(components) v WHERE v->>'code'='WRITTEN';
 SELECT (v->>'version')::bigint INTO mcq_version
 FROM jsonb_array_elements(components) v WHERE v->>'code'='MCQ';
 IF written_version<>1 OR mcq_version<>1
 THEN RAISE EXCEPTION 'canonical component versions missing %',components; END IF;
 res:=platform.basic_exam_component_marks(teacher,'save',
 scope||jsonb_build_object('subjectId',subject_id,'code','WRITTEN','version',written_version,
 'lines',jsonb_build_array(
  jsonb_build_object('studentId',student1,'state','absent','score',NULL),
  jsonb_build_object('studentId',student2,'state','scored','score',65),
  jsonb_build_object('studentId',student3,'state','scored','score',60))),
 's05-final-e2e-written-001');
 IF res->>'ok'<>'true' THEN RAISE EXCEPTION 'E2E written score save %',res; END IF;
 res:=platform.basic_exam_component_marks(teacher,'save',
 scope||jsonb_build_object('subjectId',subject_id,'code','MCQ','version',mcq_version,
 'lines',jsonb_build_array(
  jsonb_build_object('studentId',student1,'state','scored','score',18),
  jsonb_build_object('studentId',student2,'state','scored','score',26),
  jsonb_build_object('studentId',student3,'state','scored','score',20))),
 's05-final-e2e-mcq-001');
 IF res->>'ok'<>'true' THEN RAISE EXCEPTION 'E2E MCQ score save %',res; END IF;
 res:=platform.basic_exam_component_marks(teacher,'release-plan',scope,'');
 IF res->>'reason'<>'permission-denied'
 THEN RAISE EXCEPTION 'teacher could approve own scores %',res; END IF;
 res:=platform.basic_exam_component_marks(approver,'release-plan',scope,'');
 IF res->>'ok'<>'true' OR res->>'snapshotPublished'<>'false'
 OR jsonb_array_length(res->'evidence'->'students')<>3
 OR jsonb_array_length(res->'evidence'->'subjects')<>3
 THEN RAISE EXCEPTION 'signed E2E release preview %',res; END IF;
 stamp:=res->>'evidenceHash';
 IF length(stamp)<>64 THEN RAISE EXCEPTION 'release evidence hash missing'; END IF;
 res:=platform.basic_exam_component_marks(approver,'finalize',
 scope||jsonb_build_object('evidenceHash',repeat('a',64)),'s05-final-e2e-stale-001');
 IF res->>'reason'<>'revision-conflict'
 THEN RAISE EXCEPTION 'stale hash accepted %',res; END IF;
 res:=platform.basic_exam_component_marks(approver,'finalize',
 scope||jsonb_build_object('evidenceHash',stamp),'s05-final-e2e-finalize-001');
 IF res->>'ok'<>'true' OR res->>'snapshotPublished'<>'true'
 OR (res->>'subjectSnapshotCount')::int<>3
 THEN RAISE EXCEPTION 'atomic release not committed %',res; END IF;
 res:=platform.basic_exam_component_marks(approver,'finalize',
 scope||jsonb_build_object('evidenceHash',stamp),'s05-final-e2e-finalize-001');
 IF res->>'replayed'<>'true' THEN RAISE EXCEPTION 'finalize replay not idempotent %',res; END IF;
 res:=platform.basic_exam_component_marks(approver,'published-result',
 scope||jsonb_build_object('studentId',student2),'');
 IF res->>'ok'<>'true' OR res->>'snapshotPublished'<>'true'
 OR res->'gpa'->>'status'<>'calculated' OR (res->'gpa'->>'gpa')::numeric<>5
 OR jsonb_array_length(res->'subjects')<>1
 OR jsonb_array_length(res->'subjects'->0->'components')<>2
 THEN RAISE EXCEPTION 'immutable published readback %',res; END IF;
 res:=platform.basic_exam_component_marks(approver,'published-result',
 scope||jsonb_build_object('studentId','96000000-0000-4000-8000-000000000002'),'');
 IF res->>'reason'<>'scope-not-found'
 THEN RAISE EXCEPTION 'foreign student result visible %',res; END IF;
 res:=platform.basic_exam_component_marks(teacher,'save',
 scope||jsonb_build_object('subjectId',subject_id,'code','WRITTEN','version',2,
 'lines',jsonb_build_array(jsonb_build_object('studentId',student2,'state','scored','score',66))),
 's05-final-e2e-post-lock-001');
 IF res->>'reason'<>'revision-conflict'
 THEN RAISE EXCEPTION 'teacher changed published score %',res; END IF;
END $release$;
RESET ROLE;
DO $audit$
DECLARE tid uuid:='95000000-0000-4000-8000-000000000001';
 e academics.basic_exam%ROWTYPE; n integer;
BEGIN
 SELECT * INTO e FROM academics.basic_exam WHERE tenant_id=tid AND title='S05 atomic publication E2E QA';
 IF e.exam_id IS NULL THEN RAISE EXCEPTION 'no released exam'; END IF;
 IF (SELECT count(*) FROM academics.basic_exam_result_release WHERE tenant_id=tid AND exam_id=e.exam_id)<>1
 OR (SELECT count(*) FROM academics.basic_exam_result_student WHERE tenant_id=tid AND exam_id=e.exam_id)<>3
 OR (SELECT count(*) FROM academics.basic_exam_result_subject WHERE tenant_id=tid AND exam_id=e.exam_id)<>3
 THEN RAISE EXCEPTION 'atomic release bridge counts'; END IF;
 SELECT count(*) INTO n FROM gradebook.grade_calculation_snapshot z
 WHERE z.tenant_id=tid AND z.section_id=e.section_id AND z.reporting_period_id=e.reporting_period_id;
 IF n<>3 THEN RAISE EXCEPTION 'canonical snapshot count %',n; END IF;
 SELECT count(*) INTO n FROM academics.basic_exam_result_subject sr
 JOIN gradebook.grade_calculation_input gi ON gi.tenant_id=sr.tenant_id AND gi.snapshot_id=sr.snapshot_id
 WHERE sr.tenant_id=tid AND sr.exam_id=e.exam_id;
 IF n<>6 THEN RAISE EXCEPTION 'canonical score input count %',n; END IF;
 SELECT count(*) INTO n FROM academics.basic_exam_result_subject sr
 JOIN gradebook.grade_publication pub ON pub.tenant_id=sr.tenant_id AND pub.snapshot_id=sr.snapshot_id
 WHERE sr.tenant_id=tid AND sr.exam_id=e.exam_id;
 IF n<>3 THEN RAISE EXCEPTION 'immutable grade publication count %',n; END IF;
 IF NOT EXISTS(SELECT 1 FROM gradebook.gradebook_lock l
 WHERE l.tenant_id=tid AND l.section_id=e.section_id
 AND l.reporting_period_id=e.reporting_period_id AND l.lock_state='locked')
 OR NOT EXISTS(SELECT 1 FROM records.reporting_period p
 WHERE p.tenant_id=tid AND p.reporting_period_id=e.reporting_period_id AND p.period_state='closed')
 THEN RAISE EXCEPTION 'atomic lock/close missing'; END IF;
END $audit$;
SELECT 'BASIC-33 full signed atomic publication and immutable readback PASS (isolated candidate only)' AS result;
