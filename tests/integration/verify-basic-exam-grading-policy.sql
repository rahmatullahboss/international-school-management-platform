\set ON_ERROR_STOP on
-- BASIC-29 is planning-only: no raw marks or calculated grades may be rewritten.
-- Synthetic tenant 950... populated by BASIC-06/12 verification; S05 policy by fixture.
INSERT INTO iam.role_permission(tenant_id,role_id,permission_key) VALUES
 ('95000000-0000-4000-8000-000000000001',
 '95000000-0000-4000-8000-000000000005','academics.exam.manage')
ON CONFLICT DO NOTHING;
DO $seed$
DECLARE policy_one uuid; policy_two uuid;
BEGIN
 INSERT INTO gradebook.grading_policy_version(
 tenant_id,policy_key,version_label,calculation_mode,missing_score_treatment,
 rounding_decimals,publication_state
 ) VALUES
 ('95000000-0000-4000-8000-000000000001','school-config:EXAM29','1',
  'traditional','exclude',2,'published') RETURNING policy_version_id INTO policy_one;
 INSERT INTO gradebook.school_grading_policy_config(tenant_id,policy_version_id,config,created_by)
 VALUES('95000000-0000-4000-8000-000000000001',policy_one,
  '{"code":"EXAM29","name":"Exam Policy A","mode":"numeric"}'::jsonb,
  '97000000-0000-4000-8000-000000000099');
 INSERT INTO gradebook.grading_policy_version(
 tenant_id,policy_key,version_label,calculation_mode,missing_score_treatment,
 rounding_decimals,publication_state
 ) VALUES
 ('95000000-0000-4000-8000-000000000001','school-config:EXAM29','2',
  'traditional','exclude',2,'published') RETURNING policy_version_id INTO policy_two;
 INSERT INTO gradebook.school_grading_policy_config(tenant_id,policy_version_id,config,created_by)
 VALUES('95000000-0000-4000-8000-000000000001',policy_two,
  '{"code":"EXAM29","name":"Exam Policy B","mode":"numeric"}'::jsonb,
  '97000000-0000-4000-8000-000000000099');
END $seed$;
SET ROLE app_production_runtime;
DO $tests$
DECLARE
 manager uuid:='96000000-0000-4000-8000-000000000001';
 approver uuid:='97000000-0000-4000-8000-000000000099';
 denied uuid:='96000000-0000-4000-8000-000000000002';
 tenant uuid:='95000000-0000-4000-8000-000000000001';
 eid uuid; published_eid uuid; policy_one uuid; policy_two uuid; other_policy uuid;
 result jsonb; request jsonb; scope jsonb;
BEGIN
  result:=platform.basic_exams(manager,'create',
 jsonb_build_object('sectionId','96000000-0000-4000-8000-000000000015',
  'title','S05 planning only exam'),'s05-bind-create-exam');
 IF result->>'ok'<>'true' THEN RAISE EXCEPTION 'exam draft fixture %',result; END IF;
 eid:=(result->>'examId')::uuid;
 scope:=jsonb_build_object('examId',eid);
 result:=platform.basic_exam_grading_policy(denied,'read',scope,'');
 IF result->>'reason'<>'permission-denied' THEN RAISE EXCEPTION 'wrong role read %',result; END IF;
 result:=platform.basic_exam_grading_policy(approver,'read',scope,'');
 IF result->>'ok'<>'true' OR result->>'version'<>'0' OR
 result->>'mode'<>'planning-only' OR jsonb_array_length(result->'available')<>2
 THEN RAISE EXCEPTION 'initial scoped catalogue %',result; END IF;
 SELECT (a.value->>'id')::uuid INTO policy_one
 FROM jsonb_array_elements(result->'available') a(value) WHERE a.value->>'version'='1';
 SELECT (a.value->>'id')::uuid INTO policy_two
 FROM jsonb_array_elements(result->'available') a(value) WHERE a.value->>'version'='2';
 IF policy_one IS NULL OR policy_two IS NULL THEN RAISE EXCEPTION 'policy IDs missing from authorized read'; END IF;
 result:=platform.basic_school_grading_policy(
   '99300000-0000-4000-8000-000000000008','list','{}','');
 SELECT (a.value->>'id')::uuid INTO other_policy
 FROM jsonb_array_elements(COALESCE(result->'policies','[]'::jsonb)) a(value) LIMIT 1;
 request:=scope||jsonb_build_object('policyId',policy_one,'expectedVersion',0);
 result:=platform.basic_exam_grading_policy(denied,'select',request,'s05-denied-0001');
 IF result->>'reason'<>'permission-denied' THEN RAISE EXCEPTION 'wrong role select %',result; END IF;
 result:=platform.basic_exam_grading_policy(approver,'select',
 request||jsonb_build_object('tenantId','forged'),'s05-extra-0001');
 IF result->>'reason'<>'invalid' THEN RAISE EXCEPTION 'forged tenant property accepted %',result; END IF;
 IF other_policy IS NOT NULL THEN
  result:=platform.basic_exam_grading_policy(approver,'select',
  request||jsonb_build_object('policyId',other_policy),'s05-cross-tenant-0001');
  IF result->>'reason'<>'scope-not-found' THEN RAISE EXCEPTION 'cross-tenant policy %',result; END IF;
 END IF;
 result:=platform.basic_exam_grading_policy(approver,'select',request,'s05-bind-select-0001');
 IF result->>'ok'<>'true' OR result->>'version'<>'1'
 THEN RAISE EXCEPTION 'binding v1 %',result; END IF;
 result:=platform.basic_exam_grading_policy(approver,'select',request,'s05-bind-select-0001');
 IF result->>'replayed'<>'true' THEN RAISE EXCEPTION 'same-key replay %',result; END IF;
 result:=platform.basic_exam_grading_policy(approver,'select',
 request||jsonb_build_object('policyId',policy_two),'s05-bind-select-0001');
 IF result->>'reason'<>'conflict' THEN RAISE EXCEPTION 'key repurpose %',result; END IF;
 result:=platform.basic_exam_grading_policy(approver,'select',request,'s05-bind-stale-0001');
 IF result->>'reason'<>'revision-conflict' THEN RAISE EXCEPTION 'CAS stale %',result; END IF;
 result:=platform.basic_exam_grading_policy(approver,'select',
 request||jsonb_build_object('policyId',policy_two,'expectedVersion',1),'s05-bind-select-0002');
 IF result->>'ok'<>'true' OR result->>'version'<>'2'
 THEN RAISE EXCEPTION 'binding v2 %',result; END IF;
 result:=platform.basic_exam_grading_policy(approver,'read',scope,'');
 IF result->>'version'<>'2' OR result->>'policyId'<>policy_two::text
 THEN RAISE EXCEPTION 'readback %',result; END IF;
 result:=platform.basic_exams(approver,'list','{}','');
 SELECT (a.value->>'id')::uuid INTO published_eid
 FROM jsonb_array_elements(result->'exams') a(value)
 WHERE a.value->>'state'='published' LIMIT 1;
 IF published_eid IS NULL THEN RAISE EXCEPTION 'published fixture absent in authorized list'; END IF;
 result:=platform.basic_exam_grading_policy(approver,'select',
 jsonb_build_object('examId',published_eid,'policyId',policy_one,'expectedVersion',0),
 's05-bind-published-001');
 IF result->>'reason'<>'revision-conflict' THEN RAISE EXCEPTION 'published binding accepted %',result; END IF;
