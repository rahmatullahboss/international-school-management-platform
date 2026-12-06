\set ON_ERROR_STOP on
-- Synthetic school from verify-basic-school-setup.sql; run ONLY in disposable PG18.
-- Grant academic exam management to the QA administrator for negative write-path tests.
INSERT INTO iam.role_permission(tenant_id,role_id,permission_key) VALUES
 ('99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000005','academics.exam.manage') ON CONFLICT DO NOTHING;
SET ROLE app_production_runtime;
DO $test$
DECLARE
 admin uuid:='99300000-0000-4000-8000-000000000008';
 low uuid:='99300000-0000-4000-8000-000000000009';
 teacher uuid:='99300000-0000-4000-8000-000000000020';
 multicampus uuid:='97000000-0000-4000-8000-000000000099';
 tenant uuid:='99300000-0000-4000-8000-000000000001';
 pgm uuid; grade uuid; curriculum uuid; bangla uuid; math uuid; other_course uuid; science uuid;
 section_value uuid; term_value uuid; exam_value uuid; course_choices jsonb;
 result jsonb; req jsonb; snapshot_id text;
BEGIN
 result:=platform.basic_school_setup(admin,'list','{}','');
 SELECT (p.value->>'id')::uuid,(p.value->>'curriculumId')::uuid,(g.value->>'id')::uuid
  INTO pgm,curriculum,grade
  FROM jsonb_array_elements(result->'programs') AS p(value)
  CROSS JOIN LATERAL jsonb_array_elements(p.value->'grades') AS g(value)
  WHERE p.value->>'name'='মাধ্যমিক' AND g.value->>'name'='6';
 SELECT (c.value->>'id')::uuid INTO bangla
  FROM jsonb_array_elements(result->'courses') AS c(value)
  WHERE c.value->>'curriculumId'=curriculum::text AND c.value->>'name'='বাংলা';
 IF pgm IS NULL OR grade IS NULL OR bangla IS NULL THEN RAISE EXCEPTION 'synthetic school setup missing'; END IF;
 result:=platform.basic_grade_subjects(admin,'read',jsonb_build_object('programId',pgm,'gradeId',grade),'');
 IF result->>'mode'<>'legacy-curriculum' OR result->>'version'<>'0' OR jsonb_array_length(result->'courses')<>1
 THEN RAISE EXCEPTION 'legacy fallback: %',result; END IF;
 result:=platform.basic_grade_subjects(teacher,'read',jsonb_build_object('programId',pgm,'gradeId',grade),'');
 IF result->>'reason'<>'permission-denied' THEN RAISE EXCEPTION 'teacher access: %',result; END IF;
 result:=platform.basic_grade_subjects(low,'read',jsonb_build_object('programId',pgm,'gradeId',grade),'');
 IF result->>'reason'<>'permission-denied' THEN RAISE EXCEPTION 'low assurance: %',result; END IF;
 result:=platform.basic_grade_subjects(multicampus,'read',jsonb_build_object('programId',pgm,'gradeId',grade),'');
 IF result->>'reason'<>'tenant-admin-required' THEN RAISE EXCEPTION 'multi-campus denial: %',result; END IF;
 result:=platform.basic_school_setup(admin,'course',jsonb_build_object('code','MATHS04','name','গণিত','curriculumId',curriculum),'s04-math-001');
 IF result->>'ok'<>'true' THEN RAISE EXCEPTION 'math creation: %',result; END IF;
 math:=(result->>'id')::uuid;
 result:=platform.basic_school_setup(admin,'curriculum',jsonb_build_object('code','NOORANIS04','name','নূরানী','startsOn',current_date),'s04-track-001');
 IF result->>'ok'<>'true' THEN RAISE EXCEPTION 'other curriculum: %',result; END IF;
 result:=platform.basic_school_setup(admin,'course',jsonb_build_object('code','ARABS04','name','আরবি','curriculumId',result->>'id'),'s04-arab-001');
 IF result->>'ok'<>'true' THEN RAISE EXCEPTION 'other course: %',result; END IF;
 other_course:=(result->>'id')::uuid;
 req:=jsonb_build_object('programId',pgm,'gradeId',grade,'expectedVersion',0,'assignments',
   jsonb_build_array(jsonb_build_object('courseId',bangla,'requirement','required')));
 result:=platform.basic_grade_subjects(admin,'set',req,'s04-first-policy-001');
 IF result->>'ok'<>'true' OR result->>'version'<>'1' OR result->>'replayed'<>'false'
 THEN RAISE EXCEPTION 'initial policy: %',result; END IF;
 snapshot_id:=result->>'id';
 result:=platform.basic_grade_subjects(admin,'set',req,'s04-first-policy-001');
 IF result->>'replayed'<>'true' OR result->>'id'<>snapshot_id THEN RAISE EXCEPTION 'replay: %',result; END IF;
 result:=platform.basic_grade_subjects(admin,'set',req||jsonb_build_object('expectedVersion',1),'s04-first-policy-001');
 IF result->>'reason'<>'conflict' THEN RAISE EXCEPTION 'mutated replay: %',result; END IF;
 result:=platform.basic_grade_subjects(admin,'read',jsonb_build_object('programId',pgm,'gradeId',grade),'');
 IF result->>'mode'<>'allocated' OR jsonb_array_length(result->'courses')<>2 OR
    result->>'version'<>'1' OR NOT EXISTS(
      SELECT 1 FROM jsonb_array_elements(result->'courses') c(value)
      WHERE c.value->>'id'=bangla::text AND c.value->>'requirement'='required'
    ) OR NOT EXISTS(
      SELECT 1 FROM jsonb_array_elements(result->'courses') c(value)
      WHERE c.value->>'id'=math::text AND c.value->>'requirement' IS NULL
    )
 THEN RAISE EXCEPTION 'readback: %',result; END IF;
 result:=platform.basic_grade_subjects(admin,'set',req,'s04-stale-policy-001');
 IF result->>'reason'<>'revision-conflict' THEN RAISE EXCEPTION 'CAS denial: %',result; END IF;
 result:=platform.basic_grade_subjects(admin,'set',req||jsonb_build_object('expectedVersion',1,
  'assignments',jsonb_build_array(
   jsonb_build_object('courseId',bangla,'requirement','required'),
   jsonb_build_object('courseId',other_course,'requirement','optional'))),'s04-cross-curriculum-001');
 IF result->>'reason'<>'scope-not-found' THEN RAISE EXCEPTION 'cross-curriculum allowed: %',result; END IF;
 result:=platform.basic_grade_subjects(admin,'set',req||jsonb_build_object('expectedVersion',1,
  'assignments',jsonb_build_array(
   jsonb_build_object('courseId',bangla,'requirement','required'),
   jsonb_build_object('courseId',bangla,'requirement','optional'))),'s04-duplicate-001');
 IF result->>'reason'<>'invalid' THEN RAISE EXCEPTION 'duplicate subjects: %',result; END IF;
 result:=platform.basic_grade_subjects(admin,'set',req||jsonb_build_object('expectedVersion',1,
  'assignments',jsonb_build_array(
   jsonb_build_object('courseId',bangla,'requirement','required'),
   jsonb_build_object('courseId',math,'requirement','elective'))),'s04-update-policy-001');
 IF result->>'ok'<>'true' OR result->>'version'<>'2' THEN RAISE EXCEPTION 'revision update: %',result; END IF;
 result:=platform.basic_grade_subjects(admin,'read',jsonb_build_object('programId',pgm,'gradeId',grade),'');
 IF result->>'version'<>'2' OR jsonb_array_length(result->'courses')<>2
 THEN RAISE EXCEPTION 'updated readback: %',result; END IF;
 result:=platform.basic_grade_subjects(admin,'read',
  jsonb_build_object('programId','99000000-0000-4000-8000-000000000001','gradeId',grade),'');
 IF result->>'reason'<>'scope-not-found' THEN RAISE EXCEPTION 'cross-tenant read: %',result; END IF;
