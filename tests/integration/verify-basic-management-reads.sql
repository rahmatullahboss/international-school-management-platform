\set ON_ERROR_STOP on
BEGIN;
-- Use fresh isolated read sessions; don't extend production grants.
INSERT INTO iam.role_permission(tenant_id,role_id,permission_key)
SELECT '99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000005',p
FROM unnest(ARRAY['sis.office.register','billing.payment.verify','attendance.daily.approve','academics.marks.approve','billing.refund.approve']) AS p
ON CONFLICT DO NOTHING;
DO $test$ BEGIN
 IF NOT iam.register_browser_session('99300000-0000-4000-8000-000000000098','99300000-0000-4000-8000-000000000004','99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000006','99300000-0000-4000-8000-000000000003','management-read-admin',ARRAY['99300000-0000-4000-8000-000000000005'::uuid],'aal2',clock_timestamp(),clock_timestamp()+interval '10 minutes') THEN RAISE EXCEPTION 'admin session'; END IF;
END $test$;
SET ROLE app_production_runtime;
DO $test$
DECLARE r jsonb; student uuid; admin uuid:='99300000-0000-4000-8000-000000000098'; office uuid:='96000000-0000-4000-8000-000000000001';
BEGIN
 r:=platform.basic_management_read('ffffffff-ffff-ffff-ffff-ffffffffffff',NULL);
 IF r->>'reason' IS DISTINCT FROM 'session-inactive' THEN RAISE EXCEPTION 'invalid session %',r; END IF;
 r:=platform.basic_management_read('99300000-0000-4000-8000-000000000020',NULL);
 IF r->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'teacher campus aggregate leaked %',r; END IF;
 r:=platform.basic_management_read(admin,NULL);
 IF r->>'ok' IS DISTINCT FROM 'true' OR NOT(r ?& ARRAY['activeStudents','dueMinor','attendance','attendanceReview','marksReview','refundReview']) THEN RAISE EXCEPTION 'admin dashboard %',r; END IF;
 r:=platform.basic_management_read(admin,'96000000-0000-4000-8000-000000000021');
 IF r->>'reason' IS DISTINCT FROM 'scope-not-found' THEN RAISE EXCEPTION 'cross tenant profile %',r; END IF;
 r:=platform.basic_management_read(office,'96000000-0000-4000-8000-000000000021');
 IF r->>'ok' IS DISTINCT FROM 'true' OR r->>'studentId' IS DISTINCT FROM '96000000-0000-4000-8000-000000000021' OR r ?| ARRAY['attendanceHistory','results','history'] THEN RAISE EXCEPTION 'office profile scope %',r; END IF;
 r:=platform.basic_management_read(office,NULL);
 IF r->>'ok' IS DISTINCT FROM 'true' OR (r->>'activeStudents')::int<1 OR r ?| ARRAY['attendance','attendanceReview','marksReview','refundReview'] THEN RAISE EXCEPTION 'office dashboard scope %',r; END IF;
 SELECT (value->>'id')::uuid INTO student FROM jsonb_array_elements(platform.basic_office_students(admin,'list','{}','')->'students') LIMIT 1;
 IF student IS NOT NULL THEN
   r:=platform.basic_management_read(admin,student);
   IF r->>'ok' IS DISTINCT FROM 'true' OR NOT(r ?& ARRAY['fees','attendanceHistory','results','history']) THEN RAISE EXCEPTION 'admin profile %',r; END IF;
 END IF;
END $test$;
RESET ROLE;
ROLLBACK;
SELECT 'Management read permission, tenant isolation, current campus projection PASS' AS result;
