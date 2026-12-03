\set ON_ERROR_STOP on
INSERT INTO iam.role_permission(tenant_id,role_id,permission_key) VALUES ('99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000015','attendance.take') ON CONFLICT DO NOTHING;
SET ROLE app_production_runtime;
DO $test$
DECLARE admin uuid:='99300000-0000-4000-8000-000000000008'; low uuid:='99300000-0000-4000-8000-000000000009'; teacher uuid:='99300000-0000-4000-8000-000000000020'; office uuid:='96000000-0000-4000-8000-000000000001'; r jsonb; sec jsonb; term jsonb; line jsonb; req jsonb; vid text; d date; end_day date;
BEGIN
 r:=platform.basic_timetable(office,'list','{}','');IF r->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'office denial %',r;END IF;
 r:=platform.basic_timetable(admin,'list','{}','');IF r->>'ok' IS DISTINCT FROM 'true' OR r->>'canManage' IS DISTINCT FROM 'true' OR jsonb_array_length(r->'sections')<1 THEN RAISE EXCEPTION 'list %',r;END IF;
 d:=(r->>'date')::date;sec:=r->'sections'->0;term:=r->'terms'->0;end_day:=LEAST(d+6,(term->>'endsOn')::date);
 line:=jsonb_build_object('sectionId',sec->>'id','teacherId',sec->'teachers'->0->>'id','courseId',sec->'courses'->0->>'id','weekday',extract(dow FROM d)::integer,'startsAt','09:00','endsAt','10:00');
 req:=jsonb_build_object('termId',term->>'id','name','QA weekly routine','startsOn',d,'endsOn',end_day,'lines',jsonb_build_array(line,line||'{"startsAt":"10:00","endsAt":"11:00"}'));
 r:=platform.basic_timetable(low,'publish',req,'timetable-low');IF r->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'low %',r;END IF;
 r:=platform.basic_timetable(teacher,'publish',req,'timetable-teacher');IF r->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'teacher %',r;END IF;
 r:=platform.basic_timetable(admin,'publish',req||jsonb_build_object('lines',jsonb_build_array(line,line||'{"startsAt":"09:30","endsAt":"10:30"}')),'timetable-conflict');IF r->>'reason' IS DISTINCT FROM 'schedule-conflict' THEN RAISE EXCEPTION 'conflict %',r;END IF;
 r:=platform.basic_timetable(admin,'publish',req,'timetable-create-001');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'publish %',r;END IF;vid:=r->>'id';
 r:=platform.basic_timetable(admin,'publish',req,'timetable-create-001');IF r->>'replayed' IS DISTINCT FROM 'true' OR r->>'id'<>vid THEN RAISE EXCEPTION 'replay %',r;END IF;
 r:=platform.basic_timetable(admin,'publish',req,'timetable-other-002');IF r->>'reason' IS DISTINCT FROM 'schedule-conflict' THEN RAISE EXCEPTION 'published conflict %',r;END IF;
 r:=platform.basic_timetable(teacher,'list','{}','');IF r->>'canManage' IS DISTINCT FROM 'false' OR jsonb_array_length(r->'versions')<>1 OR jsonb_array_length(r->'sections')<>0 THEN RAISE EXCEPTION 'teacher list %',r;END IF;
 r:=platform.basic_timetable(teacher,'detail',jsonb_build_object('versionId',vid),'');IF jsonb_array_length(r->'rows')<>2 THEN RAISE EXCEPTION 'teacher read %',r;END IF;
 r:=platform.basic_timetable('97000000-0000-4000-8000-000000000099','detail',jsonb_build_object('versionId',vid),'');IF r->>'reason' IS DISTINCT FROM 'scope-not-found' THEN RAISE EXCEPTION 'tenant %',r;END IF;
END $test$;
RESET ROLE;
DO $test$ BEGIN
 IF (SELECT count(*) FROM scheduling.class_meeting_pattern WHERE basic_course_version_id IS NOT NULL)<>2 THEN RAISE EXCEPTION 'pattern parity';END IF;
 IF has_table_privilege('app_production_runtime','scheduling.class_meeting_pattern','SELECT') THEN RAISE EXCEPTION 'direct table permission';END IF;
END $test$;
SELECT 'Canonical timetable, teacher and section conflicts, scoped read, AAL2 publication and idempotency PASS' AS result;
