\set ON_ERROR_STOP on
-- Synthetic, read-only arithmetic and privilege assertions.
DO $test$
DECLARE cfg jsonb:='{"mode":"numeric","bands":[{"gradePoint":0},{"gradePoint":5}],"optionalBonus":{"threshold":2,"cap":3}}';
 req4 jsonb:='{"role":"required","outcome":{"status":"graded","passing":true,"gradePoint":4}}';
 req5 jsonb:='{"role":"required","outcome":{"status":"graded","passing":true,"gradePoint":5}}';
 fail_req jsonb:='{"role":"required","outcome":{"status":"graded","passing":false,"gradePoint":null}}';
 fourth jsonb:='{"role":"fourth","outcome":{"status":"graded","passing":true,"gradePoint":3}}';
 fourth5 jsonb:='{"role":"fourth","outcome":{"status":"graded","passing":true,"gradePoint":5}}';
 missing jsonb:='{"role":"required","outcome":{"status":"incomplete"}}';
 result jsonb;
BEGIN
 result:=academics.basic_exam_gpa_aggregate(cfg,jsonb_build_array(req4,req4,fourth));
 IF result->>'status'<>'calculated' OR (result->>'gpa')::numeric<>4.5 OR (result->>'bonus')::numeric<>1
 THEN RAISE EXCEPTION 'fourth bonus %',result; END IF;
 result:=academics.basic_exam_gpa_aggregate(cfg,jsonb_build_array(req5,req5,fourth5));
 IF (result->>'gpa')::numeric IS DISTINCT FROM 5::numeric THEN RAISE EXCEPTION 'GPA maximum %',result; END IF;
 result:=academics.basic_exam_gpa_aggregate(cfg,jsonb_build_array(req4,fail_req,fourth5));
 IF result->>'status'<>'failed' OR result->>'gpa' IS NOT NULL THEN RAISE EXCEPTION 'required failure %',result; END IF;
 result:=academics.basic_exam_gpa_aggregate(cfg,jsonb_build_array(req4,missing));
 IF result->>'status'<>'incomplete' THEN RAISE EXCEPTION 'missing required %',result; END IF;
 result:=academics.basic_exam_gpa_aggregate(cfg,jsonb_build_array(req4,fourth,fourth5));
 IF result->>'status'<>'invalid-allocation' THEN RAISE EXCEPTION 'duplicate fourth %',result; END IF;
 result:=academics.basic_exam_gpa_aggregate(cfg,jsonb_build_array(fourth));
 IF result->>'status'<>'invalid-allocation' THEN RAISE EXCEPTION 'no required subject %',result; END IF;
 result:=academics.basic_exam_gpa_aggregate(cfg||'{"optionalBonus":null}'::jsonb,jsonb_build_array(req4,fourth5));
 IF (result->>'gpa')::numeric IS DISTINCT FROM 4::numeric THEN RAISE EXCEPTION 'disabled bonus %',result; END IF;
 result:=academics.basic_exam_gpa_aggregate('{"mode":"qualitative"}',jsonb_build_array(req4));
 IF result->>'status'<>'not-applicable' OR result ? 'gpa' THEN RAISE EXCEPTION 'qualitative GPA %',result; END IF;
 result:=academics.basic_exam_gpa_aggregate(cfg,jsonb_build_array('{"role":"required","outcome":{"status":"graded","passing":true,"gradePoint":9}}'::jsonb));
 IF result->>'status'<>'invalid-score' THEN RAISE EXCEPTION 'invalid grade point %',result; END IF;
 result:=academics.basic_exam_gpa_aggregate(cfg,jsonb_build_array(req4,'{"role":"fourth","outcome":{"status":"graded","passing":false,"gradePoint":null}}'::jsonb));
 IF (result->>'gpa')::numeric IS DISTINCT FROM 4::numeric OR (result->>'bonus')::numeric IS DISTINCT FROM 0::numeric THEN RAISE EXCEPTION 'failed fourth penalized core %',result; END IF;
 IF has_table_privilege('app_production_runtime','academics.basic_exam_grade_course_binding','SELECT')
 OR has_function_privilege('app_production_runtime','academics.basic_exam_gpa_aggregate(jsonb,jsonb)','EXECUTE')
 OR has_function_privilege('app_production_runtime','academics.basic_exam_student_gpa_preview(uuid,uuid,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'private GPA boundary exposed'; END IF;
END $test$;
-- Read-only function-contract assertions: a multi-placement section must not
-- freeze an arbitrary grade-course policy during draft -> publish.
DO $freeze_contract$
DECLARE def text;
BEGIN
 SELECT pg_get_functiondef('academics.basic_exam_freeze_grade_course()'::regprocedure) INTO def;
 IF def NOT LIKE '%policy_count>1%'
   OR def NOT LIKE '%unassigned_count>0%'
   OR def NOT LIKE '%ambiguous grade-course allocation%'
   OR def NOT LIKE '%grade-course policy revision missing%'
 THEN RAISE EXCEPTION 'BASIC-32 ambiguous allocation guard absent'; END IF;
END $freeze_contract$;
-- Existing candidate fixtures predate BASIC-32; never fabricate historical binding.
DO $historical$
DECLARE e record; student uuid; result jsonb;
BEGIN
 SELECT tenant_id,exam_id INTO e FROM academics.basic_exam WHERE title='S05 signed component writer QA' LIMIT 1;
 IF FOUND THEN
  PERFORM set_config('app.tenant_id',e.tenant_id::text,true);
  SELECT student_profile_id INTO student FROM academics.basic_exam_candidate
  WHERE tenant_id=e.tenant_id AND exam_id=e.exam_id LIMIT 1;
  result:=academics.basic_exam_student_gpa_preview(e.tenant_id,e.exam_id,student);
  IF result->>'status'<>'allocation-not-configured' THEN RAISE EXCEPTION 'historical exam incorrectly allocated %',result; END IF;
 END IF;
END $historical$;
SELECT 'BASIC-32 private GPA arithmetic, historical fail-closed and runtime ACL PASS' AS result;
