\set ON_ERROR_STOP on
-- BASIC-31 synthetic signed preparation and teacher-owned canonical gradebook writes.
-- Depends on BASIC-29/30 fixtures, never Production data.
SELECT set_config('school.s05_policy',(
 SELECT v.policy_version_id::text FROM gradebook.grading_policy_version v
 WHERE v.tenant_id='95000000-0000-4000-8000-000000000001'
 AND v.policy_key='school-config:COMPONENT30' LIMIT 1),false);
SET ROLE app_production_runtime;
DO $writer$
DECLARE
 manager uuid:='96000000-0000-4000-8000-000000000001';
 approver uuid:='97000000-0000-4000-8000-000000000099';
 teacher uuid:='99000000-0000-4000-8000-000000000008';
 denied uuid:='96000000-0000-4000-8000-000000000002';
 exam_value uuid; legacy_exam uuid; subject_value uuid; policy_value uuid:=current_setting('school.s05_policy')::uuid;
 student_one uuid; student_two uuid; student_three uuid;
 res jsonb; roster jsonb; scope jsonb; next_version bigint; component jsonb;
 written_id uuid; mcq_id uuid; written_version bigint; mcq_version bigint;
 written_lines jsonb; mcq_lines jsonb; wrong_lines jsonb;
 today date:=(clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date;
BEGIN
 res:=platform.basic_exam_marks(teacher,'list','{}','');
 SELECT (item.value->>'id')::uuid INTO legacy_exam
 FROM jsonb_array_elements(res->'exams') item(value)
 WHERE item.value->>'title'='বার্ষিক পরীক্ষা' LIMIT 1;
 IF legacy_exam IS NULL THEN RAISE EXCEPTION 'legacy marks fixture missing'; END IF;
 res:=platform.basic_exam_component_marks(teacher,'mode',
   jsonb_build_object('examId',legacy_exam),'');
 IF res->>'mode'<>'legacy' THEN RAISE EXCEPTION 'legacy exam mode changed %',res; END IF;
 res:=platform.basic_exams(manager,'create',
  '{"sectionId":"96000000-0000-4000-8000-000000000015","title":"S05 signed component writer QA"}',
  's05-writer-exam-create-001');
 IF res->>'ok'<>'true' THEN RAISE EXCEPTION 'create exam %',res; END IF;
 exam_value:=(res->>'examId')::uuid;
 scope:=jsonb_build_object('examId',exam_value);
 res:=platform.basic_exam_grading_policy(approver,'select',
  scope||jsonb_build_object('policyId',policy_value,'expectedVersion',0),
  's05-writer-bind-001');
 IF res->>'ok'<>'true' THEN RAISE EXCEPTION 'bind policy %',res; END IF;
 res:=platform.basic_exams(manager,'subject',
  scope||jsonb_build_object('version',1,
   'courseId','99100000-0000-4000-8000-000000000001',
   'teacherId','99000000-0000-4000-8000-000000000006',
   'date',today,'startsAt','15:00','endsAt','16:00','maxMarks',100),
  's05-writer-subject-001');
 IF res->>'ok'<>'true' THEN RAISE EXCEPTION 'subject create %',res; END IF;
 subject_value:=(res->>'subjectId')::uuid;
 next_version:=(res->>'version')::bigint;
 res:=platform.basic_exams(approver,'detail',scope,'');
 IF res->>'ok'<>'true' OR jsonb_array_length(res->'roster')<>3
 THEN RAISE EXCEPTION 'candidate roster %',res; END IF;
 SELECT jsonb_agg(item.value->>'studentId') INTO roster
 FROM jsonb_array_elements(res->'roster') item(value);
 SELECT (item.value->>'studentId')::uuid INTO student_one
 FROM jsonb_array_elements(res->'roster') item(value) WHERE item.value->>'roll'='1';
 SELECT (item.value->>'studentId')::uuid INTO student_two
 FROM jsonb_array_elements(res->'roster') item(value) WHERE item.value->>'roll'='2';
 SELECT (item.value->>'studentId')::uuid INTO student_three
 FROM jsonb_array_elements(res->'roster') item(value) WHERE item.value->>'roll'='3';
 IF student_one IS NULL OR student_two IS NULL OR student_three IS NULL
 THEN RAISE EXCEPTION 'candidate IDs missing'; END IF;
 res:=platform.basic_exams(approver,'publish',
  scope||jsonb_build_object('version',next_version,'studentIds',roster),
  's05-writer-publish-001');
 IF res->>'ok'<>'true' THEN RAISE EXCEPTION 'publish exam %',res; END IF;
 res:=platform.basic_exam_component_marks(teacher,'mode',scope,'');
 IF res->>'mode'<>'component' OR res->>'prepared'<>'false'
 THEN RAISE EXCEPTION 'bound published exam mode incorrect %',res; END IF;
 BEGIN
  PERFORM platform.basic_exam_marks(approver,'prepare',scope,'s05-writer-forbidden-raw-prepare');
  RAISE EXCEPTION 'raw prepare should throw an isolation guard';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'component-policy-requires-component-preparation' THEN RAISE; END IF;
 END;
 res:=platform.basic_exam_component_marks(denied,'prepare',
  scope||jsonb_build_object('expectedVersion',next_version+1),'s05-denied-prepare-001');
 IF res->>'reason'<>'permission-denied' THEN RAISE EXCEPTION 'unprivileged prepare accepted %',res; END IF;
 res:=platform.basic_exam_component_marks(teacher,'prepare',
  scope||jsonb_build_object('expectedVersion',next_version+1),'s05-teacher-prepare-001');
 IF res->>'reason'<>'permission-denied' THEN RAISE EXCEPTION 'teacher prepare accepted %',res; END IF;
 res:=platform.basic_exam_component_marks(approver,'prepare',
  scope||jsonb_build_object('expectedVersion',next_version+1),'s05-component-prepare-001');
 IF res->>'ok'<>'true' OR res->>'prepared'<>'true'
 THEN RAISE EXCEPTION 'component prepare failed %',res; END IF;
 res:=platform.basic_exam_component_marks(teacher,'mode',scope,'');
 IF res->>'mode'<>'component' OR res->>'prepared'<>'true'
 THEN RAISE EXCEPTION 'component mode after preparation %',res; END IF;
 res:=platform.basic_exam_component_marks(approver,'prepare',
  scope||jsonb_build_object('expectedVersion',next_version+1),'s05-component-prepare-001');
 IF res->>'replayed'<>'true' THEN RAISE EXCEPTION 'prepare idempotency replay %',res; END IF;
 res:=platform.basic_exam_component_marks(approver,'prepare',
  scope||jsonb_build_object('expectedVersion',next_version+1),'s05-component-stale-001');
 IF res->>'reason'<>'revision-conflict' THEN RAISE EXCEPTION 'prepare stale version %',res; END IF;
 res:=platform.basic_exam_component_marks(teacher,'detail',
  scope||jsonb_build_object('subjectId',subject_value),'');
 IF res->>'ok'<>'true' OR res->>'mode'<>'component'
 OR jsonb_array_length(res->'components')<>2
 THEN RAISE EXCEPTION 'teacher-scoped component detail %',res; END IF;
 FOR component IN SELECT value FROM jsonb_array_elements(res->'components') LOOP
  IF component->>'code'='WRITTEN' THEN
   written_id:=(component->>'assessmentId')::uuid;
   written_version:=(component->>'version')::bigint;
  ELSIF component->>'code'='MCQ' THEN
   mcq_id:=(component->>'assessmentId')::uuid;
   mcq_version:=(component->>'version')::bigint;
  END IF;
 END LOOP;
 IF written_id IS NULL OR mcq_id IS NULL OR written_version<>1 OR mcq_version<>1
 THEN RAISE EXCEPTION 'canonical assessment identities absent'; END IF;
 written_lines:=jsonb_build_array(
   jsonb_build_object('studentId',student_one,'state','absent','score',NULL),
   jsonb_build_object('studentId',student_two,'state','scored','score',65));
 mcq_lines:=jsonb_build_array(
   jsonb_build_object('studentId',student_one,'state','scored','score',18),
   jsonb_build_object('studentId',student_two,'state','scored','score',26));
 res:=platform.basic_exam_component_marks(approver,'save',scope||
  jsonb_build_object('subjectId',subject_value,'code','WRITTEN',
    'version',written_version,'lines',written_lines),'s05-admin-save-denied-001');
 IF res->>'reason'<>'permission-denied' THEN RAISE EXCEPTION 'admin impersonated teacher %',res; END IF;
 res:=platform.basic_exam_component_marks(teacher,'save',scope||
  jsonb_build_object('subjectId',subject_value,'code','WRITTEN',
    'version',written_version,'lines',
    jsonb_build_array(jsonb_build_object('studentId',student_two,'state','scored','score',71))),
    's05-writer-overmax-001');
 IF res->>'reason'<>'invalid' THEN RAISE EXCEPTION 'over max accepted %',res; END IF;
 res:=platform.basic_exam_component_marks(teacher,'save',scope||
  jsonb_build_object('subjectId',subject_value,'code','WRITTEN',
    'version',written_version,'lines',
    jsonb_build_array(jsonb_build_object('studentId',
       '96000000-0000-4000-8000-000000000002','state','scored','score',20))),
    's05-writer-forged-student-001');
 IF res->>'reason'<>'scope-not-found' THEN RAISE EXCEPTION 'forged student accepted %',res; END IF;
 res:=platform.basic_exam_component_marks(teacher,'save',scope||
  jsonb_build_object('subjectId',subject_value,'code','WRITTEN','version',written_version,
   'lines',jsonb_build_array(
    jsonb_build_object('studentId',student_two::text,'state','scored','score',65),
    jsonb_build_object('studentId',upper(student_two::text),'state','scored','score',66))),
  's05-writer-duplicate-uuid-001');
 IF res->>'reason'<>'invalid' THEN RAISE EXCEPTION 'duplicate UUID accepted %',res; END IF;
 res:=platform.basic_exam_component_marks(teacher,'save',scope||
  jsonb_build_object('subjectId',subject_value,'code','WRITTEN','version',written_version,
   'lines',written_lines),'s05-writer-written-001');
 IF res->>'ok'<>'true' OR res->>'version'<>'2'
 THEN RAISE EXCEPTION 'write canonical component scores %',res; END IF;
 res:=platform.basic_exam_component_marks(teacher,'save',scope||
  jsonb_build_object('subjectId',subject_value,'code','WRITTEN','version',written_version,
   'lines',written_lines),'s05-writer-written-001');
 IF res->>'replayed'<>'true' THEN RAISE EXCEPTION 'score idempotency replay %',res; END IF;
 res:=platform.basic_exam_component_marks(teacher,'save',scope||
  jsonb_build_object('subjectId',subject_value,'code','WRITTEN','version',written_version,
   'lines',written_lines),'s05-writer-written-stale-001');
 IF res->>'reason'<>'revision-conflict' THEN RAISE EXCEPTION 'stale teacher score %',res; END IF;
 res:=platform.basic_exam_component_marks(teacher,'save',scope||
  jsonb_build_object('subjectId',subject_value,'code','MCQ','version',mcq_version,
   'lines',mcq_lines),'s05-writer-mcq-001');
 IF res->>'ok'<>'true' THEN RAISE EXCEPTION 'MCQ component scores %',res; END IF;
 res:=platform.basic_exam_component_marks(teacher,'preview',scope||
  jsonb_build_object('subjectId',subject_value,'studentId',student_two),'');
 IF res->>'ok'<>'true' OR res->'preview'->>'status'<>'graded'
 OR (res->'preview'->>'percent')::numeric<>91 OR
 (res->'preview'->>'gradePoint')::numeric<>5 OR res->>'snapshotPublished'<>'false'
 THEN RAISE EXCEPTION 'signed weighted student grade preview %',res; END IF;
 res:=platform.basic_exam_component_marks(teacher,'preview',scope||
  jsonb_build_object('subjectId',subject_value,'studentId',student_one),'');
 IF res->>'ok'<>'true' OR res->'preview'->>'passing'<>'false'
 OR (res->'preview'->>'gradePoint')::numeric<>0 OR res->'preview'->>'label'<>'F'
 THEN RAISE EXCEPTION 'absent component pass bypass %',res; END IF;
 res:=platform.basic_exam_component_marks(teacher,'preview',scope||
  jsonb_build_object('subjectId',subject_value,'studentId',student_three),'');
 IF res->'preview'->>'status'<>'incomplete'
 THEN RAISE EXCEPTION 'blank marks silently defaulted to 0 %',res; END IF;
 res:=platform.basic_exam_component_marks(teacher,'approval-preview',scope,'');
 IF res->>'reason'<>'permission-denied'
 THEN RAISE EXCEPTION 'teacher accessed approval preflight %',res; END IF;
 res:=platform.basic_exam_component_marks(approver,'approval-preview',scope,'');
 IF res->>'ok'<>'true' OR res->>'ready'<>'false'
 OR (res->>'subjectCandidateCount')::int<>3 OR (res->>'incompleteCount')::int<>1
 OR (res->>'invalidCount')::int<>0 OR res->>'snapshotPublished'<>'false'
 THEN RAISE EXCEPTION 'incomplete approval preflight %',res; END IF;
 -- Complete the missing candidate in a rolled-back test subtransaction.
 BEGIN
  res:=platform.basic_exam_component_marks(teacher,'save',scope||jsonb_build_object(
   'subjectId',subject_value,'code','WRITTEN','version',2,'lines',
   jsonb_build_array(jsonb_build_object('studentId',student_three,'state','scored','score',60))),
   's05-writer-approval-written-001');
  IF res->>'ok'<>'true' THEN RAISE EXCEPTION 'approval fixture written %',res; END IF;
  res:=platform.basic_exam_component_marks(teacher,'save',scope||jsonb_build_object(
   'subjectId',subject_value,'code','MCQ','version',2,'lines',
   jsonb_build_array(jsonb_build_object('studentId',student_three,'state','scored','score',20))),
   's05-writer-approval-mcq-001');
  IF res->>'ok'<>'true' THEN RAISE EXCEPTION 'approval fixture mcq %',res; END IF;
  res:=platform.basic_exam_component_marks(approver,'approval-preview',scope,'');
  IF res->>'ok'<>'true' OR res->>'ready'<>'true'
   OR (res->>'incompleteCount')::int<>0 OR res->>'snapshotPublished'<>'false'
  THEN RAISE EXCEPTION 'completed approval preflight %',res; END IF;
  RAISE EXCEPTION 'rollback-preflight-fixture';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'rollback-preflight-fixture' THEN RAISE; END IF;
 END;
END $writer$;
RESET ROLE;
DO $evidence$
DECLARE
 tenant uuid:='95000000-0000-4000-8000-000000000001'; eid uuid; period_value uuid;
 student uuid; subject_value uuid; result_count integer;
BEGIN
 SELECT exam_id,reporting_period_id INTO eid,period_value FROM academics.basic_exam
 WHERE tenant_id=tenant AND title='S05 signed component writer QA';
 IF period_value IS NULL THEN RAISE EXCEPTION 'component reporting period missing'; END IF;
 IF EXISTS(SELECT 1 FROM academics.basic_exam_subject WHERE tenant_id=tenant
 AND exam_id=eid AND assessment_id IS NOT NULL)
 THEN RAISE EXCEPTION 'legacy raw assessment attached to component exam'; END IF;
 SELECT count(*) INTO result_count FROM gradebook.assessment_result r
 JOIN academics.basic_exam_component_assessment m ON m.tenant_id=r.tenant_id
 AND m.assessment_id=r.assessment_id
 JOIN academics.basic_exam_subject s ON s.tenant_id=m.tenant_id
 AND s.subject_id=m.subject_id WHERE s.tenant_id=tenant AND s.exam_id=eid;
 IF result_count<>4 THEN RAISE EXCEPTION 'canonical component score count %',result_count; END IF;
 IF EXISTS(SELECT 1 FROM gradebook.grade_calculation_snapshot z
 WHERE z.tenant_id=tenant AND z.reporting_period_id=period_value)
 OR EXISTS(SELECT 1 FROM gradebook.grade_publication pub
 JOIN gradebook.grade_calculation_snapshot z USING(tenant_id,snapshot_id)
 WHERE z.tenant_id=tenant AND z.reporting_period_id=period_value)
 THEN RAISE EXCEPTION 'component score writer published calculated grades'; END IF;
 IF has_function_privilege('app_production_runtime',
   'academics.basic_exam_subject_grade_preview(uuid,uuid,uuid,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'direct runtime preview exposed'; END IF;
END $evidence$;
DO $lock$
DECLARE tenant uuid:='95000000-0000-4000-8000-000000000001';
 eid uuid; section_value uuid; period_value uuid;
BEGIN
 SELECT exam_id,section_id,reporting_period_id INTO eid,section_value,period_value
 FROM academics.basic_exam WHERE tenant_id=tenant
 AND title='S05 signed component writer QA';
 IF period_value IS NULL THEN RAISE EXCEPTION 'signed component test period missing'; END IF;
 INSERT INTO gradebook.gradebook_lock(
  tenant_id,section_id,reporting_period_id,lock_state,locked_by,locked_at
 ) VALUES(tenant,section_value,period_value,'locked',
  '97000000-0000-4000-8000-000000000099',clock_timestamp());
END $lock$;
SET ROLE app_production_runtime;
DO $lock_writer$
DECLARE
 teacher uuid:='99000000-0000-4000-8000-000000000008';
 eid uuid; sid uuid; assessment_version bigint; student_value uuid;
 result jsonb;
BEGIN
 -- Runtime login can discover the scoped exam/subject through its signed read path.
 result:=platform.basic_exam_marks(teacher,'list','{}','');
 SELECT (line.value->>'id')::uuid INTO eid
 FROM jsonb_array_elements(result->'exams') line(value)
 WHERE line.value->>'title'='S05 signed component writer QA';
 IF eid IS NULL THEN RAISE EXCEPTION 'signed writer fixture missing from teacher list'; END IF;
 result:=platform.basic_exams(teacher,'detail',jsonb_build_object('examId',eid),'');
 SELECT (line.value->>'id')::uuid INTO sid
 FROM jsonb_array_elements(result->'subjects') line(value) LIMIT 1;
 result:=platform.basic_exam_component_marks(teacher,'detail',
   jsonb_build_object('examId',eid,'subjectId',sid),'');
 SELECT (line.value->>'version')::bigint INTO assessment_version
 FROM jsonb_array_elements(result->'components') line(value)
 WHERE line.value->>'code'='WRITTEN';
 SELECT (line.value->>'studentId')::uuid INTO student_value
 FROM jsonb_array_elements(result->'components'->0->'rows') line(value) LIMIT 1;
 IF assessment_version IS NULL OR student_value IS NULL THEN
  RAISE EXCEPTION 'locked fixture not visible to signed teacher'; END IF;
 result:=platform.basic_exam_component_marks(teacher,'save',jsonb_build_object(
   'examId',eid,'subjectId',sid,'code','WRITTEN','version',assessment_version,
   'lines',jsonb_build_array(jsonb_build_object(
     'studentId',student_value,'state','scored','score',12))),
  's05-writer-locked-save-001');
 IF result->>'reason'<>'revision-conflict' THEN
   RAISE EXCEPTION 'locked signed component score accepted %',result; END IF;
END $lock_writer$;
RESET ROLE;
SELECT 'BASIC-31: signed prepare/save, teacher scope, raw isolation, CAS/replay, absent/blank, GPA preview and no publication PASS' AS result;
