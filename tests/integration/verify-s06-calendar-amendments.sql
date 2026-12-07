\set ON_ERROR_STOP on
-- S06-02: synthetic published S06-01 fixture, isolated PostgreSQL 18 ONLY.
SET ROLE app_production_runtime;
DO $test$
DECLARE
 admin uuid:='99300000-0000-4000-8000-000000000008';
 low uuid:='99300000-0000-4000-8000-000000000009';
 teacher uuid:='99300000-0000-4000-8000-000000000020';
 multicampus uuid:='97000000-0000-4000-8000-000000000099';
 year_id uuid; first_date date; request jsonb; answer jsonb; published_id uuid;
BEGIN
 answer:=platform.basic_school_setup(admin,'list','{}','');
 year_id:=(answer->'years'->0->>'id')::uuid;
 first_date:=(answer->'years'->0->>'startsOn')::date;
 IF year_id IS NULL THEN RAISE EXCEPTION 'S06-02 year fixture missing'; END IF;
 answer:=platform.basic_school_instructional_calendar(admin,'list','{}','');
 IF jsonb_array_length(answer->'calendars')<>1 OR answer->'calendars'->0->>'version'<>'1'
 THEN RAISE EXCEPTION 'S06-01 published source missing %',answer; END IF;
 published_id:=(answer->'calendars'->0->>'id')::uuid;
 answer:=platform.basic_school_calendar_amendment(low,'history',jsonb_build_object('yearId',year_id),'');
 IF answer->>'reason'<>'permission-denied' THEN RAISE EXCEPTION 'AAL1 history denied %',answer; END IF;
 answer:=platform.basic_school_calendar_amendment(teacher,'history',jsonb_build_object('yearId',year_id),'');
 IF answer->>'reason'<>'permission-denied' THEN RAISE EXCEPTION 'Teacher history denied %',answer; END IF;
 answer:=platform.basic_school_calendar_amendment(multicampus,'history',jsonb_build_object('yearId',year_id),'');
 IF answer->>'reason'<>'tenant-admin-required' THEN RAISE EXCEPTION 'Multi-campus denial %',answer; END IF;
 answer:=platform.basic_school_calendar_amendment(admin,'history',jsonb_build_object('yearId',year_id),'');
 IF answer->>'version'<>'1' OR jsonb_array_length(answer->'revisions')<>0
 THEN RAISE EXCEPTION 'Initial revision history %',answer; END IF;
 request:=jsonb_build_object('yearId',year_id,'weekends',jsonb_build_array(0,6),
  'holidays',jsonb_build_array(jsonb_build_object('date',first_date+8,'label','Annual meeting')),
  'expectedVersion',1,'reason','Rescheduled yearly campus closure for QA');
 answer:=platform.basic_school_calendar_amendment(admin,'amend',request||'{"campusId":"99300000-0000-4000-8000-000000000003"}','s06-extra-camp');
 IF answer->>'reason'<>'invalid' THEN RAISE EXCEPTION 'forged campus accepted %',answer; END IF;
 answer:=platform.basic_school_calendar_amendment(admin,'amend',
  jsonb_set(request,'{yearId}','"99000000-0000-4000-8000-000000000001"'::jsonb),'s06-cross-tenant');
 IF answer->>'reason'<>'scope-not-found' THEN RAISE EXCEPTION 'other tenant year %',answer; END IF;
 answer:=platform.basic_school_calendar_amendment(admin,'amend',
  jsonb_set(request,'{weekends}','[5,5]'::jsonb),'s06-duplicate');
 IF answer->>'reason'<>'invalid' THEN RAISE EXCEPTION 'duplicate weekdays %',answer; END IF;
 answer:=platform.basic_school_calendar_amendment(admin,'amend',
  jsonb_set(request,'{holidays}','[{"date":"2027-02-30","label":"Bad day"}]'::jsonb),'s06-bad-date');
 IF answer->>'reason'<>'invalid' THEN RAISE EXCEPTION 'impossible holiday %',answer; END IF;
 answer:=platform.basic_school_calendar_amendment(admin,'amend',
  jsonb_set(request,'{reason}','"short"'::jsonb),'s06-short-reason');
 IF answer->>'reason'<>'invalid' THEN RAISE EXCEPTION 'reason rule %',answer; END IF;
 answer:=platform.basic_school_calendar_amendment(teacher,'amend',request,'s06-teacher-deny');
 IF answer->>'reason'<>'permission-denied' THEN RAISE EXCEPTION 'teacher mutation %',answer; END IF;
 answer:=platform.basic_school_calendar_amendment(admin,'amend',request,'s06-amend-first-001');
 IF answer->>'ok'<>'true' OR answer->>'version'<>'2' OR answer->>'replayed'<>'false'
 THEN RAISE EXCEPTION 'first amendment %',answer; END IF;
 answer:=platform.basic_school_calendar_amendment(admin,'amend',request,'s06-amend-first-001');
 IF answer->>'replayed'<>'true' OR answer->>'version'<>'2'
 THEN RAISE EXCEPTION 'same-key replay %',answer; END IF;
 answer:=platform.basic_school_calendar_amendment(admin,'amend',
  jsonb_set(request,'{weekends}','[5]'::jsonb),'s06-amend-first-001');
 IF answer->>'reason'<>'conflict' THEN RAISE EXCEPTION 'mutated replay %',answer; END IF;
 answer:=platform.basic_school_calendar_amendment(admin,'amend',request,'s06-stale-001');
 IF answer->>'reason'<>'revision-conflict' THEN RAISE EXCEPTION 'CAS stale mutation %',answer; END IF;
 answer:=platform.basic_school_calendar_amendment(admin,'amend',
  jsonb_set(request,'{expectedVersion}','2'::jsonb),'s06-no-change-001');
 IF answer->>'reason'<>'no-change' THEN RAISE EXCEPTION 'identical revision was accepted %',answer; END IF;
 answer:=platform.basic_school_calendar_amendment(admin,'history',jsonb_build_object('yearId',year_id),'');
 IF answer->>'version'<>'2' OR jsonb_array_length(answer->'revisions')<>1
 THEN RAISE EXCEPTION 'history after v2 %',answer; END IF;
 answer:=platform.basic_school_instructional_calendar(admin,'list','{}','');
 IF answer->'calendars'->0->>'version'<>'2'
  OR answer->'calendars'->0->'weekends'<>'[0,6]'::jsonb
  OR jsonb_array_length(answer->'calendars'->0->'specialHolidays')<>1
 THEN RAISE EXCEPTION 'effective v2 signed readback %',answer; END IF;
 answer:=platform.basic_school_calendar_amendment(admin,'amend',
  jsonb_build_object('yearId',year_id,'weekends',jsonb_build_array(0,5,6),
   'holidays',jsonb_build_array(),'expectedVersion',2,
   'reason','Second controlled correction preserving previous school calendar'),
  's06-amend-next-001');
 IF answer->>'ok'<>'true' OR answer->>'version'<>'3'
 THEN RAISE EXCEPTION 'second version amendment %',answer; END IF;
 answer:=platform.basic_school_instructional_calendar(admin,'list','{}','');
 IF answer->'calendars'->0->>'version'<>'3'
  OR answer->'calendars'->0->'weekends'<>'[0,5,6]'::jsonb
  OR jsonb_array_length(answer->'calendars'->0->'specialHolidays')<>0
 THEN RAISE EXCEPTION 'effective v3 readback %',answer; END IF;
 answer:=platform.basic_school_calendar_amendment(admin,'history',jsonb_build_object('yearId',year_id),'');
 IF answer->>'version'<>'3' OR jsonb_array_length(answer->'revisions')<>2
 THEN RAISE EXCEPTION 'history after v3 %',answer; END IF;
