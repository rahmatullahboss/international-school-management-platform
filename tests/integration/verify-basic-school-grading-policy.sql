\set ON_ERROR_STOP on
-- S05: synthetic-only security, policy version CAS, immutable history, no gradebook reassignment.
SET ROLE app_production_runtime;
DO $test$
DECLARE
 admin uuid:='99300000-0000-4000-8000-000000000008';
 low uuid:='99300000-0000-4000-8000-000000000009';
 teacher uuid:='99300000-0000-4000-8000-000000000020';
 multicampus uuid:='97000000-0000-4000-8000-000000000099';
 p jsonb; result jsonb; policy_id uuid; second_id uuid;
BEGIN
 result:=platform.basic_school_grading_policy(admin,'list','{}','');
 IF result->>'ok'<>'true' OR jsonb_array_length(result->'policies')<>0
 THEN RAISE EXCEPTION 'Initial policy catalogue %',result; END IF;
 result:=platform.basic_school_grading_policy(teacher,'list','{}','');
 IF result->>'reason'<>'permission-denied' THEN RAISE EXCEPTION 'teacher access %',result; END IF;
 result:=platform.basic_school_grading_policy(low,'list','{}','');
 IF result->>'reason'<>'permission-denied' THEN RAISE EXCEPTION 'aal1 access %',result; END IF;
 result:=platform.basic_school_grading_policy(multicampus,'list','{}','');
 IF result->>'reason'<>'tenant-admin-required' THEN RAISE EXCEPTION 'multi campus access %',result; END IF;
 p:=jsonb_build_object(
  'code','GENERAL','name','School configured scale','mode','numeric','missing','incomplete',
  'decimals',2,'expectedVersion',0,'optionalBonus',jsonb_build_object('threshold',2,'cap',3),
  'components',jsonb_build_array(
    jsonb_build_object('code','WRITTEN','label','Written','weight',70,'minimumPass',33),
    jsonb_build_object('code','MCQ','label','Multiple choice','weight',30,'minimumPass',30)),
  'bands',jsonb_build_array(
    jsonb_build_object('label','F','minPercent',0,'passing',false,'gradePoint',0),
    jsonb_build_object('label','B','minPercent',50,'passing',true,'gradePoint',3),
    jsonb_build_object('label','A','minPercent',70,'passing',true,'gradePoint',4)));
 result:=platform.basic_school_grading_policy(admin,'publish',p||'{"bad":true}','s05-invalid-001');
 IF result->>'reason'<>'invalid' THEN RAISE EXCEPTION 'extra field accepted %',result; END IF;
 result:=platform.basic_school_grading_policy(admin,'publish',
   jsonb_set(p,'{components,1,weight}','20'::jsonb),'s05-wrong-weight');
 IF result->>'reason'<>'invalid' THEN RAISE EXCEPTION 'invalid weight accepted %',result; END IF;
 result:=platform.basic_school_grading_policy(admin,'publish',
   jsonb_set(p,'{bands,1,minPercent}','0'::jsonb),'s05-bands-duplicate');
 IF result->>'reason'<>'invalid' THEN RAISE EXCEPTION 'overlapping grade bands %',result; END IF;
 result:=platform.basic_school_grading_policy(admin,'publish',
   jsonb_set(jsonb_set(p,'{components,0,weight}','70.001'::jsonb),
     '{components,1,weight}','29.999'::jsonb),'s05-precision-001');
 IF result->>'reason'<>'invalid' THEN RAISE EXCEPTION 'fractional weights accepted %',result; END IF;
 result:=platform.basic_school_grading_policy(admin,'publish',
   jsonb_set(p,'{bands,1,minPercent}','50.001'::jsonb),'s05-precision-002');
 IF result->>'reason'<>'invalid' THEN RAISE EXCEPTION 'fractional grade threshold accepted %',result; END IF;
 result:=platform.basic_school_grading_policy(admin,'publish',p,'s05-publish-0001');
 IF result->>'ok'<>'true' OR result->>'version'<>'1' THEN RAISE EXCEPTION 'publish %',result; END IF;
 policy_id:=(result->>'id')::uuid;
 result:=platform.basic_school_grading_policy(admin,'publish',p,'s05-publish-0001');
 IF result->>'replayed'<>'true' OR (result->>'id')::uuid<>policy_id
 THEN RAISE EXCEPTION 'replay %',result; END IF;
 result:=platform.basic_school_grading_policy(admin,'publish',p||'{"expectedVersion":1}','s05-publish-0001');
 IF result->>'reason'<>'conflict' THEN RAISE EXCEPTION 'replay payload mutation %',result; END IF;
 result:=platform.basic_school_grading_policy(admin,'publish',p,'s05-cas-0001');
 IF result->>'reason'<>'revision-conflict' THEN RAISE EXCEPTION 'CAS %',result; END IF;
 result:=platform.basic_school_grading_policy(admin,'publish',p||'{"expectedVersion":1,"name":"Second scale"}','s05-publish-0002');
 IF result->>'ok'<>'true' OR result->>'version'<>'2'
 THEN RAISE EXCEPTION 'revision publication %',result; END IF;
 second_id:=(result->>'id')::uuid;
 IF second_id=policy_id THEN RAISE EXCEPTION 'policy identity not versioned'; END IF;
 result:=platform.basic_school_grading_policy(admin,'publish',
 jsonb_build_object('code','NOORANI','name','Noorani rubric','mode','qualitative',
 'missing','incomplete','decimals',0,'expectedVersion',0,'optionalBonus',null,
 'components',jsonb_build_array(
 jsonb_build_object('code','ORAL','label','Oral','weight',100,'minimumPass',0)),
 'bands',jsonb_build_array(
 jsonb_build_object('label','Need practice','minPercent',0,'gradePoint',null,'passing',false),
 jsonb_build_object('label','Progressing','minPercent',50,'gradePoint',null,'passing',true))),
 's05-qualitative-0001');
 IF result->>'ok'<>'true' OR result->>'version'<>'1' THEN RAISE EXCEPTION 'qualitative rubric %',result; END IF;
 result:=platform.basic_school_grading_policy(admin,'list','{}','');
 IF result->>'ok'<>'true' OR jsonb_array_length(result->'policies')<>3
 THEN RAISE EXCEPTION 'policy catalogue readback %',result; END IF;
