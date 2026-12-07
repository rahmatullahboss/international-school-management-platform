\set ON_ERROR_STOP on
-- S06-01: isolated PostgreSQL 18 security, published snapshot and replay test.
-- Runs only after the synthetic BASIC-07 fixture and S06-01 migration.
SET ROLE app_production_runtime;
DO $checks$
DECLARE
  admin uuid:='99300000-0000-4000-8000-000000000008';
  low uuid:='99300000-0000-4000-8000-000000000009';
  teacher uuid:='99300000-0000-4000-8000-000000000020';
  multicampus uuid:='97000000-0000-4000-8000-000000000099';
  year_id uuid; start_date date; end_date date; friday date;
  payload jsonb; invalid_payload jsonb; result jsonb; published_id uuid;
BEGIN
  -- A signed runtime role must use the existing scoped school setup reader.
  result:=platform.basic_school_setup(admin,'list','{}','');
  IF result->>'ok'<>'true' OR jsonb_array_length(result->'years')<1
  THEN RAISE EXCEPTION 'fixture academic year missing %',result; END IF;
  year_id:=(result->'years'->0->>'id')::uuid;
  start_date:=(result->'years'->0->>'startsOn')::date;
  end_date:=(result->'years'->0->>'endsOn')::date;
  friday:=start_date+((5-extract(dow from start_date)::int+7)%7);
  payload:=jsonb_build_object(
    'yearId',year_id,'weekends',jsonb_build_array(5,6),'expectedVersion',0,
    'holidays',jsonb_build_array(
      jsonb_build_object('date',friday,'label','Friday event'),
      jsonb_build_object('date',start_date+12,'label','Year-end event')));
  result:=platform.basic_school_instructional_calendar(low,'list','{}','');
  IF result->>'reason'<>'permission-denied' THEN RAISE EXCEPTION 'low assurance allowed %',result; END IF;
  result:=platform.basic_school_instructional_calendar(teacher,'list','{}','');
  IF result->>'reason'<>'permission-denied' THEN RAISE EXCEPTION 'teacher allowed %',result; END IF;
  result:=platform.basic_school_instructional_calendar(multicampus,'list','{}','');
  IF result->>'reason'<>'tenant-admin-required' THEN RAISE EXCEPTION 'multicampus allowed %',result; END IF;
  result:=platform.basic_school_instructional_calendar(admin,'list','{}','');
  IF result->>'ok'<>'true' OR jsonb_array_length(result->'calendars')<>0
  THEN RAISE EXCEPTION 'initial calendar leaked %',result; END IF;
  invalid_payload:=jsonb_set(payload,'{weekends}','[5,5]'::jsonb);
  result:=platform.basic_school_instructional_calendar(admin,'publish',invalid_payload,'s06-invalid-weekend');
  IF result->>'reason'<>'invalid' THEN RAISE EXCEPTION 'duplicate weekend accepted %',result; END IF;
  invalid_payload:=jsonb_set(payload,'{holidays}',
    jsonb_build_array(jsonb_build_object('date',start_date-1,'label','Out of year')));
  result:=platform.basic_school_instructional_calendar(admin,'publish',invalid_payload,'s06-invalid-date');
  IF result->>'reason'<>'invalid' THEN RAISE EXCEPTION 'outside holiday accepted %',result; END IF;
  invalid_payload:=jsonb_set(payload,'{holidays}',jsonb_build_array(
    jsonb_build_object('date',friday,'label','One'),
    jsonb_build_object('date',friday,'label','Two')));
  result:=platform.basic_school_instructional_calendar(admin,'publish',invalid_payload,'s06-invalid-duplicate');
  IF result->>'reason'<>'invalid' THEN RAISE EXCEPTION 'duplicated holiday accepted %',result; END IF;
  result:=platform.basic_school_instructional_calendar(admin,'publish',
    payload||jsonb_build_object('extra',true),'s06-invalid-extra');
  IF result->>'reason'<>'invalid' THEN RAISE EXCEPTION 'extra field accepted %',result; END IF;
  result:=platform.basic_school_instructional_calendar(admin,'publish',
    jsonb_set(payload,'{yearId}',to_jsonb('99000000-0000-4000-8000-000000000001'::text)),
    's06-cross-tenant');
  IF result->>'reason'<>'scope-not-found' THEN RAISE EXCEPTION 'other tenant year allowed %',result; END IF;
  result:=platform.basic_school_instructional_calendar(admin,'publish',payload,'s06-publish-first');
  IF result->>'ok'<>'true' OR result->>'version'<>'1' OR result->>'replayed'<>'false'
    OR (result->>'days')::int<>end_date-start_date+1
  THEN RAISE EXCEPTION 'publish failed %',result; END IF;
  published_id:=(result->>'id')::uuid;
  result:=platform.basic_school_instructional_calendar(admin,'publish',payload,'s06-publish-first');
  IF result->>'replayed'<>'true' OR (result->>'id')::uuid<>published_id
  THEN RAISE EXCEPTION 'replay failed %',result; END IF;
  result:=platform.basic_school_instructional_calendar(admin,'publish',
    jsonb_set(payload,'{weekends}','[5]'::jsonb),'s06-publish-first');
  IF result->>'reason'<>'conflict' THEN RAISE EXCEPTION 'changed idempotency accepted %',result; END IF;
  result:=platform.basic_school_instructional_calendar(admin,'publish',payload,'s06-publish-second');
  IF result->>'reason'<>'revision-conflict' THEN RAISE EXCEPTION 'second publication allowed %',result; END IF;
  result:=platform.basic_school_instructional_calendar(admin,'list','{}','');
  IF result->>'ok'<>'true' OR jsonb_array_length(result->'calendars')<>1
    OR result->'calendars'->0->>'id'<>published_id::text
    OR (result->'calendars'->0->>'closed')::int<1
    OR jsonb_array_length(result->'calendars'->0->'specialHolidays')<>2
  THEN RAISE EXCEPTION 'published readback failed %',result; END IF;
