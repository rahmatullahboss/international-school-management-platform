\set ON_ERROR_STOP on
-- BASIC-30: synthetic canonical gradebook inputs; no Production school writes.
DO $test$
DECLARE
 tenant uuid:='95000000-0000-4000-8000-000000000001';
 actor uuid:='97000000-0000-4000-8000-000000000099';
 exam_value uuid; section_value uuid; period_value uuid; subject_value uuid;
 student_score uuid; student_absent uuid; student_missing uuid;
 policy_value uuid; written_category uuid; mcq_category uuid;
 written_assessment uuid; mcq_assessment uuid;
 result jsonb; max_written numeric:=70; max_mcq numeric:=30;
 manager uuid:='96000000-0000-4000-8000-000000000001';
 chosen_rev bigint; exam_rev bigint; roster jsonb; candidates jsonb;
 day_value date:=(clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date;
BEGIN
 PERFORM set_config('app.tenant_id',tenant::text,true);
 SELECT e.exam_id,e.section_id,e.reporting_period_id INTO exam_value,section_value,period_value
 FROM academics.basic_exam e
 WHERE e.tenant_id=tenant AND e.state='published' AND e.reporting_period_id IS NOT NULL
 ORDER BY e.created_at LIMIT 1;
 IF exam_value IS NULL THEN RAISE EXCEPTION 'BASIC-12 prepared exam fixture unavailable'; END IF;
 SELECT subject_id INTO subject_value FROM academics.basic_exam_subject
 WHERE tenant_id=tenant AND exam_id=exam_value ORDER BY subject_id LIMIT 1;
 SELECT student_profile_id INTO student_score FROM academics.basic_exam_candidate
 WHERE tenant_id=tenant AND exam_id=exam_value AND roll=2;
 SELECT student_profile_id INTO student_absent FROM academics.basic_exam_candidate
 WHERE tenant_id=tenant AND exam_id=exam_value AND roll=1;
 SELECT student_profile_id INTO student_missing FROM academics.basic_exam_candidate
 WHERE tenant_id=tenant AND exam_id=exam_value AND roll=3;
 IF subject_value IS NULL OR student_score IS NULL OR student_absent IS NULL
 OR student_missing IS NULL THEN RAISE EXCEPTION 'BASIC-06 candidate fixture unavailable'; END IF;
 result:=academics.basic_exam_subject_grade_preview(tenant,exam_value,subject_value,student_score);
 IF result->>'status'<>'not-configured' THEN RAISE EXCEPTION 'legacy exam was not isolated %',result; END IF;
 INSERT INTO gradebook.grading_policy_version(
  tenant_id,policy_key,version_label,calculation_mode,missing_score_treatment,rounding_decimals,publication_state
 ) VALUES(tenant,'school-config:COMPONENT30','1','traditional','zero',2,'published')
 RETURNING policy_version_id INTO policy_value;
 INSERT INTO gradebook.school_grading_policy_config(tenant_id,policy_version_id,config,created_by)
 VALUES(tenant,policy_value,jsonb_build_object(
   'code','COMPONENT30','name','Canonical synthetic component policy','mode','numeric',
   'missing','zero','decimals',2,
   'components',jsonb_build_array(
     jsonb_build_object('code','WRITTEN','label','Written','weight',70,'minimumPass',33),
     jsonb_build_object('code','MCQ','label','MCQ','weight',30,'minimumPass',30)),
   'bands',jsonb_build_array(
     jsonb_build_object('label','F','minPercent',0,'passing',false,'gradePoint',0),
     jsonb_build_object('label','C','minPercent',33,'passing',true,'gradePoint',2),
     jsonb_build_object('label','B','minPercent',50,'passing',true,'gradePoint',3),
     jsonb_build_object('label','A','minPercent',70,'passing',true,'gradePoint',4),
     jsonb_build_object('label','A+','minPercent',80,'passing',true,'gradePoint',5)),
   'optionalBonus',NULL),actor);
 INSERT INTO gradebook.assessment_category(
 tenant_id,policy_version_id,category_code,category_label,weight_percent)
 VALUES(tenant,policy_value,'WRITTEN','Written',70)
 RETURNING category_id INTO written_category;
 INSERT INTO gradebook.assessment_category(
 tenant_id,policy_version_id,category_code,category_label,weight_percent)
 VALUES(tenant,policy_value,'MCQ','MCQ',30)
 RETURNING category_id INTO mcq_category;
 INSERT INTO gradebook.grade_scale_level(
 tenant_id,policy_version_id,level_label,minimum_percent,maximum_percent,grade_point,passing)
 VALUES
 (tenant,policy_value,'F',0,32.9999,0,false),
 (tenant,policy_value,'C',33,49.9999,2,true),
 (tenant,policy_value,'B',50,69.9999,3,true),
 (tenant,policy_value,'A',70,79.9999,4,true),
 (tenant,policy_value,'A+',80,100,5,true);
 -- Reuse the S05 draft created by the authenticated BASIC-29 fixture.
 -- Bind the canonical policy before publication; prepare through existing signed commands.
 SELECT e.exam_id,e.section_id INTO exam_value,section_value
 FROM academics.basic_exam e WHERE e.tenant_id=tenant
 AND e.title='S05 planning only exam' AND e.state='draft';
 IF exam_value IS NULL THEN RAISE EXCEPTION 'S05 draft exam fixture missing'; END IF;
 SELECT revision INTO chosen_rev FROM academics.basic_exam_grading_policy_selection
 WHERE tenant_id=tenant AND exam_id=exam_value;
 result:=platform.basic_exam_grading_policy(actor,'select',
 jsonb_build_object('examId',exam_value,'policyId',policy_value,
 'expectedVersion',chosen_rev),'s05-comp-select-policy-001');
 IF result->>'ok'<>'true' THEN RAISE EXCEPTION 'signed policy binding fixture %',result; END IF;
 result:=platform.basic_exams(manager,'subject',jsonb_build_object(
 'examId',exam_value,'version',1,
 'courseId','99100000-0000-4000-8000-000000000001',
 'teacherId','99000000-0000-4000-8000-000000000006',
 'date',day_value,'startsAt','13:00','endsAt','14:00','maxMarks',100),
 's05-comp-add-subject-001');
 IF result->>'ok'<>'true' THEN RAISE EXCEPTION 'signed exam subject fixture %',result; END IF;
 subject_value:=(result->>'subjectId')::uuid;
 exam_rev:=(result->>'version')::bigint;
 result:=platform.basic_exams(actor,'detail',jsonb_build_object('examId',exam_value),'');
 IF result->>'ok'<>'true' OR jsonb_array_length(result->'roster')<>3
 THEN RAISE EXCEPTION 'signed roster fixture %',result; END IF;
 SELECT jsonb_agg(v.value->>'studentId') INTO candidates
 FROM jsonb_array_elements(result->'roster') AS v(value);
 result:=platform.basic_exams(actor,'publish',
 jsonb_build_object('examId',exam_value,'version',exam_rev,
 'studentIds',candidates),'s05-comp-publish-001');
 IF result->>'ok'<>'true' THEN RAISE EXCEPTION 'signed exam publication fixture %',result; END IF;
 result:=platform.basic_exam_marks(actor,'prepare',
 jsonb_build_object('examId',exam_value),'s05-comp-prepare-001');
 IF result->>'ok'<>'true' THEN RAISE EXCEPTION 'signed canonical prepare fixture %',result; END IF;
 SELECT e.section_id,e.reporting_period_id INTO section_value,period_value
 FROM academics.basic_exam e WHERE e.tenant_id=tenant AND e.exam_id=exam_value;
 IF period_value IS NULL THEN RAISE EXCEPTION 'prepared period missing'; END IF;
 SELECT student_profile_id INTO student_score FROM academics.basic_exam_candidate
 WHERE tenant_id=tenant AND exam_id=exam_value AND roll=2;
 SELECT student_profile_id INTO student_absent FROM academics.basic_exam_candidate
 WHERE tenant_id=tenant AND exam_id=exam_value AND roll=1;
 SELECT student_profile_id INTO student_missing FROM academics.basic_exam_candidate
 WHERE tenant_id=tenant AND exam_id=exam_value AND roll=3;
 INSERT INTO gradebook.assessment(
 tenant_id,section_id,reporting_period_id,policy_version_id,category_id,
 assessment_title,maximum_points,due_at,assessment_state)
 VALUES(tenant,section_value,period_value,policy_value,written_category,
   'S05 Written synthetic input',max_written,clock_timestamp(),'published')
 RETURNING assessment_id INTO written_assessment;
 INSERT INTO gradebook.assessment(
 tenant_id,section_id,reporting_period_id,policy_version_id,category_id,
 assessment_title,maximum_points,due_at,assessment_state)
 VALUES(tenant,section_value,period_value,policy_value,mcq_category,
   'S05 MCQ synthetic input',max_mcq,clock_timestamp(),'published')
 RETURNING assessment_id INTO mcq_assessment;
 result:=academics.basic_exam_subject_grade_preview(tenant,exam_value,subject_value,student_score);
 IF result->>'status'<>'incomplete' OR jsonb_array_length(result->'missing')<>2
 THEN RAISE EXCEPTION 'missing component mapping not explicit %',result; END IF;
 INSERT INTO academics.basic_exam_component_assessment(tenant_id,subject_id,category_id,assessment_id)
 VALUES(tenant,subject_value,written_category,written_assessment),
       (tenant,subject_value,mcq_category,mcq_assessment);
 result:=academics.basic_exam_subject_grade_preview(tenant,exam_value,subject_value,student_score);
 IF result->>'status'<>'incomplete' OR jsonb_array_length(result->'missing')<>2
 THEN RAISE EXCEPTION 'empty gradebook score cannot be inferred %',result; END IF;
 INSERT INTO gradebook.assessment_result(
  tenant_id,assessment_id,student_profile_id,result_state,raw_score,entered_by)
 VALUES
 (tenant,written_assessment,student_score,'scored',65,actor),
 (tenant,mcq_assessment,student_score,'scored',26,actor);
 result:=academics.basic_exam_subject_grade_preview(tenant,exam_value,subject_value,student_score);
 IF result->>'status'<>'graded' OR (result->>'percent')::numeric<>91
 OR result->>'label'<>'A+' OR result->>'passing'<>'true'
 OR (result->>'gradePoint')::numeric<>5 OR
 jsonb_array_length(result->'componentFailures')<>0 OR
 result->'inputEvidence'->'WRITTEN'->>'assessmentId'<>written_assessment::text
 THEN RAISE EXCEPTION 'weighted canonical score calculation %',result; END IF;
 -- Reject a forged student at the storage boundary, not just the preview.
 BEGIN
  INSERT INTO gradebook.assessment_result(
   tenant_id,assessment_id,student_profile_id,result_state,raw_score,entered_by)
  VALUES(tenant,written_assessment,'96000000-0000-4000-8000-000000000002','scored',10,actor);
  RAISE EXCEPTION 'out-of-roster component score inserted';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'component score student outside exam roster' THEN RAISE; END IF;
 END;
 BEGIN
  UPDATE gradebook.assessment_result SET student_profile_id=student_missing
  WHERE tenant_id=tenant AND assessment_id=written_assessment
   AND student_profile_id=student_score;
  RAISE EXCEPTION 'mapped score identity rewrite permitted';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'component score identity is immutable' THEN RAISE; END IF;
 END;
 -- An invalid canonical score cannot be silently clamped to full marks.
 UPDATE gradebook.assessment_result SET raw_score=31
 WHERE tenant_id=tenant AND assessment_id=mcq_assessment
 AND student_profile_id=student_score;
 result:=academics.basic_exam_subject_grade_preview(tenant,exam_value,subject_value,student_score);
 IF result->>'status'<>'invalid-score' THEN RAISE EXCEPTION 'over max gradebook score accepted %',result; END IF;
 -- High weighted total is not a pass when MCQ fails its own threshold.
 UPDATE gradebook.assessment_result SET raw_score=0
 WHERE tenant_id=tenant AND assessment_id=mcq_assessment
 AND student_profile_id=student_score;
 result:=academics.basic_exam_subject_grade_preview(tenant,exam_value,subject_value,student_score);
 IF result->>'status'<>'graded' OR result->>'passing'<>'false'
 OR result->>'label'<>'F' OR (result->>'gradePoint')::numeric<>0
 OR result->'componentFailures'->>0<>'MCQ'
 THEN RAISE EXCEPTION 'per-component independent pass threshold bypassed %',result; END IF;
 UPDATE gradebook.assessment_result SET raw_score=26
 WHERE tenant_id=tenant AND assessment_id=mcq_assessment
 AND student_profile_id=student_score;
 INSERT INTO gradebook.assessment_result(
  tenant_id,assessment_id,student_profile_id,result_state,raw_score,comment,entered_by)
 VALUES
 (tenant,written_assessment,student_absent,'missing',NULL,'Absent in examination',actor),
 (tenant,mcq_assessment,student_absent,'scored',18,NULL,actor),
 (tenant,written_assessment,student_missing,'missing',NULL,NULL,actor),
 (tenant,mcq_assessment,student_missing,'scored',20,NULL,actor);
 result:=academics.basic_exam_subject_grade_preview(tenant,exam_value,subject_value,student_absent);
 IF result->>'status'<>'graded' OR (result->>'percent')::numeric<>18
 OR result->>'passing'<>'false'
 OR result->'componentFailures'->>0<>'WRITTEN'
 THEN RAISE EXCEPTION 'explicit recorded absence must fail component pass %',result; END IF;
 result:=academics.basic_exam_subject_grade_preview(tenant,exam_value,subject_value,student_missing);
 IF result->>'status'<>'incomplete' OR result->'missing'->>0<>'WRITTEN'
 THEN RAISE EXCEPTION 'blank missing must stay incomplete despite zero policy %',result; END IF;
 result:=academics.basic_exam_subject_grade_preview(tenant,exam_value,subject_value,
 '96000000-0000-4000-8000-000000000002');
 IF result->>'status'<>'scope-not-found' THEN RAISE EXCEPTION 'forged student accepted %',result; END IF;
 result:=academics.basic_exam_subject_grade_preview(
  '99300000-0000-4000-8000-000000000001',exam_value,subject_value,student_score);
 IF result->>'status'<>'scope-not-found' THEN RAISE EXCEPTION 'cross tenant accepted %',result; END IF;
 BEGIN
  UPDATE academics.basic_exam_component_assessment
   SET assessment_id=mcq_assessment WHERE tenant_id=tenant AND subject_id=subject_value
   AND category_id=written_category;
  RAISE EXCEPTION 'mapping rewrite permitted';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'exam component evidence is immutable' THEN RAISE; END IF;
 END;
 BEGIN
  INSERT INTO academics.basic_exam_component_assessment(tenant_id,subject_id,category_id,assessment_id)
  VALUES(tenant,subject_value,written_category,mcq_assessment);
  RAISE EXCEPTION 'cross category mapping accepted';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'component assessment source mismatch' THEN RAISE; END IF;
 END;
 INSERT INTO gradebook.gradebook_lock(
  tenant_id,section_id,reporting_period_id,lock_state,locked_by,locked_at
 ) VALUES(tenant,section_value,period_value,'locked',actor,clock_timestamp());
 BEGIN
  INSERT INTO gradebook.assessment_result(
   tenant_id,assessment_id,student_profile_id,result_state,raw_score,entered_by
  ) VALUES(tenant,written_assessment,student_score,'scored',15,actor);
  RAISE EXCEPTION 'new component score inserted after lock';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'locked component gradebook rejects new score' THEN RAISE; END IF;
 END;
 BEGIN
  INSERT INTO academics.basic_exam_component_assessment(
   tenant_id,subject_id,category_id,assessment_id
  ) VALUES(tenant,subject_value,written_category,written_assessment);
  RAISE EXCEPTION 'component attachment inserted after lock';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'component assessment source mismatch' THEN RAISE; END IF;
 END;
END $test$;
DO $guards$
BEGIN
 IF has_table_privilege('app_production_runtime','academics.basic_exam_component_assessment','SELECT')
 OR has_function_privilege('app_production_runtime','academics.basic_exam_subject_grade_preview(uuid,uuid,uuid,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'private grade calculation accessible to runtime'; END IF;
 IF EXISTS(
  SELECT 1 FROM gradebook.grade_calculation_snapshot z
  JOIN gradebook.grading_policy_version v USING(tenant_id,policy_version_id)
  WHERE v.policy_key='school-config:COMPONENT30'
 ) OR EXISTS(
  SELECT 1 FROM gradebook.grade_publication pub
  JOIN gradebook.grade_calculation_snapshot z USING(tenant_id,snapshot_id)
  JOIN gradebook.grading_policy_version v USING(tenant_id,policy_version_id)
  WHERE v.policy_key='school-config:COMPONENT30'
 )
 THEN RAISE EXCEPTION 'component preview created a synthetic policy grade snapshot/publication'; END IF;
END $guards$;
SELECT 'BASIC-30: canonical component mapping, weighted grade, absent/missing, tenant isolation and read-only grade preview PASS' AS result;
