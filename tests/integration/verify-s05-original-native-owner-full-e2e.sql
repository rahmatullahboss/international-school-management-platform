\set ON_ERROR_STOP on
-- Disposable PG17/18 only: full signed original native Owner (real AAL1) result
-- publication and repeated correction; independent Teacher and AAL2 exam publisher.
-- Everything, including native accounts/roles/students/results, is rolled back.
BEGIN;
SET LOCAL statement_timeout='45s';
SET ROLE app_production_runtime;
DO $owner$
DECLARE
  digest text := repeat('7',64);
  pw text := 'scrypt:32768:8:3:'||repeat('e',32)||':'||repeat('f',64);
  email text := 's05-owner-full-e2e@example.test';
  native record; member record; own uuid:=gen_random_uuid();
  y uuid; t uuid; curriculum uuid; program uuid; course uuid; grade uuid; section_id uuid; res jsonb;
  nowday date := (clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date;
BEGIN
  IF NOT iam.school_native_begin(email,'S05 Full Owner School','Owner QA',digest)
    OR NOT iam.school_native_complete(digest,pw,NULL,NULL)
  THEN RAISE EXCEPTION 'native original Owner without MFA enrollment failed'; END IF;
  SELECT * INTO native FROM iam.school_native_lookup(email);
  SELECT * INTO member FROM iam.resolve_oidc_memberships('urn:ozzyl:school:identity',native.subject);
  IF native.mfa_envelope IS NOT NULL OR member.tenant_id IS NULL
  THEN RAISE EXCEPTION 'native owner provenance/credential mismatch'; END IF;
  IF NOT iam.school_native_admit_session(native.subject,pw,NULL,NULL,
      own,member.account_id,member.tenant_id,member.membership_id,
      member.campus_id,member.role_ids,clock_timestamp(),clock_timestamp()+interval '25 min')
  THEN RAISE EXCEPTION 'native original Owner AAL1 login failed'; END IF;
  IF (iam.evaluate_browser_permission(own,'academics.marks.approve')->>'reason') IS DISTINCT FROM 'step-up-required'
  THEN RAISE EXCEPTION 'Owner must retain genuine AAL1 and step-up for generic marks.approve'; END IF;
  PERFORM set_config('s05.original.owner.session',own::text,true);
  PERFORM set_config('s05.original.owner.tenant',member.tenant_id::text,true);
  PERFORM set_config('s05.original.owner.campus',member.campus_id::text,true);
  PERFORM set_config('s05.original.owner.account',member.account_id::text,true);
  res:=platform.basic_school_setup(own,'year',jsonb_build_object(
    'code','SY05FULL','name','S05 Full E2E Year','startsOn',nowday-10,'endsOn',nowday+350),
    's05-full-year-0001');
  IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'year: %',res; END IF; y:=(res->>'id')::uuid;
  res:=platform.basic_school_setup(own,'term',jsonb_build_object(
    'code','ST05FULL','name','S05 Full E2E Term','yearId',y,
    'startsOn',nowday-10,'endsOn',nowday+350,'sequence',1),'s05-full-term-0001');
  IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'term: %',res; END IF;t:=(res->>'id')::uuid;
  res:=platform.basic_school_setup(own,'curriculum',jsonb_build_object(
    'code','CU05FULL','name','S05 Full Curriculum','startsOn',nowday-10),'s05-full-curriculum-001');
  IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'curriculum: %',res; END IF;curriculum:=(res->>'id')::uuid;
  res:=platform.basic_school_setup(own,'program',jsonb_build_object(
    'code','PR05FULL','name','S05 Full Program','curriculumId',curriculum,'grades',jsonb_build_array('Grade 1')),
    's05-full-program-0001');
  IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'program: %',res; END IF;program:=(res->>'id')::uuid;
  res:=platform.basic_school_setup(own,'course',jsonb_build_object(
    'code','CO05FULL','name','S05 Full Course','curriculumId',curriculum),'s05-full-course-0001');
  IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'course: %',res; END IF;course:=(res->>'id')::uuid;
  res:=platform.basic_school_setup(own,'list','{}','');
  SELECT (g->>'id')::uuid INTO grade FROM jsonb_array_elements(res->'programs') prog,
    LATERAL jsonb_array_elements(prog->'grades') g WHERE prog->>'id'=program::text LIMIT 1;
  IF grade IS NULL THEN RAISE EXCEPTION 'program grade missing'; END IF;
  res:=platform.basic_school_setup(own,'section',jsonb_build_object(
    'code','SE05FULL','name','S05 Full Section','courseId',course,'termId',t,
    'programId',program,'gradeId',grade,'capacity',30),'s05-full-section-0001');
  IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'section: %',res; END IF;section_id:=(res->>'id')::uuid;
  PERFORM set_config('s05.original.owner.section',section_id::text,true);
  PERFORM set_config('s05.original.owner.course',course::text,true);
  res:=platform.basic_school_grading_policy(own,'publish',jsonb_build_object(
    'code','OWN05FULL','name','S05 Full Original Owner Rubric','mode','numeric','missing','incomplete',
    'decimals',2,'expectedVersion',0,'optionalBonus',NULL,
    'components',jsonb_build_array(jsonb_build_object('code','WRITTEN','label','Written','weight',100,'minimumPass',33)),
    'bands',jsonb_build_array(
      jsonb_build_object('label','F','minPercent',0,'passing',false,'gradePoint',0),
      jsonb_build_object('label','A','minPercent',50,'passing',true,'gradePoint',4))),
    's05-full-owner-rubric-001');
  IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'original owner rubric: %',res; END IF;
  PERFORM set_config('s05.original.owner.policy',res->>'id',true);
END $owner$;
RESET ROLE;

-- Only synthetic Teacher and AAL2 exam-publisher fixture wiring uses direct SQL.
-- Native Owner and all S05 student/marks/result/correction commands remain signed.
DO $identities$
DECLARE
 tid uuid:=current_setting('s05.original.owner.tenant')::uuid;
 cid uuid:=current_setting('s05.original.owner.campus')::uuid;
 owner_account uuid:=current_setting('s05.original.owner.account')::uuid;
 section_id uuid:=current_setting('s05.original.owner.section')::uuid;
 course uuid:=current_setting('s05.original.owner.course')::uuid;
 aid uuid:=gen_random_uuid(); mid uuid:=gen_random_uuid(); bid uuid:=gen_random_uuid();
 rid uuid; sid uuid:=gen_random_uuid(); tmember uuid:=gen_random_uuid();
 tbind uuid:=gen_random_uuid(); trole uuid:=gen_random_uuid();
 person uuid:=gen_random_uuid(); staff uuid:=gen_random_uuid(); entity uuid;
 policy_id uuid:=gen_random_uuid(); revision int:=1;
 grade_program uuid; grade_level uuid;
 admin_session uuid:=gen_random_uuid(); teacher_session uuid:=gen_random_uuid();
BEGIN
  SELECT role_id INTO rid FROM iam.role WHERE tenant_id=tid AND role_key='admin';
  SELECT legal_entity_id INTO entity FROM tenancy.campus WHERE tenant_id=tid AND campus_id=cid;
  IF rid IS NULL OR entity IS NULL THEN RAISE EXCEPTION 'original owner tenant fixture incomplete'; END IF;
  INSERT INTO iam.account(account_id,provider,provider_subject,email,assurance_level)
  VALUES(aid,'https://s05-owner-e2e.test','s05-independent-aal2','s05-exam-approver@example.test','aal2'),
        (sid,'https://s05-owner-e2e.test','s05-independent-teacher','s05-teacher@example.test','aal1');
  INSERT INTO iam.membership(tenant_id,membership_id,account_id,campus_id,status)
  VALUES(tid,mid,aid,cid,'active'),(tid,tmember,sid,cid,'active');
  INSERT INTO iam.role(tenant_id,role_id,role_key,display_name,system_role)
  VALUES(tid,trole,'teacher','S05 E2E Teacher',true);
  INSERT INTO iam.role_permission(tenant_id,role_id,permission_key)
  VALUES(tid,trole,'academics.marks.write'),(tid,trole,'academics.exam.question.write');
  INSERT INTO iam.membership_role(tenant_id,membership_id,role_id)
  VALUES(tid,mid,rid),(tid,tmember,trole);
  INSERT INTO iam.oidc_membership_binding(binding_id,provider_issuer,provider_subject,account_id,tenant_id,membership_id,campus_id,status)
  VALUES(bid,'https://s05-owner-e2e.test','s05-independent-aal2',aid,tid,mid,cid,'active'),
    (tbind,'https://s05-owner-e2e.test','s05-independent-teacher',sid,tid,tmember,cid,'active');
  INSERT INTO iam.oidc_membership_role_binding(tenant_id,binding_id,role_id)
  VALUES(tid,bid,rid),(tid,tbind,trole);
  IF NOT iam.register_browser_session(admin_session,aid,tid,mid,cid,'synthetic-independent-exam-publisher',
     ARRAY[rid],'aal2',clock_timestamp(),clock_timestamp()+interval '25 min')
  THEN RAISE EXCEPTION 'independent AAL2 session fixture failed'; END IF;
  IF NOT iam.register_browser_session(teacher_session,sid,tid,tmember,cid,'synthetic-independent-teacher',
     ARRAY[trole],'aal1',clock_timestamp(),clock_timestamp()+interval '25 min')
  THEN RAISE EXCEPTION 'independent Teacher AAL1 session fixture failed'; END IF;
  PERFORM set_config('s05.original.owner.approver',admin_session::text,true);
  PERFORM set_config('s05.original.owner.teacher',teacher_session::text,true);
  PERFORM set_config('s05.original.owner.staff',staff::text,true);
  INSERT INTO people.person(tenant_id,person_id,status) VALUES(tid,person,'active');
  INSERT INTO iam.person_link(tenant_id,account_id,person_id) VALUES(tid,sid,person);
  INSERT INTO hr.staff_profile(tenant_id,legal_entity_id,campus_id,staff_id,person_ref,staff_number,display_name,work_email,employment_status,joined_on)
  VALUES(tid,entity,cid,staff,person::text,'S05-TEACHER','S05 Teacher','s05-teacher-work@example.test','active',current_date-20);
  INSERT INTO academics.staff_assignment(tenant_id,section_id,staff_profile_id,assignment_role,effective_from)
  VALUES(tid,section_id,staff,'teacher',current_date-1);
  SELECT program_version_id,grade_level_id INTO grade_program,grade_level
  FROM student_lifecycle.basic_section_placement m WHERE m.tenant_id=tid AND m.section_id=current_setting('s05.original.owner.section')::uuid;
  IF grade_program IS NULL OR grade_level IS NULL THEN RAISE EXCEPTION 'student placement source absent'; END IF;
  INSERT INTO academics.basic_grade_course_policy(tenant_id,policy_id,program_version_id,grade_level_id,revision,created_by,updated_by)
  VALUES(tid,policy_id,grade_program,grade_level,revision,owner_account,owner_account);
  INSERT INTO academics.basic_grade_course_assignment(tenant_id,policy_id,course_version_id,requirement)
  VALUES(tid,policy_id,course,'required');
  INSERT INTO academics.basic_grade_course_policy_revision(tenant_id,policy_id,revision,assignments,actor_account_id)
  VALUES(tid,policy_id,revision,jsonb_build_array(jsonb_build_object('courseId',course,'requirement','required')),owner_account);
END $identities$;

SET ROLE app_production_runtime;
DO $e2e$
DECLARE
  own uuid:=current_setting('s05.original.owner.session')::uuid;
  admin uuid:=current_setting('s05.original.owner.approver')::uuid;
  teacher uuid:=current_setting('s05.original.owner.teacher')::uuid;
  section_id uuid:=current_setting('s05.original.owner.section')::uuid;
  course uuid:=current_setting('s05.original.owner.course')::uuid;
  staff uuid:=current_setting('s05.original.owner.staff')::uuid;
  policy uuid:=current_setting('s05.original.owner.policy')::uuid;
  today_value date:=(clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date;
  exam uuid; subject_id uuid; student uuid;
  ver bigint; score_ver bigint; release_hash text; request_id uuid; src jsonb; data jsonb; res jsonb; roster jsonb;
  revision_hash text; first_snapshot uuid; second_snapshot uuid; orig_snapshot uuid;
BEGIN
  IF (iam.evaluate_browser_permission(teacher,'academics.marks.write')->>'allowed') IS DISTINCT FROM 'true'
    OR (iam.evaluate_browser_permission(admin,'academics.exam.approve')->>'allowed') IS DISTINCT FROM 'true'
  THEN RAISE EXCEPTION 'independent Teacher/Admin role grant not accepted'; END IF;
  res:=platform.basic_office_students(own,'register',jsonb_build_object(
    'sectionId',section_id,'admissionDate',today_value::text,'birthDate','',
    'roll',1,'studentNumber','S05-FULL-001','givenName','Synthetic Student','familyName','',
    'guardianName','Synthetic Guardian','phone','01700000000'),'s05-full-student-001');
  IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'registered canonical student: %',res; END IF;
  student:=(res->>'id')::uuid;
  res:=platform.basic_exams(own,'create',jsonb_build_object(
    'sectionId',section_id,'title','S05 Native Owner AAL1 Full Result E2E'),'s05-full-owner-exam-0001');
  IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Owner exam: %',res; END IF;
  exam:=(res->>'examId')::uuid;
  res:=platform.basic_exam_grading_policy(own,'select',jsonb_build_object(
    'examId',exam,'policyId',policy,'expectedVersion',0),'s05-full-owner-select-0001');
  IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Owner policy binding: %',res; END IF;
  res:=platform.basic_exams(own,'subject',jsonb_build_object('examId',exam,'version',1,
    'courseId',course,'teacherId',staff,'date',today_value,
    'startsAt','10:00','endsAt','11:00','maxMarks',100),'s05-full-owner-subject-001');
  IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Owner exam subject: %',res; END IF;
  subject_id:=(res->>'subjectId')::uuid;ver:=(res->>'version')::bigint;
  -- The generic exam publication is not in the Owner AAL1 exception.
  res:=platform.basic_exams(own,'publish',jsonb_build_object('examId',exam,'version',ver,
       'studentIds',jsonb_build_array(student)),'s05-full-owner-exam-publish-deny');
  IF res->>'reason' IS DISTINCT FROM 'permission-denied'
  THEN RAISE EXCEPTION 'Owner AAL1 bypassed generic AAL2 exam publication: %',res; END IF;
  res:=platform.basic_exams(admin,'publish',jsonb_build_object('examId',exam,'version',ver,
       'studentIds',jsonb_build_array(student)),'s05-full-admin-exam-publish-001');
  IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'independent AAL2 exam publish: %',res; END IF;
  -- The old raw-marks navigation denies Owner AAL1 even for a correctly
  -- permitted S05 component exam. The Web must use the scoped Exams reader.
  res:=platform.basic_exam_marks(own,'list','{}','');
  IF res->>'reason' IS DISTINCT FROM 'permission-denied'
  THEN RAISE EXCEPTION 'Owner legacy marks list did not deny AAL1: %',res; END IF;
  res:=platform.basic_exams(own,'list','{}','');
  IF res->>'ok' IS DISTINCT FROM 'true'
     OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(res->'exams') item
       WHERE item->>'id'=exam::text AND item->>'state'='published')
  THEN RAISE EXCEPTION 'Owner signed published Exams navigation unavailable: %',res; END IF;
  res:=platform.basic_exams(own,'detail',jsonb_build_object('examId',exam),'');
  IF res->>'ok' IS DISTINCT FROM 'true'
     OR res->>'state' IS DISTINCT FROM 'published'
     OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(res->'subjects') item
       WHERE item->>'id'=subject_id::text AND item->>'canWrite'='false')
  THEN RAISE EXCEPTION 'Owner signed Exam subject detail unavailable: %',res; END IF;
  res:=platform.basic_exam_component_marks(own,'mode',jsonb_build_object('examId',exam),'');
  IF res->>'ok' IS DISTINCT FROM 'true' OR res->>'mode' IS DISTINCT FROM 'component'
     OR res->>'canApprove' IS DISTINCT FROM 'true'
  THEN RAISE EXCEPTION 'Original Owner S05 component approval gate unavailable: %',res; END IF;
  res:=platform.basic_exam_component_marks(own,'prepare',jsonb_build_object(
    'examId',exam,'expectedVersion',ver+1),'s05-full-owner-prepare-001');
  IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Owner AAL1 prepare: %',res; END IF;
  res:=platform.basic_exam_component_marks(teacher,'detail',jsonb_build_object(
    'examId',exam,'subjectId',subject_id),'');
  IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Teacher component detail: %',res; END IF;
  SELECT (c->>'version')::bigint INTO score_ver FROM jsonb_array_elements(res->'components') c
  WHERE c->>'code'='WRITTEN';
  IF score_ver IS NULL THEN RAISE EXCEPTION 'component WRITTEN not prepared'; END IF;
  data:=jsonb_build_object('examId',exam,'subjectId',subject_id,'code','WRITTEN',
     'version',score_ver,'lines',jsonb_build_array(
       jsonb_build_object('studentId',student,'state','scored','score',65)));
  res:=platform.basic_exam_component_marks(own,'save',data,'s05-full-owner-save-denied');
  IF res->>'reason' IS DISTINCT FROM 'permission-denied'
  THEN RAISE EXCEPTION 'Owner impersonated independent Teacher: %',res; END IF;
  res:=platform.basic_exam_component_marks(teacher,'save',data,'s05-full-teacher-score-001');
  IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Teacher score 65: %',res; END IF;
  res:=platform.basic_exam_component_marks(teacher,'release-plan',jsonb_build_object('examId',exam),'');
  IF res->>'reason' IS DISTINCT FROM 'permission-denied'
  THEN RAISE EXCEPTION 'Teacher released own marks: %',res; END IF;
  res:=platform.basic_exam_component_marks(own,'release-plan',jsonb_build_object('examId',exam),'');
  IF res->>'ok' IS DISTINCT FROM 'true' OR res->>'snapshotPublished' IS DISTINCT FROM 'false'
  THEN RAISE EXCEPTION 'Owner AAL1 signed plan: %',res; END IF;
  release_hash:=res->>'evidenceHash';
  IF length(release_hash)<>64 THEN RAISE EXCEPTION 'Owner release hash missing'; END IF;
  res:=platform.basic_exam_component_marks(own,'finalize',
       jsonb_build_object('examId',exam,'evidenceHash',release_hash),'s05-full-owner-finalize-001');
  IF res->>'ok' IS DISTINCT FROM 'true' OR res->>'snapshotPublished' IS DISTINCT FROM 'true'
  THEN RAISE EXCEPTION 'Owner AAL1 atomic result finalization: %',res; END IF;
  res:=platform.basic_exam_component_marks(own,'finalize',
       jsonb_build_object('examId',exam,'evidenceHash',release_hash),'s05-full-owner-finalize-001');
  IF res->>'replayed' IS DISTINCT FROM 'true'
  THEN RAISE EXCEPTION 'Owner finalize idempotency: %',res; END IF;
  res:=platform.basic_exam_component_marks(own,'published-result',jsonb_build_object(
       'examId',exam,'studentId',student),'');
  IF res->>'ok' IS DISTINCT FROM 'true' OR (res->'subjects'->0->'components'->0->>'score')::numeric<>65
    OR res->'gpa'->>'status' IS DISTINCT FROM 'calculated' OR (res->'gpa'->>'gpa')::numeric<>4
  THEN RAISE EXCEPTION 'Owner AAL1 immutable published 65/GPA readback: %',res; END IF;

  src:=platform.basic_exam_component_marks(teacher,'correction-source',jsonb_build_object(
    'examId',exam,'subjectId',subject_id,'studentId',student,'code','WRITTEN'),'');
  IF src->>'ok' IS DISTINCT FROM 'true' OR (src->>'score')::numeric<>65
  THEN RAISE EXCEPTION 'Teacher original correction source: %',src; END IF;
  data:=jsonb_build_object('examId',exam,'subjectId',subject_id,'studentId',student,'code','WRITTEN',
    'state','scored','score',66,'reason','Independent score correction to 66 points',
    'expectedVersion',(src->>'expectedVersion')::bigint,'releaseHash',release_hash);
  res:=platform.basic_exam_component_marks(teacher,'correct-request',data,'s05-full-teacher-correct-001');
  IF res->>'ok' IS DISTINCT FROM 'true' OR res->>'status' IS DISTINCT FROM 'pending'
  THEN RAISE EXCEPTION 'Teacher correction request: %',res; END IF;
  request_id:=(res->>'requestId')::uuid;
  res:=platform.basic_exam_component_marks(teacher,'correct-decide',jsonb_build_object(
    'examId',exam,'requestId',request_id,'decision','approved',
    'note','Independent correction accepted by original Owner',
    'expectedReleaseHash',release_hash),'s05-full-teacher-approve-denied');
  IF res->>'reason' IS DISTINCT FROM 'permission-denied'
  THEN RAISE EXCEPTION 'Teacher approved own correction: %',res; END IF;
  res:=platform.basic_exam_component_marks(own,'correction-review',jsonb_build_object('examId',exam),'');
  IF res->>'ok' IS DISTINCT FROM 'true' OR (res->>'totalCount')::integer<>1
  THEN RAISE EXCEPTION 'Owner AAL1 correction review: %',res; END IF;
  data:=jsonb_build_object('examId',exam,'requestId',request_id,'decision','approved',
    'note','Independent correction accepted by original Owner',
    'expectedReleaseHash',release_hash);
  res:=platform.basic_exam_component_marks(own,'correct-decide',data,'s05-full-owner-correct-001');
  IF res->>'ok' IS DISTINCT FROM 'true' OR (res->>'revision')::integer<>1
  OR length(res->>'revisionHash')<>64
  THEN RAISE EXCEPTION 'Owner AAL1 approved first correction: %',res; END IF;
  revision_hash:=res->>'revisionHash';
  res:=platform.basic_exam_component_marks(own,'correct-decide',data,'s05-full-owner-correct-001');
  IF res->>'replayed' IS DISTINCT FROM 'true'
  THEN RAISE EXCEPTION 'Owner first correction replay: %',res; END IF;
  res:=platform.basic_exam_component_marks(own,'published-result',
       jsonb_build_object('examId',exam,'studentId',student),'');
  IF res->>'ok' IS DISTINCT FROM 'true' OR (res->>'revision')::integer<>1
    OR (res->'gpa'->>'gpa')::numeric<>4
  OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(res->'subjects') s
     JOIN LATERAL jsonb_array_elements(s->'components') c ON true
     WHERE c->>'code'='WRITTEN' AND (c->>'score')::numeric=66)
  THEN RAISE EXCEPTION 'Owner published correction 66: %',res; END IF;

  src:=platform.basic_exam_component_marks(teacher,'correction-source',jsonb_build_object(
    'examId',exam,'subjectId',subject_id,'studentId',student,'code','WRITTEN'),'');
  IF src->>'ok' IS DISTINCT FROM 'true' OR (src->>'sourceRevision')::integer<>1
    OR src->>'expectedSourceHash' IS DISTINCT FROM revision_hash
  THEN RAISE EXCEPTION 'Teacher immutable revision source: %',src; END IF;
  data:=jsonb_build_object('examId',exam,'subjectId',subject_id,'studentId',student,'code','WRITTEN',
    'state','scored','score',67,'reason','Second independent score correction to 67',
    'expectedVersion',(src->>'expectedVersion')::bigint,'releaseHash',release_hash,
    'expectedSourceHash',revision_hash);
  res:=platform.basic_exam_component_marks(teacher,'correct-request',data,'s05-full-teacher-correct-002');
  IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Teacher second correction request: %',res; END IF;
  request_id:=(res->>'requestId')::uuid;
  data:=jsonb_build_object('examId',exam,'requestId',request_id,'decision','approved',
    'note','Second independent correction accepted by original Owner',
    'expectedReleaseHash',release_hash);
  res:=platform.basic_exam_component_marks(own,'correct-decide',data,'s05-full-owner-correct-002');
  IF res->>'ok' IS DISTINCT FROM 'true' OR (res->>'revision')::integer<>2
  THEN RAISE EXCEPTION 'Owner second AAL1 correction decision: %',res; END IF;
  res:=platform.basic_exam_component_marks(own,'published-result',jsonb_build_object(
       'examId',exam,'studentId',student),'');
  IF res->>'ok' IS DISTINCT FROM 'true' OR (res->>'revision')::integer<>2
    OR (res->'gpa'->>'gpa')::numeric<>4
  OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(res->'subjects') s
     JOIN LATERAL jsonb_array_elements(s->'components') c ON true
     WHERE c->>'code'='WRITTEN' AND (c->>'score')::numeric=67)
  THEN RAISE EXCEPTION 'Owner revised result 65→66→67 readback: %',res; END IF;

  PERFORM set_config('s05.original.owner.exam',exam::text,true);
  PERFORM set_config('s05.original.owner.student',student::text,true);
END $e2e$;
RESET ROLE;
DO $audit$
DECLARE
  t_id uuid:=current_setting('s05.original.owner.tenant')::uuid;
  e_id uuid:=current_setting('s05.original.owner.exam')::uuid;
  s_id uuid:=current_setting('s05.original.owner.student')::uuid;
BEGIN
  IF (SELECT count(*) FROM gradebook.grade_calculation_snapshot
      WHERE tenant_id=t_id AND student_profile_id=s_id)<>3
  THEN RAISE EXCEPTION 'original and two immutable grade snapshots missing'; END IF;
  IF (SELECT count(*) FROM academics.basic_exam_component_correction_decision
      WHERE tenant_id=t_id AND exam_id=e_id AND decision='approved')<>2
  THEN RAISE EXCEPTION 'two immutable revision receipts missing'; END IF;
END $audit$;
SELECT 'S05 original Native Owner AAL1 independent Teacher + AAL2 exam publish, Owner component finalize, repeat corrections 65→66→67, immutable GPA, signed replay PASS' AS result;
ROLLBACK;