END $checks$;
RESET ROLE;
DO $immutable$
DECLARE
  tenant uuid:='99300000-0000-4000-8000-000000000001';
  published uuid; wrong_state text; year_start date; days_total int;
  reviewed_runtime_count int;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM platform.schema_migration
    WHERE migration_id='202612070002_BASIC-35_component_correction_decision'
  ) OR NOT EXISTS (
    SELECT 1 FROM platform.schema_migration
    WHERE migration_id='202612070001_S06-01_school_instructional_calendar'
  ) THEN RAISE EXCEPTION 'S05 or S06-01 receipt missing'; END IF;
  SELECT count(*) INTO reviewed_runtime_count
  FROM pg_proc callable JOIN pg_namespace ns ON ns.oid=callable.pronamespace
  WHERE callable.prosecdef
    AND ns.nspname NOT IN ('pg_catalog','information_schema','pg_toast','public')
    AND has_function_privilege('app_production_runtime',callable.oid,'EXECUTE');
  IF reviewed_runtime_count<>57 THEN
    RAISE EXCEPTION 'S05 + S06 reviewed signed function count expected 57, got %',reviewed_runtime_count;
  END IF;
  SELECT calendar_id INTO published FROM academics.instructional_calendar
  WHERE tenant_id=tenant AND publication_state='published';
  IF published IS NULL THEN RAISE EXCEPTION 'calendar missing'; END IF;
  SELECT count(*) INTO days_total FROM academics.calendar_day
  WHERE tenant_id=tenant AND calendar_id=published;
  SELECT starts_on INTO year_start FROM academics.academic_year y
    JOIN academics.instructional_calendar c USING (tenant_id,academic_year_id)
    WHERE c.tenant_id=tenant AND c.calendar_id=published;
  IF days_total<350 THEN RAISE EXCEPTION 'not all year dates persisted'; END IF;
  IF EXISTS(SELECT 1 FROM academics.calendar_day WHERE tenant_id=tenant AND calendar_id=published
    GROUP BY calendar_date HAVING count(*)>1) THEN RAISE EXCEPTION 'duplicate day records'; END IF;
  IF (SELECT count(*) FROM academics.calendar_day d
      WHERE tenant_id=tenant AND calendar_id=published AND calendar_date=year_start)<>1
  THEN RAISE EXCEPTION 'start date missing'; END IF;
  BEGIN
    UPDATE academics.calendar_day SET instructional=true
    WHERE tenant_id=tenant AND calendar_id=published;
    RAISE EXCEPTION 'published day update allowed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'published instructional calendar days are immutable' THEN RAISE; END IF;
  END;
  BEGIN
    UPDATE academics.calendar_day SET calendar_id='00000000-0000-4000-8000-000000000099'::uuid
    WHERE tenant_id=tenant AND calendar_id=published;
    RAISE EXCEPTION 'published day reparenting allowed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'published instructional calendar days are immutable' THEN RAISE; END IF;
  END;
  BEGIN
    DELETE FROM academics.calendar_day WHERE tenant_id=tenant AND calendar_id=published;
    RAISE EXCEPTION 'published day delete allowed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'published instructional calendar days are immutable' THEN RAISE; END IF;
  END;
  BEGIN
    INSERT INTO academics.calendar_day(tenant_id,calendar_id,calendar_date)
    VALUES(tenant,published,year_start-1);
    RAISE EXCEPTION 'published day insert allowed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'published instructional calendar days are immutable' THEN RAISE; END IF;
  END;
  BEGIN
    UPDATE academics.instructional_calendar SET weekend_days='{}'
    WHERE tenant_id=tenant AND calendar_id=published;
    RAISE EXCEPTION 'published parent edit allowed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'published academic versions are immutable' THEN RAISE; END IF;
  END;
  IF has_table_privilege('app_production_runtime','academics.calendar_day','SELECT')
    OR has_table_privilege('app_production_runtime','academics.instructional_calendar','INSERT')
  THEN RAISE EXCEPTION 'runtime direct table privilege leaked'; END IF;
  IF NOT has_function_privilege('app_production_runtime',
    'platform.basic_school_instructional_calendar(uuid,text,jsonb,text)','EXECUTE')
  THEN RAISE EXCEPTION 'signed entrypoint unavailable'; END IF;
  IF (SELECT count(*) FROM platform.operator_domain_command_receipt
    WHERE tenant_id=tenant AND command_type='academics.calendar.publish')<>1
  THEN RAISE EXCEPTION 'immutable receipt count changed'; END IF;
  IF (SELECT count(*) FROM audit.audit_event
    WHERE tenant_id=tenant AND action='academics.calendar.publish')<>1
  THEN RAISE EXCEPTION 'audit event count changed'; END IF;
END $immutable$;
SELECT 'S06-01 isolated: permissions, tenant, strict inputs, durable days, replay, published immutability and audit PASS' AS result;
