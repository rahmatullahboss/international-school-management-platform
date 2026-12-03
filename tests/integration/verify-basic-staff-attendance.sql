\set ON_ERROR_STOP on
BEGIN;
INSERT INTO iam.role_permission(tenant_id,role_id,permission_key) VALUES
('99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000005','hr.attendance.correct'),
('99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000015','hr.attendance.manage') ON CONFLICT DO NOTHING;
SET ROLE app_production_runtime;
DO $test$
DECLARE admin uuid:='99300000-0000-4000-8000-000000000008'; low uuid:='99300000-0000-4000-8000-000000000009'; operator_id uuid:='99300000-0000-4000-8000-000000000020'; staff_id_value uuid:='99300000-0000-4000-8000-000000000019'; r jsonb; d text; line jsonb; req jsonb;
BEGIN
 r:=platform.basic_staff_attendance('96000000-0000-4000-8000-000000000001','list','{}','');IF r->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'denial %',r;END IF;
 r:=platform.basic_staff_attendance(operator_id,'list','{}','');IF r->>'ok' IS DISTINCT FROM 'true' OR jsonb_array_length(r->'rows')<>1 OR r->'rows'->0->>'status' IS NOT NULL OR r->'rows'->0->>'version'<>'0' THEN RAISE EXCEPTION 'initial %',r;END IF;d:=r->>'date';
 line:=jsonb_build_object('staffId',staff_id_value,'status','present','minutes',420,'version','0','note','QA register');
 req:=jsonb_build_object('date',d,'lines',jsonb_build_array(line));
 r:=platform.basic_staff_attendance(operator_id,'save',jsonb_build_object('date',d,'lines',jsonb_build_array(line,line)),'staff-att-duplicate');IF r->>'reason' IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'duplicate %',r;END IF;
 r:=platform.basic_staff_attendance(operator_id,'save',jsonb_build_object('date',d,'lines',jsonb_build_array(line,line||jsonb_build_object('staffId','99000000-0000-4000-8000-000000000006'))),'staff-att-cross-tenant');IF r->>'reason' IS DISTINCT FROM 'scope-not-found' THEN RAISE EXCEPTION 'foreign staff %',r;END IF;
 r:=platform.basic_staff_attendance(operator_id,'list','{}','');IF r->'rows'->0->>'version'<>'0' THEN RAISE EXCEPTION 'partial write %',r;END IF;
 r:=platform.basic_staff_attendance(operator_id,'save',req,'staff-att-save-001');IF r->>'ok' IS DISTINCT FROM 'true' OR r->>'changed'<>'1' THEN RAISE EXCEPTION 'save %',r;END IF;
 r:=platform.basic_staff_attendance(operator_id,'save',req,'staff-att-save-001');IF r->>'replayed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'replay %',r;END IF;
 r:=platform.basic_staff_attendance(operator_id,'save',req,'staff-att-stale');IF r->>'reason' IS DISTINCT FROM 'revision-conflict' THEN RAISE EXCEPTION 'stale %',r;END IF;
 line:=line||jsonb_build_object('status','late','minutes',390,'version','1','note','Verified time correction');req:=jsonb_build_object('date',d,'lines',jsonb_build_array(line));
 r:=platform.basic_staff_attendance(operator_id,'save',req,'staff-att-overwrite');IF r->>'reason' IS DISTINCT FROM 'attendance-review-required' THEN RAISE EXCEPTION 'overwrite %',r;END IF;
 r:=platform.basic_staff_attendance(operator_id,'correct',req,'staff-att-no-correction');IF r->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'unauthorized %',r;END IF;
 r:=platform.basic_staff_attendance(low,'correct',req,'staff-att-low-correction');IF r->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'low %',r;END IF;
 r:=platform.basic_staff_attendance(admin,'correct',req,'staff-att-correction');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'correct %',r;END IF;
 r:=platform.basic_staff_attendance(admin,'correct',req,'staff-att-correction');IF r->>'replayed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'correction replay %',r;END IF;
 r:=platform.basic_staff_attendance(admin,'monthly',jsonb_build_object('month',left(d,7)),'');IF r->'rows'->0->>'late'<>'1' OR r->'rows'->0->>'present'<>'0' OR r->'rows'->0->>'recorded'<>'1' OR r->'rows'->0->>'minutes'<>'390' THEN RAISE EXCEPTION 'monthly %',r;END IF;
END $test$;
RESET ROLE;
DO $test$ BEGIN
 IF (SELECT count(*) FROM hr.staff_attendance WHERE tenant_id='99300000-0000-4000-8000-000000000001')<>1 THEN RAISE EXCEPTION 'attendance parity';END IF;
 IF NOT EXISTS(SELECT 1 FROM audit.audit_event WHERE action='hr.basic.attendance.correct' AND metadata->>'previousStatus'='present' AND metadata->>'status'='late') THEN RAISE EXCEPTION 'history';END IF;
 IF has_table_privilege('app_production_runtime','hr.staff_attendance','UPDATE') THEN RAISE EXCEPTION 'direct access';END IF;
END $test$;
ROLLBACK;
SELECT 'Staff manual attendance, missing vs absent, atomic batch, scoped correction, replay and monthly parity PASS' AS result;