END $tests$;
RESET ROLE;

DO $audit$
DECLARE tenant uuid:='95000000-0000-4000-8000-000000000001'; eid uuid;
BEGIN
 SELECT exam_id INTO eid FROM academics.basic_exam WHERE tenant_id=tenant
 AND title='S05 planning only exam';
 IF eid IS NULL THEN RAISE EXCEPTION 'exam disappeared'; END IF;
 IF (SELECT COUNT(*) FROM academics.basic_exam_grading_policy_history
  WHERE tenant_id=tenant AND exam_id=eid)<>2
 THEN RAISE EXCEPTION 'history revisions absent'; END IF;
 IF (SELECT COUNT(*) FROM gradebook.assessment a
  JOIN academics.basic_exam_subject s ON s.tenant_id=a.tenant_id AND s.assessment_id=a.assessment_id
  WHERE s.tenant_id=tenant AND s.exam_id=eid)>0
 THEN RAISE EXCEPTION 'planning policy created assessment results'; END IF;
 BEGIN
  DELETE FROM academics.basic_exam_grading_policy_history
  WHERE tenant_id=tenant AND exam_id=eid;
  RAISE EXCEPTION 'history erase allowed';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'basic exam grading selection history is immutable' THEN RAISE; END IF;
 END;
 IF has_table_privilege('app_production_runtime','academics.basic_exam_grading_policy_selection','SELECT')
 OR has_table_privilege('app_production_runtime','academics.basic_exam_grading_policy_history','SELECT')
 THEN RAISE EXCEPTION 'runtime direct binding/history read allowed'; END IF;
 IF EXISTS(SELECT 1 FROM gradebook.grade_calculation_snapshot WHERE tenant_id=tenant)
 THEN RAISE EXCEPTION 'unexpected synthetic grade snapshots'; END IF;
END $audit$;
-- Model an already-published exam inside a rolled-back transaction, proving
-- the database trigger prevents any overwrite even for a privileged SQL writer.
BEGIN;
UPDATE academics.basic_exam
 SET state='published',approved_by='97000000-0000-4000-8000-000000000099',
     approved_at=clock_timestamp()
 WHERE tenant_id='95000000-0000-4000-8000-000000000001'
   AND title='S05 planning only exam';
DO $published_guard$
DECLARE eid uuid;
BEGIN
 SELECT exam_id INTO eid FROM academics.basic_exam
 WHERE tenant_id='95000000-0000-4000-8000-000000000001'
 AND title='S05 planning only exam' AND state='published';
 IF eid IS NULL THEN RAISE EXCEPTION 'temporary published fixture missing'; END IF;
 BEGIN
  UPDATE academics.basic_exam_grading_policy_selection
   SET revision=revision+1
   WHERE tenant_id='95000000-0000-4000-8000-000000000001' AND exam_id=eid;
  RAISE EXCEPTION 'published exam policy was mutable';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'exam policy selection locked' THEN RAISE; END IF;
 END;
END $published_guard$;
ROLLBACK;
SELECT 'BASIC-29: draft-only policy metadata, CAS/replay, cross-tenant/role, published lock, immutable history and no marks mutation PASS' AS result;
