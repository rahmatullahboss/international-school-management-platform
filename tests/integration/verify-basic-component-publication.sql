\set ON_ERROR_STOP on
-- Source candidate negative tests: use disposable signed writer fixture.
DO $test$
DECLARE eid uuid; res jsonb; tenant uuid:='95000000-0000-4000-8000-000000000001';
 teacher uuid:='99000000-0000-4000-8000-000000000008';
 approver uuid:='97000000-0000-4000-8000-000000000099';
BEGIN
 IF has_function_privilege('app_production_runtime','academics.basic_exam_component_finalize(uuid,uuid,text,text)','EXECUTE')
 OR has_function_privilege('app_production_runtime','academics.basic_exam_component_release_plan(uuid,uuid)','EXECUTE')
 OR has_table_privilege('app_production_runtime','academics.basic_exam_result_release','SELECT')
 OR has_table_privilege('app_production_runtime','academics.basic_exam_result_student','SELECT')
 OR has_table_privilege('app_production_runtime','academics.basic_exam_result_subject','SELECT')
 THEN RAISE EXCEPTION 'private publication boundary exposed'; END IF;
 IF EXISTS(SELECT 1 FROM academics.basic_exam_result_release)
 THEN RAISE EXCEPTION 'migration published historical grades'; END IF;
 SELECT exam_id INTO eid FROM academics.basic_exam WHERE tenant_id=tenant AND title='S05 signed component writer QA';
 IF eid IS NULL THEN RAISE EXCEPTION 'BASIC-31 signed fixture required'; END IF;
 res:=academics.basic_exam_component_finalize(teacher,eid,repeat('0',64),'s05-finalize-denied-001');
 IF res->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'teacher approval %',res; END IF;
 res:=academics.basic_exam_component_finalize(approver,eid,'invalid','s05-finalize-invalid-001');
 IF res->>'reason' IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'invalid hash %',res; END IF;
 res:=academics.basic_exam_component_finalize(approver,eid,repeat('0',64),'s05-finalize-locked-001');
 IF res->>'ok' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'locked/incomplete release accepted %',res; END IF;
 res:=academics.basic_exam_published_result_read(approver,eid,'95000000-0000-4000-8000-000000000099');
 IF res->>'ok' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'unpublished readback accepted %',res; END IF;
 IF EXISTS(SELECT 1 FROM academics.basic_exam_result_release WHERE tenant_id=tenant AND exam_id=eid)
 THEN RAISE EXCEPTION 'rejected finalization wrote release'; END IF;
 IF EXISTS(SELECT 1 FROM gradebook.grade_calculation_snapshot z JOIN academics.basic_exam e
  ON e.tenant_id=z.tenant_id AND e.reporting_period_id=z.reporting_period_id AND e.section_id=z.section_id
  WHERE e.tenant_id=tenant AND e.exam_id=eid)
 THEN RAISE EXCEPTION 'rejected finalization wrote snapshot'; END IF;
END $test$;
SELECT 'BASIC-33 private ACL and negative finalization assertions PASS' AS result;