END $test$;
RESET ROLE;
DO $check$
DECLARE
 tenant uuid:='99300000-0000-4000-8000-000000000001';
 cal uuid; days_before integer; days_v2 integer; days_v3 integer;
BEGIN
 SELECT calendar_id INTO cal FROM academics.instructional_calendar
 WHERE tenant_id=tenant AND publication_state='published';
 IF cal IS NULL THEN RAISE EXCEPTION 'original calendar missing'; END IF;
 SELECT count(*) INTO days_before FROM academics.calendar_day
 WHERE tenant_id=tenant AND calendar_id=cal;
 SELECT count(*) INTO days_v2 FROM academics.instructional_calendar_revision_day
 WHERE tenant_id=tenant AND calendar_id=cal AND revision=2;
 SELECT count(*) INTO days_v3 FROM academics.instructional_calendar_revision_day
 WHERE tenant_id=tenant AND calendar_id=cal AND revision=3;
 IF days_before<350 OR days_v2<>days_before OR days_v3<>days_before
 THEN RAISE EXCEPTION 'per-day immutable snapshot parity %, %, %',days_before,days_v2,days_v3; END IF;
 IF (SELECT version FROM academics.instructional_calendar
  WHERE tenant_id=tenant AND calendar_id=cal)<>1
 THEN RAISE EXCEPTION 'original calendar parent rewritten'; END IF;
 IF (SELECT count(*) FROM academics.calendar_day
  WHERE tenant_id=tenant AND calendar_id=cal AND day_label IS NOT NULL)<>2
 THEN RAISE EXCEPTION 'original published holidays rewritten'; END IF;
 IF (SELECT count(*) FROM academics.instructional_calendar_revision
  WHERE tenant_id=tenant AND calendar_id=cal)<>2
 THEN RAISE EXCEPTION 'append-only revisions missing'; END IF;
 BEGIN
  UPDATE academics.instructional_calendar_revision SET reason='rewritten'
  WHERE tenant_id=tenant AND calendar_id=cal AND revision=2;
  RAISE EXCEPTION 'revision update allowed';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'published calendar revision snapshots immutable' THEN RAISE; END IF;
 END;
 BEGIN
  DELETE FROM academics.instructional_calendar_revision_day
  WHERE tenant_id=tenant AND calendar_id=cal AND revision=2;
  RAISE EXCEPTION 'revision day delete allowed';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'published calendar revision snapshots immutable' THEN RAISE; END IF;
 END;
 IF has_table_privilege('app_production_runtime','academics.instructional_calendar_revision','SELECT')
  OR has_table_privilege('app_production_runtime','academics.instructional_calendar_revision_day','SELECT')
 THEN RAISE EXCEPTION 'runtime direct revision table access leaked'; END IF;
 IF (SELECT count(*) FROM platform.operator_domain_command_receipt
   WHERE tenant_id=tenant AND command_type='academics.calendar.amend')<>2
 THEN RAISE EXCEPTION 'immutable amendment receipts missing'; END IF;
 IF (SELECT count(*) FROM audit.audit_event
   WHERE tenant_id=tenant AND action='academics.calendar.amend')<>2
 THEN RAISE EXCEPTION 'amendment audit missing'; END IF;
END $check$;
SELECT 'S06-02: scoped signed amendments, v2-v3 readback, immutable original/day snapshots, CAS, replay, tenant, AAL2, revision audit PASS' AS result;
