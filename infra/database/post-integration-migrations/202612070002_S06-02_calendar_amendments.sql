-- S06-02 candidate: append-only, versioned amendments to already published calendars.
-- NEVER overwrite the original published calendar or academics.calendar_day.
-- Publication of an amendment is an explicit audited operation; existing attendance,
-- timetable, examination, gradebook and prior calendar snapshots remain unchanged.
DO $admission$ DECLARE n bigint; BEGIN
 IF NOT EXISTS (SELECT 1 FROM platform.schema_migration
  WHERE migration_id='202612070001_S06-01_school_instructional_calendar')
 THEN RAISE EXCEPTION 'S06-02 requires signed S06-01 publication source'; END IF;
 SELECT count(*) INTO n FROM pg_proc f JOIN pg_namespace ns ON ns.oid=f.pronamespace
 WHERE f.prosecdef AND ns.nspname NOT IN ('pg_catalog','information_schema','pg_toast','public')
   AND has_function_privilege('app_production_runtime',f.oid,'EXECUTE');
 IF n<>57 THEN RAISE EXCEPTION 'S06-02 requires exact signed function baseline 57, got %',n; END IF;
END $admission$;

CREATE TABLE academics.instructional_calendar_revision (
 tenant_id uuid NOT NULL,
 calendar_id uuid NOT NULL,
 revision bigint NOT NULL CHECK(revision>=2),
 weekend_days smallint[] NOT NULL,
 holidays jsonb NOT NULL CHECK(jsonb_typeof(holidays)='array'),
 reason text NOT NULL CHECK(length(reason) BETWEEN 10 AND 500),
 actor_account_id uuid NOT NULL,
 request_hash text NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,calendar_id,revision),
 FOREIGN KEY(tenant_id,calendar_id) REFERENCES academics.instructional_calendar(tenant_id,calendar_id),
 CHECK(cardinality(weekend_days)<=7)
);
CREATE TABLE academics.instructional_calendar_revision_day (
 tenant_id uuid NOT NULL,
 calendar_id uuid NOT NULL,
 revision bigint NOT NULL,
 calendar_date date NOT NULL,
 instructional boolean NOT NULL,
 day_label text,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,calendar_id,revision,calendar_date),
 FOREIGN KEY(tenant_id,calendar_id,revision)
  REFERENCES academics.instructional_calendar_revision(tenant_id,calendar_id,revision)
);
CREATE INDEX instructional_calendar_revision_day_closed_idx
 ON academics.instructional_calendar_revision_day(tenant_id,calendar_id,revision,calendar_date)
 WHERE NOT instructional;
DO $policy$ DECLARE target text; BEGIN
 FOREACH target IN ARRAY ARRAY['instructional_calendar_revision','instructional_calendar_revision_day'] LOOP
  EXECUTE format('ALTER TABLE academics.%I ENABLE ROW LEVEL SECURITY',target);
  EXECUTE format('ALTER TABLE academics.%I FORCE ROW LEVEL SECURITY',target);
  EXECUTE format('CREATE POLICY calendar_revision_tenant ON academics.%I USING(tenant_id=NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid) WITH CHECK(tenant_id=NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid)',target);
  EXECUTE format('REVOKE ALL ON academics.%I FROM PUBLIC,app_runtime,app_production_runtime',target);
 END LOOP;
END $policy$;
CREATE FUNCTION academics.reject_calendar_revision_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,academics,pg_temp AS $noedit$
BEGIN RAISE EXCEPTION 'published calendar revision snapshots immutable'; END $noedit$;
REVOKE ALL ON FUNCTION academics.reject_calendar_revision_mutation()
 FROM PUBLIC,app_runtime,app_production_runtime;
CREATE TRIGGER immutable_calendar_revision BEFORE UPDATE OR DELETE
 ON academics.instructional_calendar_revision FOR EACH ROW
 EXECUTE FUNCTION academics.reject_calendar_revision_mutation();
