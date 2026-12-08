-- S06-01 / S06: publish-once, tenant/campus/year scoped instructional calendar.
-- No migration is authorized for Production by the presence of this source file.
-- Reuse academics.academic_year, instructional_calendar, calendar_day and the existing
-- setup permission. Published calendars/day rows cannot be mutated in place.
-- This candidate must follow S05 BASIC-29..35. S05 BASIC-31 adds the 56th
-- reviewed SECURITY DEFINER entrypoint; S06 adds precisely one more.
DO $s06_admission$
DECLARE current_count bigint;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM platform.schema_migration
    WHERE migration_id = '202612070002_BASIC-35_component_correction_decision'
  ) THEN
    RAISE EXCEPTION 'S06-01 blocked: complete S05 BASIC-29 through BASIC-35 first';
  END IF;
  IF to_regprocedure('platform.basic_school_instructional_calendar(uuid,text,jsonb,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'S06-01 blocked: signed calendar function already exists';
  END IF;
  SELECT count(*) INTO current_count
  FROM pg_proc callable JOIN pg_namespace ns ON ns.oid=callable.pronamespace
  WHERE callable.prosecdef
    AND ns.nspname NOT IN ('pg_catalog','information_schema','pg_toast','public')
    AND has_function_privilege('app_production_runtime',callable.oid,'EXECUTE');
  IF current_count <> 56 THEN
    RAISE EXCEPTION 'S06-01 blocked: expected 56 reviewed S05 runtime functions before admission, got %', current_count;
  END IF;
END $s06_admission$;

ALTER TABLE academics.instructional_calendar
  ADD COLUMN weekend_days smallint[] NOT NULL DEFAULT ARRAY[]::smallint[];

CREATE FUNCTION academics.reject_published_calendar_day_mutation()
RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog,academics,pg_temp AS $block$
BEGIN
  -- Check both sides on UPDATE: reparenting an old published child into a
  -- draft calendar must never evade the immutable original snapshot.
  IF TG_OP <> 'INSERT' AND EXISTS (
    SELECT 1 FROM academics.instructional_calendar c
    WHERE c.tenant_id=OLD.tenant_id AND c.calendar_id=OLD.calendar_id
      AND c.publication_state='published'
  ) THEN
    RAISE EXCEPTION 'published instructional calendar days are immutable';
  END IF;
  IF TG_OP <> 'DELETE' AND EXISTS (
    SELECT 1 FROM academics.instructional_calendar c
    WHERE c.tenant_id=NEW.tenant_id AND c.calendar_id=NEW.calendar_id
      AND c.publication_state='published'
  ) THEN
    RAISE EXCEPTION 'published instructional calendar days are immutable';
  END IF;
  RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END
$block$;
REVOKE ALL ON FUNCTION academics.reject_published_calendar_day_mutation()
  FROM PUBLIC,app_runtime,app_production_runtime;
CREATE TRIGGER published_calendar_days_immutable
BEFORE INSERT OR UPDATE OR DELETE ON academics.calendar_day
FOR EACH ROW EXECUTE FUNCTION academics.reject_published_calendar_day_mutation();

-- Admit one new signed command in the existing immutable receipt allowlist.
DO $receipt$ DECLARE check_def text; expr text; BEGIN
  SELECT pg_get_constraintdef(oid) INTO check_def FROM pg_constraint
  WHERE conrelid='platform.operator_domain_command_receipt'::regclass
    AND conname='operator_domain_command_receipt_command_type_check' AND contype='c';
  IF check_def IS NULL OR check_def NOT LIKE 'CHECK (%' THEN
    RAISE EXCEPTION 'operator command constraint missing'; END IF;
  IF check_def LIKE '%academics.calendar.publish%' THEN RETURN; END IF;
  expr:=substring(check_def FROM 8 FOR length(check_def)-8);
  EXECUTE 'ALTER TABLE platform.operator_domain_command_receipt DROP CONSTRAINT operator_domain_command_receipt_command_type_check';
  EXECUTE format(
    'ALTER TABLE platform.operator_domain_command_receipt ADD CONSTRAINT operator_domain_command_receipt_command_type_check CHECK ((%s) OR command_type=%L)',
    expr,'academics.calendar.publish'
  );
END $receipt$;

CREATE FUNCTION platform.basic_school_instructional_calendar(
  p_session uuid, p_action text, p_payload jsonb, p_key text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,platform,iam,tenancy,academics,audit,pg_temp AS $fn$
DECLARE
  ctx record; zone text; campus_count int; year_row academics.academic_year%ROWTYPE;
  published_calendar_id uuid; previous platform.operator_domain_command_receipt%ROWTYPE;
  weekend_days smallint[]:=ARRAY[]::smallint[]; holidays jsonb; wd jsonb; h jsonb;
  date_value date; label_value text; holiday_count int; day_count int;
  digest_value text; corr uuid:=gen_random_uuid(); result jsonb; rows_json jsonb;
BEGIN
  SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
  -- The central permission evaluator already permits the original verified
  -- native School Owner to use school.basic.setup with optional MFA (AAL1).
  -- All other AAL1 sessions still fail its AAL2 requirement; never grant
  -- authority based solely on the caller-supplied role or assurance claim.
  IF NOT COALESCE((iam.evaluate_browser_permission(p_session,'school.basic.setup')->>'allowed')::boolean,false)
  THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
  PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
  SELECT c.time_zone INTO zone FROM tenancy.campus c
  WHERE c.tenant_id=ctx.tenant_id AND c.campus_id=ctx.campus_id;
  IF zone IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
  SELECT count(*) INTO campus_count FROM tenancy.campus WHERE tenant_id=ctx.tenant_id;
  IF campus_count<>1 THEN RETURN jsonb_build_object('ok',false,'reason','tenant-admin-required'); END IF;

  IF p_action='list' THEN
    IF p_payload IS DISTINCT FROM '{}'::jsonb THEN
      RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id',q.calendar_id,'yearId',q.academic_year_id,'state',q.publication_state,
      'version',q.version,'weekends',q.weekend_days,'timezone',q.timezone,
      'days',q.total_days,'closed',q.closed_days,'specialHolidays',q.special_holidays
    ) ORDER BY q.created_at DESC),'[]'::jsonb) INTO rows_json FROM (
      SELECT c.*, (SELECT count(*) FROM academics.calendar_day d
         WHERE d.tenant_id=c.tenant_id AND d.calendar_id=c.calendar_id) AS total_days,
        (SELECT count(*) FROM academics.calendar_day d
         WHERE d.tenant_id=c.tenant_id AND d.calendar_id=c.calendar_id AND NOT d.instructional) AS closed_days,
        (SELECT COALESCE(jsonb_agg(jsonb_build_object('date',d.calendar_date,'label',d.day_label)
          ORDER BY d.calendar_date),'[]'::jsonb) FROM academics.calendar_day d
         WHERE d.tenant_id=c.tenant_id AND d.calendar_id=c.calendar_id AND d.day_label IS NOT NULL) AS special_holidays
      FROM academics.instructional_calendar c
      WHERE c.tenant_id=ctx.tenant_id AND c.campus_id=ctx.campus_id
        AND c.publication_state='published'
      ORDER BY c.created_at DESC LIMIT 30
    ) q;
    RETURN jsonb_build_object('ok',true,'calendars',rows_json);
  END IF;

  IF p_action<>'publish' OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR (SELECT count(*) FROM jsonb_object_keys(p_payload))<>4
    OR NOT (p_payload ?& ARRAY['yearId','weekends','holidays','expectedVersion'])
    OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$'
    OR COALESCE(p_payload->>'yearId','') !~ '^[0-9a-fA-F-]{36}$'
    OR p_payload->>'expectedVersion'<>'0'
    OR jsonb_typeof(p_payload->'yearId')<>'string'
    OR jsonb_typeof(p_payload->'expectedVersion')<>'number'
    OR jsonb_typeof(p_payload->'weekends')<>'array'
    OR jsonb_typeof(p_payload->'holidays')<>'array'
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;

  holidays:=p_payload->'holidays';
  IF jsonb_array_length(p_payload->'weekends')>7 OR jsonb_array_length(holidays)>100
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;

  FOR wd IN SELECT value FROM jsonb_array_elements(p_payload->'weekends') LOOP
    IF jsonb_typeof(wd)<>'number' OR wd::text !~ '^[0-6]$'
       OR (wd::text)::smallint=ANY(weekend_days)
    THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
    weekend_days:=array_append(weekend_days,(wd::text)::smallint);
  END LOOP;
  SELECT COALESCE(array_agg(w ORDER BY w),ARRAY[]::smallint[])
   INTO weekend_days FROM unnest(weekend_days) w;

  SELECT * INTO year_row FROM academics.academic_year y
  WHERE y.tenant_id=ctx.tenant_id AND y.academic_year_id=(p_payload->>'yearId')::uuid
    AND y.publication_state='published';
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
  day_count:=year_row.ends_on-year_row.starts_on+1;
  IF day_count NOT BETWEEN 1 AND 731 THEN
    RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;

  FOR h IN SELECT value FROM jsonb_array_elements(holidays) LOOP
    IF jsonb_typeof(h)<>'object'
      OR (SELECT count(*) FROM jsonb_object_keys(h))<>2
      OR NOT (h ?& ARRAY['date','label'])
      OR jsonb_typeof(h->'date')<>'string'
      OR jsonb_typeof(h->'label')<>'string'
      OR COALESCE(h->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      OR length(h->>'label') NOT BETWEEN 1 AND 120
      OR btrim(h->>'label')<>(h->>'label')
      OR (h->>'label') ~ '[[:cntrl:]]'
    THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
    BEGIN
      date_value:=(h->>'date')::date;
    EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
      RETURN jsonb_build_object('ok',false,'reason','invalid');
    END;
    IF date_value::text<>h->>'date'
      OR date_value NOT BETWEEN year_row.starts_on AND year_row.ends_on
    THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
  END LOOP;
  SELECT count(DISTINCT item->>'date') INTO holiday_count
    FROM jsonb_array_elements(holidays) item;
  IF holiday_count<>jsonb_array_length(holidays)
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(
    ctx.tenant_id::text||'|school-calendar|'||ctx.campus_id::text||'|'||year_row.academic_year_id::text,0));
  digest_value:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
  SELECT * INTO previous FROM platform.operator_domain_command_receipt r
  WHERE r.tenant_id=ctx.tenant_id AND r.membership_id=ctx.membership_id
    AND r.campus_id=ctx.campus_id AND r.command_type='academics.calendar.publish'
    AND r.idempotency_key=p_key;
  IF FOUND THEN
    IF previous.request_hash<>digest_value
    THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
    RETURN previous.response_body||jsonb_build_object('replayed',true);
  END IF;
  IF EXISTS(SELECT 1 FROM academics.instructional_calendar c
    WHERE c.tenant_id=ctx.tenant_id AND c.academic_year_id=year_row.academic_year_id
      AND c.campus_id=ctx.campus_id)
  THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;

  INSERT INTO academics.instructional_calendar(
    tenant_id,academic_year_id,campus_id,timezone,weekend_days,publication_state)
  VALUES(ctx.tenant_id,year_row.academic_year_id,ctx.campus_id,zone,weekend_days,'draft')
  RETURNING calendar_id INTO published_calendar_id;

  INSERT INTO academics.calendar_day(tenant_id,calendar_id,calendar_date,instructional,day_label)
  SELECT ctx.tenant_id,published_calendar_id,dt.d,
    NOT ((extract(dow from dt.d))::smallint=ANY(weekend_days)
      OR h.holiday_date IS NOT NULL),
    h.label
  FROM (SELECT (year_row.starts_on+offset_day)::date AS d
        FROM generate_series(0,day_count-1) AS offset_day) dt
  LEFT JOIN LATERAL (
    SELECT (e->>'date')::date AS holiday_date,e->>'label' AS label
    FROM jsonb_array_elements(holidays) e
    WHERE e->>'date'=dt.d::date::text
  ) h ON true;
  UPDATE academics.instructional_calendar SET publication_state='published',
    updated_at=clock_timestamp() WHERE tenant_id=ctx.tenant_id AND calendar_id=published_calendar_id;

  result:=jsonb_build_object('ok',true,'id',published_calendar_id,'yearId',year_row.academic_year_id,
    'days',day_count,'weekends',weekend_days,'specialHolidays',holiday_count,
    'version',1,'replayed',false);
  INSERT INTO platform.operator_domain_command_receipt(
    tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,
    idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id
  ) VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,
    'academics.calendar.publish',p_key,digest_value,published_calendar_id,result,corr);
  INSERT INTO audit.audit_event(
    tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata
  ) VALUES(ctx.tenant_id,ctx.account_id,'academics.calendar.publish',
    'instructional_calendar',published_calendar_id::text,corr::text,
    jsonb_build_object('yearId',year_row.academic_year_id,'campusId',ctx.campus_id,
      'days',day_count,'weekends',weekend_days,'holidays',holiday_count));
  RETURN result;
EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR
  datetime_field_overflow OR numeric_value_out_of_range
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid');
WHEN unique_violation THEN
  RETURN jsonb_build_object('ok',false,'reason','conflict');
END $fn$;

REVOKE ALL ON FUNCTION platform.basic_school_instructional_calendar(uuid,text,jsonb,text)
  FROM PUBLIC,app_runtime;
GRANT EXECUTE ON FUNCTION platform.basic_school_instructional_calendar(uuid,text,jsonb,text)
  TO app_production_runtime;

-- Add exactly one reviewed signed runtime entrypoint after S05 (56 -> 57); no direct table grants.
CREATE OR REPLACE FUNCTION platform.production_runtime_credential_ready()
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,platform AS $function$
DECLARE login_role_name text:=session_user; login_role pg_roles%ROWTYPE; num bigint;
BEGIN
  SELECT * INTO login_role FROM pg_roles WHERE rolname=login_role_name;
  IF NOT FOUND OR NOT login_role.rolcanlogin OR login_role.rolsuper
     OR login_role.rolcreatedb OR login_role.rolcreaterole
     OR login_role.rolreplication OR login_role.rolbypassrls THEN RETURN false; END IF;
  IF NOT pg_has_role(login_role_name,'app_production_runtime','MEMBER')
     OR pg_has_role(login_role_name,'app_runtime','MEMBER') THEN RETURN false; END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='neon_superuser')
     AND pg_has_role(login_role_name,'neon_superuser','MEMBER') THEN RETURN false; END IF;
  IF EXISTS(SELECT 1 FROM pg_class r JOIN pg_namespace n ON n.oid=r.relnamespace
    WHERE n.nspname NOT IN('pg_catalog','information_schema','pg_toast')
      AND n.nspname NOT LIKE 'pg_temp_%' AND n.nspname NOT LIKE 'pg_toast_temp_%'
      AND r.relkind IN('r','p','v','m','f')
      AND (has_table_privilege(login_role_name,r.oid,'SELECT')
        OR has_table_privilege(login_role_name,r.oid,'INSERT')
        OR has_table_privilege(login_role_name,r.oid,'UPDATE')
        OR has_table_privilege(login_role_name,r.oid,'DELETE'))
  ) THEN RETURN false; END IF;
  IF EXISTS(SELECT 1 FROM pg_class r JOIN pg_namespace n ON n.oid=r.relnamespace
    WHERE n.nspname NOT IN('pg_catalog','information_schema','pg_toast')
      AND n.nspname NOT LIKE 'pg_temp_%' AND n.nspname NOT LIKE 'pg_toast_temp_%'
      AND r.relkind='S'
      AND (has_sequence_privilege(login_role_name,r.oid,'USAGE')
        OR has_sequence_privilege(login_role_name,r.oid,'SELECT')
        OR has_sequence_privilege(login_role_name,r.oid,'UPDATE'))
  ) THEN RETURN false; END IF;
  SELECT count(*) INTO num FROM pg_proc fn
    JOIN pg_namespace ns ON ns.oid=fn.pronamespace
    WHERE fn.prosecdef
      AND ns.nspname NOT IN('pg_catalog','information_schema','pg_toast','public')
      AND has_function_privilege(login_role_name,fn.oid,'EXECUTE');
  IF num<>57 THEN RETURN false; END IF;
  IF has_function_privilege(login_role_name,'billing.allocate_document_number(uuid,text,text)','EXECUTE')
     OR has_function_privilege(login_role_name,'ledger.close_period(uuid,text)','EXECUTE')
     OR has_function_privilege(login_role_name,'ledger.post_journal_entry(uuid,text)','EXECUTE')
     OR has_function_privilege(login_role_name,'ledger.reopen_period(uuid,text,text)','EXECUTE')
  THEN RETURN false; END IF;
  RETURN true;
END $function$;
REVOKE ALL ON FUNCTION platform.production_runtime_credential_ready() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.production_runtime_credential_ready() TO app_production_runtime;

INSERT INTO platform.schema_migration(migration_id,stream_id,description)
VALUES('202612070001_S06-01_school_instructional_calendar','S06-01',
  'One-time signed school instructional calendar publication with immutable day snapshot')
ON CONFLICT(migration_id) DO NOTHING;
