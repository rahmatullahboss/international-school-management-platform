\set ON_ERROR_STOP on
BEGIN;
SET ROLE app_production_runtime;
DO $test$
DECLARE admin uuid:='99300000-0000-4000-8000-000000000008'; teacher uuid:='99300000-0000-4000-8000-000000000020'; r jsonb; old_value jsonb; v text; replacement text; d date; line jsonb; req jsonb;
BEGIN
 r:=platform.basic_timetable(admin,'list','{}','');d:=(r->>'date')::date;old_value:=r->'versions'->0;v:=old_value->>'id';
 r:=platform.basic_timetable(admin,'detail',jsonb_build_object('versionId',v),'');line:=r->'rows'->0;
 req:=jsonb_build_object('termId',old_value->>'termId','name','Future routine QA','startsOn',d+1,'endsOn',old_value->>'endsOn','replaceId',v,'version',(old_value->>'version')::bigint,'reason','Verified future timetable','lines',jsonb_build_array(jsonb_build_object('sectionId',line->>'sectionId','courseId',line->>'courseId','teacherId',line->>'teacherId','weekday',extract(dow FROM d+1)::integer,'startsAt','11:00','endsAt','12:00')));
 r:=platform.basic_timetable(teacher,'replace',req,'routine-replace-teacher');IF r->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'teacher %',r;END IF;
 r:=platform.basic_timetable(admin,'replace',req||jsonb_build_object('startsOn',d),'routine-replace-today');IF r->>'reason' IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'today %',r;END IF;
 r:=platform.basic_timetable(admin,'replace',req||'{"version":999}','routine-replace-stale');IF r->>'reason' IS DISTINCT FROM 'revision-conflict' THEN RAISE EXCEPTION 'stale %',r;END IF;
 r:=platform.basic_timetable(admin,'replace',req,'routine-replace-001');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'replace %',r;END IF;replacement:=r->>'id';
 r:=platform.basic_timetable(admin,'replace',req,'routine-replace-001');IF r->>'replayed' IS DISTINCT FROM 'true' OR r->>'id'<>replacement THEN RAISE EXCEPTION 'replay %',r;END IF;
 r:=platform.basic_timetable(teacher,'list','{}','');IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r->'versions') x WHERE x->>'id'=v AND x->>'endsOn'=d::text) OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r->'versions') x WHERE x->>'id'=replacement AND x->>'startsOn'=(d+1)::text) THEN RAISE EXCEPTION 'date parity %',r;END IF;
 r:=platform.basic_timetable(teacher,'detail',jsonb_build_object('versionId',v),'');IF jsonb_array_length(r->'rows')<>2 THEN RAISE EXCEPTION 'historical rows lost %',r;END IF;
END $test$;
RESET ROLE;
DO $test$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM scheduling.timetable_version v JOIN scheduling.timetable_version o ON o.tenant_id=v.tenant_id AND o.timetable_version_id=v.basic_supersedes_version_id WHERE o.effective_to=v.effective_from-1 AND NOT EXISTS(SELECT 1 FROM scheduling.class_meeting_pattern m WHERE m.tenant_id=o.tenant_id AND m.timetable_version_id=o.timetable_version_id AND m.valid_to<>o.effective_to)) THEN RAISE EXCEPTION 'effective period mismatch';END IF;
 BEGIN
 UPDATE scheduling.timetable_version SET timetable_name='Unsafe edit' WHERE tenant_id='99300000-0000-4000-8000-000000000001' AND publication_state='published';
 RAISE EXCEPTION 'published mutation was allowed';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'published timetable versions are immutable' THEN RAISE;END IF;END;
END $test$;
ROLLBACK;
SELECT 'Future timetable replacement, old pattern retention, permission and stale/replay protection PASS' AS result;