END $test$;
RESET ROLE;
DO $audit$
DECLARE tenant uuid:='99300000-0000-4000-8000-000000000001'; policy_value uuid;
BEGIN
 SELECT policy_id INTO policy_value FROM academics.basic_grade_course_policy
 WHERE tenant_id=tenant AND revision=2;
 IF policy_value IS NULL OR NOT EXISTS(SELECT 1 FROM academics.basic_grade_course_policy_revision h
   WHERE h.tenant_id=tenant AND h.policy_id=policy_value AND h.revision=1
    AND jsonb_array_length(h.assignments)=1)
 OR NOT EXISTS(SELECT 1 FROM academics.basic_grade_course_policy_revision h
   WHERE h.tenant_id=tenant AND h.policy_id=policy_value AND h.revision=2
    AND jsonb_array_length(h.assignments)=2)
 THEN RAISE EXCEPTION 'revision history missing'; END IF;
 -- Even the synthetic database owner may not rewrite or erase history.
 BEGIN
   UPDATE academics.basic_grade_course_policy_revision
   SET assignments='[]'::jsonb WHERE tenant_id=tenant AND policy_id=policy_value AND revision=1;
   RAISE EXCEPTION 'revision update guard was bypassed';
 EXCEPTION WHEN raise_exception THEN
   IF SQLERRM<>'grade-course history immutable' THEN RAISE; END IF;
 END;
 BEGIN
   DELETE FROM academics.basic_grade_course_policy_revision
   WHERE tenant_id=tenant AND policy_id=policy_value AND revision=1;
   RAISE EXCEPTION 'revision delete guard was bypassed';
 EXCEPTION WHEN raise_exception THEN
   IF SQLERRM<>'grade-course history immutable' THEN RAISE; END IF;
 END;
 IF EXISTS(SELECT 1 FROM academics.basic_grade_course_assignment a
   WHERE a.tenant_id=tenant AND a.policy_id=policy_value AND a.requirement NOT IN('required','elective'))
 THEN RAISE EXCEPTION 'unexpected active assignments'; END IF;
END $audit$;
SELECT 'Grade-course S04: legacy fallback, signed auth, cross-tenant/curriculum denial, CAS, replay, immutable revision history PASS' AS result;
