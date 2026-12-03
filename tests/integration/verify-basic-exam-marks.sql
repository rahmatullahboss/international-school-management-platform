\set ON_ERROR_STOP on
INSERT INTO iam.role_permission(tenant_id,role_id,permission_key) VALUES
('95000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000005','academics.marks.approve'),
('95000000-0000-4000-8000-000000000001','99000000-0000-4000-8000-000000000003','academics.marks.write') ON CONFLICT DO NOTHING;
SET ROLE app_production_runtime;
DO $test$
DECLARE teacher uuid:='99000000-0000-4000-8000-000000000008'; approver uuid:='97000000-0000-4000-8000-000000000099'; denied uuid:='96000000-0000-4000-8000-000000000001'; res jsonb; scope jsonb; sub jsonb; req jsonb; lines jsonb; rev bigint; final_req jsonb;
BEGIN
 res:=platform.basic_exam_marks(denied,'list','{}','');IF res->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'denied %',res;END IF;
 res:=platform.basic_exam_marks(teacher,'list','{}','');IF res->>'ok' IS DISTINCT FROM 'true' OR jsonb_array_length(res->'exams')<>1 THEN RAISE EXCEPTION 'list %',res;END IF;
 scope:=jsonb_build_object('examId',res->'exams'->0->>'id');
 res:=platform.basic_exam_marks(teacher,'prepare',scope,'marks-unauth-001');IF res->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'prepare denial %',res;END IF;
 res:=platform.basic_exam_marks(approver,'prepare',scope,'marks-prepare-001');IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'prepare %',res;END IF;
 res:=platform.basic_exam_marks(approver,'prepare',scope,'marks-prepare-001');IF res->>'replayed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'prepare replay %',res;END IF;
 res:=platform.basic_exam_marks(approver,'detail',scope,'');rev:=(res->>'version')::bigint;
 res:=platform.basic_exam_marks(approver,'finalize',scope||jsonb_build_object('version',rev),'marks-early-final');IF res->>'reason' IS DISTINCT FROM 'incomplete' THEN RAISE EXCEPTION 'incomplete %',res;END IF;
 res:=platform.basic_exam_marks(teacher,'detail',scope,'');
 IF jsonb_array_length(res->'subjects')<>2 THEN RAISE EXCEPTION 'subject list %',res;END IF;
 FOR sub IN SELECT value FROM jsonb_array_elements(res->'subjects') LOOP
 SELECT jsonb_agg(jsonb_build_object('studentId',r->>'studentId','state',CASE WHEN r->>'roll'='1' THEN 'absent' ELSE 'scored' END,'score',CASE WHEN r->>'roll'='1' THEN NULL ELSE '75.50' END)) INTO lines FROM jsonb_array_elements(sub->'rows') r;
 req:=scope||jsonb_build_object('subjectId',sub->>'id','version',(sub->>'version')::bigint,'lines',lines);
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(lines) r WHERE r->>'state'='absent') THEN RAISE EXCEPTION 'fixture absence';END IF;
 res:=platform.basic_exam_marks(teacher,'save',req||jsonb_build_object('lines',jsonb_build_array(jsonb_build_object('studentId',lines->0->>'studentId','state','scored','score','101'))),'marks-invalid-'||(sub->>'id'));IF res->>'reason' IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'over maximum %',res;END IF;
 res:=platform.basic_exam_marks(teacher,'save',req,'marks-save-'||(sub->>'id'));IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'save %',res;END IF;
 res:=platform.basic_exam_marks(teacher,'save',req,'marks-save-'||(sub->>'id'));IF res->>'replayed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'save replay %',res;END IF;
 res:=platform.basic_exam_marks(teacher,'save',req,'marks-stale-'||(sub->>'id'));IF res->>'reason' IS DISTINCT FROM 'revision-conflict' THEN RAISE EXCEPTION 'stale %',res;END IF;
 END LOOP;
 res:=platform.basic_exam_marks(approver,'finalize',scope||jsonb_build_object('version',rev),'marks-stale-final');IF res->>'reason' IS DISTINCT FROM 'revision-conflict' THEN RAISE EXCEPTION 'stale finalize %',res;END IF;
 res:=platform.basic_exam_marks(approver,'detail',scope,'');final_req:=scope||jsonb_build_object('version',(res->>'version')::bigint);
 res:=platform.basic_exam_marks(approver,'finalize',final_req,'marks-final-001');IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'final %',res;END IF;
 res:=platform.basic_exam_marks(approver,'finalize',final_req,'marks-final-001');IF res->>'replayed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'final replay %',res;END IF;
 res:=platform.basic_exam_marks(teacher,'detail',scope,'');IF res->>'final' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'final readback %',res;END IF;
 res:=platform.basic_exam_marks(teacher,'save',req,'marks-locked-001');IF res->>'reason' IS DISTINCT FROM 'revision-conflict' THEN RAISE EXCEPTION 'locked %',res;END IF;
END $test$;
RESET ROLE;
DO $test$ BEGIN
 IF (SELECT count(*) FROM gradebook.assessment_result r JOIN academics.basic_exam_subject b ON b.tenant_id=r.tenant_id AND b.assessment_id=r.assessment_id)<>6 THEN RAISE EXCEPTION 'canonical marks parity';END IF;
 IF has_table_privilege('app_production_runtime','gradebook.assessment_result','SELECT') THEN RAISE EXCEPTION 'direct grade access';END IF;
END $test$;
SELECT 'Canonical exam marks, absence, bounds, independent finalization, stale/replay and lock PASS' AS result;