END $test$;
RESET ROLE;
DO $check$
DECLARE tenant uuid:='99300000-0000-4000-8000-000000000001'; policy_id uuid;
BEGIN
 SELECT c.policy_version_id INTO policy_id FROM gradebook.school_grading_policy_config c
 JOIN gradebook.grading_policy_version v USING(tenant_id,policy_version_id)
 WHERE c.tenant_id=tenant AND v.policy_key='school-config:GENERAL' AND v.version_label='1';
 IF policy_id IS NULL THEN RAISE EXCEPTION 'published config missing'; END IF;
 IF (SELECT sum(weight_percent) FROM gradebook.assessment_category
     WHERE tenant_id=tenant AND policy_version_id=policy_id)<>100
    OR (SELECT count(*) FROM gradebook.grade_scale_level
     WHERE tenant_id=tenant AND policy_version_id=policy_id)<>3
 THEN RAISE EXCEPTION 'canonical gradebook categories/scale mismatch'; END IF;
 IF (SELECT count(*) FROM gradebook.grade_calculation_snapshot WHERE tenant_id=tenant)>0
 THEN RAISE EXCEPTION 'gradebook publication unexpectedly changed'; END IF;
 BEGIN
  UPDATE gradebook.school_grading_policy_config SET config='{}'::jsonb
  WHERE tenant_id=tenant AND policy_version_id=policy_id;
  RAISE EXCEPTION 'config edit was permitted';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'school grading policy versions are immutable' THEN RAISE; END IF;
 END;
 BEGIN
  UPDATE gradebook.grading_policy_version SET version_label='999'
  WHERE tenant_id=tenant AND policy_version_id=policy_id;
  RAISE EXCEPTION 'published parent edit was permitted';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'published grading policy versions are immutable' THEN RAISE; END IF;
 END;
 BEGIN
  UPDATE gradebook.assessment_category SET weight_percent=99
  WHERE tenant_id=tenant AND policy_version_id=policy_id;
  RAISE EXCEPTION 'published category edit permitted';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'published school grading category or scale is immutable' THEN RAISE; END IF;
 END;
 BEGIN
  DELETE FROM gradebook.grade_scale_level
  WHERE tenant_id=tenant AND policy_version_id=policy_id;
  RAISE EXCEPTION 'published grade-scale delete permitted';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'published school grading category or scale is immutable' THEN RAISE; END IF;
 END;
 IF has_table_privilege('app_production_runtime','gradebook.school_grading_policy_config','SELECT')
 THEN RAISE EXCEPTION 'runtime direct table access'; END IF;
END $check$;
SELECT 'S05: immutable canonical grading policy revision, CAS, ID replay, role isolation, qualitative policy and no results mutation PASS' AS result;