CREATE TRIGGER immutable_calendar_revision_day BEFORE UPDATE OR DELETE
 ON academics.instructional_calendar_revision_day FOR EACH ROW
 EXECUTE FUNCTION academics.reject_calendar_revision_mutation();

DO $receipt$ DECLARE def text; expression text; BEGIN
 SELECT pg_get_constraintdef(oid) INTO def FROM pg_constraint
 WHERE conrelid='platform.operator_domain_command_receipt'::regclass
 AND conname='operator_domain_command_receipt_command_type_check' AND contype='c';
 IF def IS NULL OR def NOT LIKE 'CHECK (%' THEN RAISE EXCEPTION 'receipt constraint missing'; END IF;
 IF def LIKE '%academics.calendar.amend%' THEN RETURN; END IF;
 expression:=substring(def FROM 8 FOR length(def)-8);
 EXECUTE 'ALTER TABLE platform.operator_domain_command_receipt DROP CONSTRAINT operator_domain_command_receipt_command_type_check';
 EXECUTE format('ALTER TABLE platform.operator_domain_command_receipt ADD CONSTRAINT operator_domain_command_receipt_command_type_check CHECK ((%s) OR command_type=%L)',expression,'academics.calendar.amend');
END $receipt$;

CREATE FUNCTION platform.basic_school_calendar_amendment(
 p_session uuid,p_action text,p_payload jsonb,p_key text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,platform,iam,tenancy,academics,audit,pg_temp AS $fn$
DECLARE
 ctx record;
 cal academics.instructional_calendar%ROWTYPE;
 yr academics.academic_year%ROWTYPE;
 prior platform.operator_domain_command_receipt%ROWTYPE;
 prev academics.instructional_calendar_revision%ROWTYPE;
 year_id uuid; current_version bigint; expected_version bigint; next_version bigint;
 wd jsonb; h jsonb; name_value text; day_value date;
 weekdays smallint[]:=ARRAY[]::smallint[];
 holidays jsonb; holiday_count integer; day_count integer; closed_days integer;
 current_holidays jsonb; current_weekdays smallint[];
 request_digest text; response jsonb; correlation uuid:=gen_random_uuid();
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 -- The original verified native School Owner may use the existing AAL1
 -- school.basic.setup exception; staff and untrusted AAL1 sessions cannot.
 IF NOT COALESCE((iam.evaluate_browser_permission(p_session,'school.basic.setup')->>'allowed')::boolean,false)
 THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 IF NOT EXISTS (SELECT 1 FROM tenancy.campus WHERE tenant_id=ctx.tenant_id AND campus_id=ctx.campus_id)
 THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 IF (SELECT count(*) FROM tenancy.campus WHERE tenant_id=ctx.tenant_id)<>1
 THEN RETURN jsonb_build_object('ok',false,'reason','tenant-admin-required'); END IF;
 IF p_action NOT IN('history','amend')
   OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
   OR jsonb_typeof(p_payload->'yearId') IS DISTINCT FROM 'string'
   OR length(coalesce(p_payload->>'yearId',''))<>36
   OR coalesce(p_payload->>'yearId','') !~ '^[0-9a-fA-F-]{36}'
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 year_id:=(p_payload->>'yearId')::uuid;
 SELECT * INTO cal FROM academics.instructional_calendar
 WHERE tenant_id=ctx.tenant_id AND academic_year_id=year_id AND campus_id=ctx.campus_id
  AND publication_state='published';
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 SELECT * INTO yr FROM academics.academic_year
 WHERE tenant_id=ctx.tenant_id AND academic_year_id=year_id AND publication_state='published';
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 day_count:=yr.ends_on-yr.starts_on+1;
 IF day_count NOT BETWEEN 1 AND 731 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 IF p_action='history' THEN
  IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>1
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
  SELECT coalesce(max(revision),cal.version) INTO current_version
    FROM academics.instructional_calendar_revision WHERE tenant_id=ctx.tenant_id AND calendar_id=cal.calendar_id;
  RETURN jsonb_build_object('ok',true,'yearId',year_id,'calendarId',cal.calendar_id,
    'version',current_version,'baseVersion',cal.version,'revisions',
    (SELECT coalesce(jsonb_agg(jsonb_build_object('version',r.revision,'reason',r.reason,
       'createdAt',r.created_at,'actorId',r.actor_account_id)
      ORDER BY r.revision DESC),'[]'::jsonb)
     FROM academics.instructional_calendar_revision r
     WHERE r.tenant_id=ctx.tenant_id AND r.calendar_id=cal.calendar_id));
 END IF;
 IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>5
  OR NOT (p_payload ?& ARRAY['yearId','weekends','holidays','expectedVersion','reason'])
  OR jsonb_typeof(p_payload->'weekends') IS DISTINCT FROM 'array'
  OR jsonb_typeof(p_payload->'holidays') IS DISTINCT FROM 'array'
  OR jsonb_typeof(p_payload->'expectedVersion') IS DISTINCT FROM 'number'
  OR length(coalesce(p_payload->>'expectedVersion',''))>9
  OR coalesce(p_payload->>'expectedVersion','') !~ '^[1-9][0-9]{0,8}'
  OR jsonb_typeof(p_payload->'reason') IS DISTINCT FROM 'string'
  OR length(p_payload->>'reason') NOT BETWEEN 10 AND 500
  OR btrim(p_payload->>'reason')<>(p_payload->>'reason')
  OR (p_payload->>'reason') ~ '[[:cntrl:]]'
  OR p_key IS NULL OR length(p_key) NOT BETWEEN 8 AND 128
  OR p_key !~ '^[A-Za-z0-9]'
  OR p_key ~ '[^A-Za-z0-9._:-]'
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 expected_version:=(p_payload->>'expectedVersion')::bigint;
 holidays:=p_payload->'holidays';
 IF jsonb_array_length(p_payload->'weekends')>7
   OR jsonb_array_length(holidays)>100
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 FOR wd IN SELECT value FROM jsonb_array_elements(p_payload->'weekends') LOOP
  IF jsonb_typeof(wd)<>'number' OR wd::text NOT IN ('0','1','2','3','4','5','6')
    OR (wd::text)::smallint=ANY(weekdays)
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
  weekdays:=array_append(weekdays,(wd::text)::smallint);
 END LOOP;
 SELECT coalesce(array_agg(w ORDER BY w),ARRAY[]::smallint[]) INTO weekdays
 FROM unnest(weekdays) w;
 FOR h IN SELECT value FROM jsonb_array_elements(holidays) LOOP
 IF jsonb_typeof(h)<>'object'
  OR (SELECT count(*) FROM jsonb_object_keys(h))<>2
  OR NOT (h ?& ARRAY['date','label'])
  OR jsonb_typeof(h->'date')<>'string' OR jsonb_typeof(h->'label')<>'string'
  OR length(coalesce(h->>'date',''))<>10
  OR coalesce(h->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
  OR length(h->>'label') NOT BETWEEN 1 AND 120
  OR btrim(h->>'label')<>(h->>'label')
  OR (h->>'label') ~ '[[:cntrl:]]'
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 BEGIN day_value:=(h->>'date')::date;
 EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END;
 IF day_value::text<>h->>'date' OR day_value NOT BETWEEN yr.starts_on AND yr.ends_on
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
END LOOP;
SELECT count(DISTINCT item.value->>'date') INTO holiday_count
 FROM jsonb_array_elements(holidays) AS item(value);
IF holiday_count<>jsonb_array_length(holidays)
THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
SELECT coalesce(jsonb_agg(item.value ORDER BY item.value->>'date'),'[]'::jsonb) INTO holidays
FROM jsonb_array_elements(holidays) AS item(value);

-- Serialize amendments using the same tenant/campus/year advisory lock as S06-01 publication.
PERFORM pg_advisory_xact_lock(hashtextextended(
 ctx.tenant_id::text||'|school-calendar|'||ctx.campus_id::text||'|'||year_id::text,0));
request_digest:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
SELECT * INTO prior FROM platform.operator_domain_command_receipt r
WHERE r.tenant_id=ctx.tenant_id AND r.membership_id=ctx.membership_id
  AND r.campus_id=ctx.campus_id AND r.command_type='academics.calendar.amend'
  AND r.idempotency_key=p_key;
IF FOUND THEN
 IF prior.request_hash<>request_digest
 THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
 RETURN prior.response_body||jsonb_build_object('replayed',true);
END IF;

SELECT * INTO cal FROM academics.instructional_calendar
WHERE tenant_id=ctx.tenant_id AND academic_year_id=year_id
 AND campus_id=ctx.campus_id AND publication_state='published' FOR UPDATE;
IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
SELECT * INTO prev FROM academics.instructional_calendar_revision
 WHERE tenant_id=ctx.tenant_id AND calendar_id=cal.calendar_id ORDER BY revision DESC LIMIT 1;
current_version:=CASE WHEN FOUND THEN prev.revision ELSE cal.version END;
IF expected_version<>current_version
THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
IF current_version>=999999999 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
current_weekdays:=CASE WHEN prev.revision IS NULL THEN cal.weekend_days ELSE prev.weekend_days END;
IF prev.revision IS NULL THEN
 SELECT coalesce(jsonb_agg(jsonb_build_object('date',d.calendar_date,'label',d.day_label)
   ORDER BY d.calendar_date),'[]'::jsonb) INTO current_holidays
 FROM academics.calendar_day d
 WHERE d.tenant_id=ctx.tenant_id AND d.calendar_id=cal.calendar_id AND d.day_label IS NOT NULL;
ELSE
 current_holidays:=prev.holidays;
END IF;
IF weekdays=current_weekdays AND holidays=current_holidays
THEN RETURN jsonb_build_object('ok',false,'reason','no-change'); END IF;
next_version:=current_version+1;
INSERT INTO academics.instructional_calendar_revision(
 tenant_id,calendar_id,revision,weekend_days,holidays,reason,actor_account_id,request_hash
) VALUES(ctx.tenant_id,cal.calendar_id,next_version,weekdays,holidays,
 p_payload->>'reason',ctx.account_id,request_digest);
INSERT INTO academics.instructional_calendar_revision_day(
 tenant_id,calendar_id,revision,calendar_date,instructional,day_label
)
SELECT ctx.tenant_id,cal.calendar_id,next_version,days.d,
 NOT((extract(dow FROM days.d))::smallint=ANY(weekdays) OR special.label IS NOT NULL),
 special.label
FROM (
 SELECT yr.starts_on+offset_day AS d FROM generate_series(0,day_count-1) offset_day
) days
LEFT JOIN LATERAL (
 SELECT x->>'label' AS label FROM jsonb_array_elements(holidays) x
 WHERE x->>'date'=days.d::text
) special ON true;
SELECT count(*) FILTER(WHERE NOT instructional) INTO closed_days
FROM academics.instructional_calendar_revision_day
WHERE tenant_id=ctx.tenant_id AND calendar_id=cal.calendar_id AND revision=next_version;
response:=jsonb_build_object('ok',true,'id',cal.calendar_id,'yearId',year_id,
 'version',next_version,'days',day_count,'closed',closed_days,
 'specialHolidays',holiday_count,'replayed',false);
INSERT INTO platform.operator_domain_command_receipt(
 tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,
 idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id
) VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,
 'academics.calendar.amend',p_key,request_digest,cal.calendar_id,response,correlation);
INSERT INTO audit.audit_event(
 tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata
) VALUES(ctx.tenant_id,ctx.account_id,'academics.calendar.amend','instructional_calendar',
 cal.calendar_id::text,correlation::text,
 jsonb_build_object('yearId',year_id,'campusId',ctx.campus_id,'version',next_version,
  'days',day_count,'closed',closed_days,'reason',p_payload->>'reason'));
RETURN response;
EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow
  OR numeric_value_out_of_range
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid');
WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
END $fn$;
REVOKE ALL ON FUNCTION platform.basic_school_calendar_amendment(uuid,text,jsonb,text)
 FROM PUBLIC,app_runtime;
GRANT EXECUTE ON FUNCTION platform.basic_school_calendar_amendment(uuid,text,jsonb,text)
 TO app_production_runtime;
CREATE OR REPLACE FUNCTION platform.basic_school_instructional_calendar(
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
  -- Keep the same centralized Owner-only MFA exception for amendment readback.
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
      'version',q.effective_version,'baseVersion',q.version,
      'weekends',q.effective_weekends,'timezone',q.timezone,
      'days',q.total_days,'closed',q.closed_days,'specialHolidays',q.special_holidays
    ) ORDER BY q.created_at DESC),'[]'::jsonb) INTO rows_json FROM (
      SELECT c.calendar_id,c.academic_year_id,c.publication_state,c.timezone,
       c.created_at,c.version,
       COALESCE(rev.revision,c.version) AS effective_version,
       COALESCE(rev.weekend_days,c.weekend_days) AS effective_weekends,
       CASE WHEN rev.revision IS NULL THEN
         (SELECT count(*) FROM academics.calendar_day d
          WHERE d.tenant_id=c.tenant_id AND d.calendar_id=c.calendar_id)
        ELSE
         (SELECT count(*) FROM academics.instructional_calendar_revision_day d
          WHERE d.tenant_id=c.tenant_id AND d.calendar_id=c.calendar_id
           AND d.revision=rev.revision) END AS total_days,
       CASE WHEN rev.revision IS NULL THEN
         (SELECT count(*) FROM academics.calendar_day d
          WHERE d.tenant_id=c.tenant_id AND d.calendar_id=c.calendar_id AND NOT d.instructional)
        ELSE
         (SELECT count(*) FROM academics.instructional_calendar_revision_day d
          WHERE d.tenant_id=c.tenant_id AND d.calendar_id=c.calendar_id
           AND d.revision=rev.revision AND NOT d.instructional) END AS closed_days,
       CASE WHEN rev.revision IS NOT NULL THEN rev.holidays ELSE
         (SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'date',d.calendar_date,'label',d.day_label) ORDER BY d.calendar_date),'[]'::jsonb)
          FROM academics.calendar_day d
          WHERE d.tenant_id=c.tenant_id AND d.calendar_id=c.calendar_id AND d.day_label IS NOT NULL)
         END AS special_holidays
      FROM academics.instructional_calendar c
      LEFT JOIN LATERAL (
       SELECT r.revision,r.weekend_days,r.holidays
       FROM academics.instructional_calendar_revision r
       WHERE r.tenant_id=c.tenant_id AND r.calendar_id=c.calendar_id
       ORDER BY r.revision DESC LIMIT 1
      ) rev ON true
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

DO $credential$ DECLARE definition text; BEGIN
 SELECT pg_get_functiondef('platform.production_runtime_credential_ready()'::regprocedure)
  INTO definition;
 IF position('IF num<>57 THEN' IN definition)=0
 THEN RAISE EXCEPTION 'S06-02 credential baseline unexpectedly changed'; END IF;
 EXECUTE replace(definition,'IF num<>57 THEN','IF num<>58 THEN');
END $credential$;
REVOKE ALL ON FUNCTION platform.production_runtime_credential_ready() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.production_runtime_credential_ready()
 TO app_production_runtime;

INSERT INTO platform.schema_migration(migration_id,stream_id,description)
VALUES('202612070002_S06-02_calendar_amendments','S06-02',
 'Append-only calendar effective revisions, strict signed amendments and immutable original snapshots')
ON CONFLICT(migration_id) DO NOTHING;
