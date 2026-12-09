\set ON_ERROR_STOP on
-- Real PostgreSQL, isolated disposable fixture only: original native Owner AAL1.
-- The transaction rolls back all synthetic school and grading data.
BEGIN;
SET ROLE app_production_runtime;
DO $test$
DECLARE
  digest_value text := repeat('4',64);
  hash_value text := 'scrypt:32768:8:3:'||repeat('a',32)||':'||repeat('b',64);
  owner_email text := 's05-native-owner-optional-mfa@example.test';
  owner_session uuid := gen_random_uuid();
  missing_session uuid := '99300000-0000-4000-8000-000000000009';
  native_record record;
  member record;
  year_value uuid;
  term_value uuid;
  curriculum_value uuid;
  program_value uuid;
  grade_value uuid;
  course_value uuid;
  section_value uuid;
  policy_value uuid;
  exam_value uuid;
  res jsonb;
  response jsonb;
  today_value date := (clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date;
  rights jsonb;
BEGIN
  IF NOT iam.school_native_begin(owner_email,'S05 Owner MFA Optional QA','School Owner',digest_value)
     OR NOT iam.school_native_complete(digest_value,hash_value,NULL,NULL)
  THEN RAISE EXCEPTION 'native Owner enrollment without MFA failed'; END IF;
  SELECT * INTO native_record FROM iam.school_native_lookup(owner_email);
  IF native_record.mfa_envelope IS NOT NULL THEN RAISE EXCEPTION 'unexpected MFA enrollment'; END IF;
  SELECT * INTO member FROM iam.resolve_oidc_memberships('urn:ozzyl:school:identity',native_record.subject);
  IF NOT iam.school_native_admit_session(
      native_record.subject,hash_value,NULL,NULL,owner_session,
      member.account_id,member.tenant_id,member.membership_id,member.campus_id,
      member.role_ids,clock_timestamp(),clock_timestamp()+interval '30 minutes')
  THEN RAISE EXCEPTION 'native Owner AAL1 session failed'; END IF;

  rights:=iam.evaluate_browser_permission(owner_session,'academics.marks.approve');
  IF rights->>'allowed' IS DISTINCT FROM 'false'
     OR rights->>'reason' IS DISTINCT FROM 'step-up-required'
  THEN RAISE EXCEPTION 'owner marks approval grant must still require AAL2 in generic evaluator: %',rights; END IF;
  IF NOT COALESCE((iam.evaluate_browser_permission(owner_session,'academics.exam.manage')->>'allowed')::boolean,false)
     OR COALESCE((iam.evaluate_browser_permission(owner_session,'billing.refund.approve')->>'allowed')::boolean,false)
     OR COALESCE((iam.evaluate_browser_permission(owner_session,'school.basic.roles.manage')->>'allowed')::boolean,false)
  THEN RAISE EXCEPTION 'owner role grants or unrelated AAL2 approvals incorrect'; END IF;
  -- Verify S05 approval gate: nonexistent exam is not mistaken for permission denial.
  res:=platform.basic_exam_component_marks(owner_session,'mode',
        jsonb_build_object('examId',gen_random_uuid()),'');
  IF res->>'reason' IS DISTINCT FROM 'scope-not-found'
  THEN RAISE EXCEPTION 'native Owner AAL1 S05 component gate: %',res; END IF;
  res:=platform.basic_exam_component_marks(missing_session,'mode',
        jsonb_build_object('examId',gen_random_uuid()),'');
  IF res->>'reason' IS DISTINCT FROM 'permission-denied'
  THEN RAISE EXCEPTION 'other AAL1 Admin must be denied: %',res; END IF;

  res:=platform.basic_school_setup(owner_session,'year',
    jsonb_build_object('code','SY05','name','S05 QA Year','startsOn',today_value-10,'endsOn',today_value+354),
    's05-owner-year-0001');
  IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'owner year %',res; END IF;
  year_value:=(res->>'id')::uuid;
  res:=platform.basic_school_setup(owner_session,'term',
    jsonb_build_object('code','ST05','name','S05 QA Term','yearId',year_value,
     'startsOn',today_value-10,'endsOn',today_value+354,'sequence',1),
    's05-owner-term-0001');
  IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'owner term %',res; END IF;
  term_value:=(res->>'id')::uuid;
  res:=platform.basic_school_setup(owner_session,'curriculum',
    jsonb_build_object('code','CUR05','name','S05 QA Curriculum','startsOn',today_value-10),
    's05-owner-curriculum-0001');
  IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'owner curriculum %',res; END IF;
  curriculum_value:=(res->>'id')::uuid;
  res:=platform.basic_school_setup(owner_session,'program',
    jsonb_build_object('code','PRG05','name','S05 QA Program','curriculumId',curriculum_value,
      'grades',jsonb_build_array('Grade 1')),'s05-owner-program-0001');
  IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'owner program %',res; END IF;
  program_value:=(res->>'id')::uuid;
  res:=platform.basic_school_setup(owner_session,'course',
    jsonb_build_object('code','CRS05','name','S05 QA Course','curriculumId',curriculum_value),
    's05-owner-course-0001');
  IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'owner course %',res; END IF;
  course_value:=(res->>'id')::uuid;
  res:=platform.basic_school_setup(owner_session,'list','{}','');
  SELECT (g->>'id')::uuid INTO grade_value FROM jsonb_array_elements(res->'programs') prog,
       LATERAL jsonb_array_elements(prog->'grades') g
   WHERE prog->>'id'=program_value::text LIMIT 1;
  IF grade_value IS NULL THEN RAISE EXCEPTION 'owner grade identity not published: %',res; END IF;
  res:=platform.basic_school_setup(owner_session,'section',
    jsonb_build_object('code','SC05','name','S05 QA Section','termId',term_value,
      'programId',program_value,'gradeId',grade_value,'courseId',course_value,'capacity',25),
    's05-owner-section-0001');
  IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'owner section %',res; END IF;
  section_value:=(res->>'id')::uuid;
  res:=platform.basic_exams(owner_session,'create',
    jsonb_build_object('sectionId',section_value,'title','S05 Original Owner AAL1 Grade Policy QA'),
    's05-owner-exam-0001');
  IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'owner exam draft %',res; END IF;
  exam_value:=(res->>'examId')::uuid;

  res:=platform.basic_school_grading_policy(owner_session,'publish',
    jsonb_build_object(
     'code','OWN05','name','S05 Native Owner Assessment','mode','numeric','missing','incomplete',
     'decimals',2,'expectedVersion',0,'optionalBonus',NULL,
     'components',jsonb_build_array(jsonb_build_object('code','WRITTEN','label','Written','weight',100,'minimumPass',33)),
     'bands',jsonb_build_array(
       jsonb_build_object('label','F','minPercent',0,'passing',false,'gradePoint',0),
       jsonb_build_object('label','A','minPercent',50,'passing',true,'gradePoint',4))),
    's05-owner-policy-0001');
  IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'owner grading policy publish %',res; END IF;
  policy_value:=(res->>'id')::uuid;
  response:=jsonb_build_object('examId',exam_value,'policyId',policy_value,'expectedVersion',0);
  res:=platform.basic_exam_grading_policy(owner_session,'select',response,'s05-owner-bind-0001');
  IF res->>'ok' IS DISTINCT FROM 'true'
  THEN RAISE EXCEPTION 'original native Owner AAL1 signed selection failed: %',res; END IF;
  res:=platform.basic_exam_grading_policy(owner_session,'select',response,'s05-owner-bind-0001');
  IF res->>'replayed' IS DISTINCT FROM 'true'
  THEN RAISE EXCEPTION 'Owner signed selection replay mismatch: %',res; END IF;
END $test$;
RESET ROLE;
SELECT 'S05 original native Owner AAL1 signed grade-policy selection, S05 approval gate, MFA optional, peer and unrelated role denials PASS' AS result;
ROLLBACK;
