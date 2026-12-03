-- BASIC-22: disabled-by-default ZKTeco persistence. No public listener, login or official attendance writes.
CREATE TABLE attendance.basic_device (
 tenant_id uuid NOT NULL,campus_id uuid NOT NULL,device_id uuid NOT NULL DEFAULT gen_random_uuid(),
 device_alias text NOT NULL CHECK(device_alias ~ '^[a-z0-9-]{1,24}$'),serial text NOT NULL CHECK(serial ~ '^[A-Za-z0-9._-]{1,80}$'),
 token_sha256 text NOT NULL CHECK(token_sha256 ~ '^[a-f0-9]{64}$'),
 field_order text NOT NULL DEFAULT 'auto' CHECK(field_order IN('auto','status-first','verify-first')),
 vendor_255_as_face boolean NOT NULL DEFAULT false CHECK(NOT vendor_255_as_face OR field_order='verify-first'),
 enabled boolean NOT NULL DEFAULT false,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,device_id),UNIQUE(device_alias,serial),FOREIGN KEY(tenant_id,campus_id) REFERENCES tenancy.campus(tenant_id,campus_id)
);
CREATE TABLE attendance.basic_device_enrollment (
 tenant_id uuid NOT NULL,device_id uuid NOT NULL,enrollment_id uuid NOT NULL DEFAULT gen_random_uuid(),
 enrollment_code text NOT NULL CHECK(enrollment_code ~ '^[A-Za-z0-9_-]{1,24}$'),
 staff_id uuid,student_profile_id uuid,starts_at timestamptz NOT NULL,ends_at timestamptz,
 PRIMARY KEY(tenant_id,device_id,enrollment_id),
 FOREIGN KEY(tenant_id,device_id) REFERENCES attendance.basic_device(tenant_id,device_id),
 FOREIGN KEY(tenant_id,staff_id) REFERENCES hr.staff_profile(tenant_id,staff_id),
 FOREIGN KEY(tenant_id,student_profile_id) REFERENCES student_lifecycle.student_profile(tenant_id,student_profile_id),
 CHECK((staff_id IS NULL)<>(student_profile_id IS NULL)),CHECK(ends_at IS NULL OR ends_at>starts_at)
);
CREATE UNIQUE INDEX basic_device_open_enrollment ON attendance.basic_device_enrollment(tenant_id,device_id,enrollment_code) WHERE ends_at IS NULL;
CREATE TABLE attendance.basic_device_punch (
 tenant_id uuid NOT NULL,device_id uuid NOT NULL,enrollment_id uuid NOT NULL,punch_id uuid NOT NULL DEFAULT gen_random_uuid(),
 source_event_key text NOT NULL CHECK(source_event_key ~ '^zkt:[a-f0-9]{64}$'),occurred_at timestamptz NOT NULL,
 machine_status text NOT NULL CHECK(machine_status IN('0','1','2','3','4','5','255')),
 verification_method text CHECK(verification_method IN('face','fingerprint','palm','card','other')),
 received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,punch_id),UNIQUE(tenant_id,device_id,source_event_key),
 FOREIGN KEY(tenant_id,device_id,enrollment_id) REFERENCES attendance.basic_device_enrollment(tenant_id,device_id,enrollment_id)
);
DO $fn$ DECLARE n text;BEGIN
 FOREACH n IN ARRAY ARRAY['basic_device','basic_device_enrollment','basic_device_punch'] LOOP
 EXECUTE format('ALTER TABLE attendance.%I ENABLE ROW LEVEL SECURITY',n);
 EXECUTE format('ALTER TABLE attendance.%I FORCE ROW LEVEL SECURITY',n);
 EXECUTE format('REVOKE ALL ON attendance.%I FROM PUBLIC,app_runtime,app_production_runtime',n);
 END LOOP;
END $fn$;
CREATE FUNCTION attendance.reject_basic_punch_mutation() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$ BEGIN RAISE EXCEPTION 'raw device punches are immutable';END $fn$;
CREATE TRIGGER basic_device_punch_immutable BEFORE UPDATE OR DELETE ON attendance.basic_device_punch FOR EACH ROW EXECUTE FUNCTION attendance.reject_basic_punch_mutation();
-- No credential grant to web or generic runtime. A dedicated restricted service is a separate commissioning gate.
CREATE FUNCTION attendance.basic_device_identity(p_alias text,p_serial text,p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,attendance,tenancy,pg_temp AS $fn$
DECLARE d attendance.basic_device%ROWTYPE;
BEGIN
 IF COALESCE(p_alias,'') !~ '^[a-z0-9-]{1,24}$' OR COALESCE(p_serial,'') !~ '^[A-Za-z0-9._-]{1,80}$' OR COALESCE(p_token,'') !~ '^[a-f0-9]{32}$' THEN RETURN jsonb_build_object('ok',false,'reason','device-denied');END IF;
 SELECT b.* INTO d FROM attendance.basic_device b JOIN tenancy.campus c USING(tenant_id,campus_id) WHERE b.device_alias=p_alias AND b.serial=p_serial AND b.enabled AND b.token_sha256=encode(public.digest(convert_to(p_token,'UTF8'),'sha256'),'hex') AND c.time_zone='Asia/Dhaka';
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','device-denied');END IF;
 RETURN jsonb_build_object('ok',true,'id',d.device_id,'fieldOrder',d.field_order,'vendor255AsFace',d.vendor_255_as_face);
END $fn$;
REVOKE ALL ON FUNCTION attendance.basic_device_identity(text,text,text) FROM PUBLIC,app_runtime,app_production_runtime;
CREATE FUNCTION attendance.basic_device_ingest(p_alias text,p_serial text,p_token text,p_device uuid,p_field_order text,p_vendor_255 boolean,p_rows jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,attendance,tenancy,hr,student_lifecycle,pg_temp AS $fn$
DECLARE d attendance.basic_device%ROWTYPE; m attendance.basic_device_enrollment%ROWTYPE; old attendance.basic_device_punch%ROWTYPE; row_value jsonb; occurred timestamptz; day_value date; key_value text; code_value text; status_value text; method_value text; digest_value text; batch_key text; prior attendance.attendance_sync_batch%ROWTYPE; inserted integer:=0; replayed integer:=0; hits integer;
BEGIN
 IF COALESCE(p_alias,'') !~ '^[a-z0-9-]{1,24}$' OR COALESCE(p_serial,'') !~ '^[A-Za-z0-9._-]{1,80}$' OR COALESCE(p_token,'') !~ '^[a-f0-9]{32}$' THEN RETURN jsonb_build_object('ok',false,'reason','device-denied');END IF;
 SELECT b.* INTO d FROM attendance.basic_device b JOIN tenancy.campus c USING(tenant_id,campus_id) WHERE b.device_alias=p_alias AND b.serial=p_serial AND b.device_id=p_device AND b.enabled AND b.token_sha256=encode(public.digest(convert_to(p_token,'UTF8'),'sha256'),'hex') AND c.time_zone='Asia/Dhaka' FOR UPDATE OF b;
 IF NOT FOUND OR d.field_order IS DISTINCT FROM p_field_order OR d.vendor_255_as_face IS DISTINCT FROM p_vendor_255 THEN RETURN jsonb_build_object('ok',false,'reason','device-denied');END IF;
 PERFORM set_config('app.tenant_id',d.tenant_id::text,true);
 IF jsonb_typeof(p_rows) IS DISTINCT FROM 'array' OR octet_length(p_rows::text)>131072 THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 IF jsonb_array_length(p_rows) NOT BETWEEN 1 AND 100 THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 digest_value:=encode(public.digest(convert_to(p_rows::text,'UTF8'),'sha256'),'hex');batch_key:='basic-zkt:'||d.device_id::text||':'||digest_value;
 SELECT * INTO prior FROM attendance.attendance_sync_batch WHERE tenant_id=d.tenant_id AND client_batch_id=batch_key;
 IF FOUND THEN RETURN jsonb_build_object('ok',true,'batchId',prior.sync_batch_id,'accepted',0,'replayed',prior.accepted_count+prior.replayed_count);END IF;
 -- Entire batch validates before writes; no unqualified event changes official attendance.
 FOR row_value IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
 IF jsonb_typeof(row_value) IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(row_value))<>5 OR NOT(row_value ?& ARRAY['enrollmentCode','occurredAtUtc','sourceEventKey','verificationMethod','machineStatus']) THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 code_value:=row_value->>'enrollmentCode';key_value:=row_value->>'sourceEventKey';status_value:=row_value->>'machineStatus';method_value:=row_value->>'verificationMethod';occurred:=(row_value->>'occurredAtUtc')::timestamptz;
 IF COALESCE(code_value,'') !~ '^[A-Za-z0-9_-]{1,24}$' OR COALESCE(key_value,'') !~ '^zkt:[a-f0-9]{64}$' OR COALESCE(status_value,'') NOT IN('0','1','2','3','4','5','255') OR (method_value IS NOT NULL AND method_value NOT IN('face','fingerprint','palm','card','other')) OR COALESCE(row_value->>'occurredAtUtc','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{3})?Z$' OR occurred IS NULL OR occurred<'2020-01-01'::timestamptz OR occurred>clock_timestamp()+interval '10 minutes' THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 SELECT count(*) INTO hits FROM attendance.basic_device_enrollment x WHERE x.tenant_id=d.tenant_id AND x.device_id=d.device_id AND x.enrollment_code=code_value AND x.starts_at<=occurred AND (x.ends_at IS NULL OR x.ends_at>occurred);
 IF hits<>1 THEN RETURN jsonb_build_object('ok',false,'reason','enrollment-review');END IF;
 SELECT * INTO m FROM attendance.basic_device_enrollment x WHERE x.tenant_id=d.tenant_id AND x.device_id=d.device_id AND x.enrollment_code=code_value AND x.starts_at<=occurred AND (x.ends_at IS NULL OR x.ends_at>occurred) FOR SHARE;
 day_value:=(occurred AT TIME ZONE 'Asia/Dhaka')::date;
 IF (m.staff_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM hr.staff_profile h WHERE h.tenant_id=d.tenant_id AND h.staff_id=m.staff_id AND h.campus_id=d.campus_id AND h.joined_on<=day_value AND h.employment_status IN('active','on-leave'))) OR (m.student_profile_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM student_lifecycle.enrollment e WHERE e.tenant_id=d.tenant_id AND e.student_profile_id=m.student_profile_id AND e.campus_id=d.campus_id AND e.effective_from<=day_value AND (e.effective_to IS NULL OR e.effective_to>=day_value))) THEN RETURN jsonb_build_object('ok',false,'reason','enrollment-review');END IF;
 SELECT * INTO old FROM attendance.basic_device_punch WHERE tenant_id=d.tenant_id AND device_id=d.device_id AND source_event_key=key_value;
 IF FOUND AND (old.enrollment_id IS DISTINCT FROM m.enrollment_id OR old.occurred_at IS DISTINCT FROM occurred OR old.machine_status IS DISTINCT FROM status_value OR old.verification_method IS DISTINCT FROM method_value) THEN RETURN jsonb_build_object('ok',false,'reason','event-conflict');END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_rows) a JOIN jsonb_array_elements(p_rows) b ON a.value->>'sourceEventKey'=b.value->>'sourceEventKey' AND a.value<>b.value) THEN RETURN jsonb_build_object('ok',false,'reason','event-conflict');END IF;
 FOR row_value IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
 occurred:=(row_value->>'occurredAtUtc')::timestamptz;
 SELECT * INTO m FROM attendance.basic_device_enrollment x WHERE x.tenant_id=d.tenant_id AND x.device_id=d.device_id AND x.enrollment_code=row_value->>'enrollmentCode' AND x.starts_at<=occurred AND (x.ends_at IS NULL OR x.ends_at>occurred);
 INSERT INTO attendance.basic_device_punch(tenant_id,device_id,enrollment_id,source_event_key,occurred_at,machine_status,verification_method) VALUES(d.tenant_id,d.device_id,m.enrollment_id,row_value->>'sourceEventKey',occurred,row_value->>'machineStatus',row_value->>'verificationMethod') ON CONFLICT(tenant_id,device_id,source_event_key) DO NOTHING;
 IF FOUND THEN inserted:=inserted+1;ELSE replayed:=replayed+1;END IF;
 END LOOP;
 INSERT INTO attendance.attendance_sync_batch(tenant_id,client_batch_id,device_id,payload_digest,accepted_count,replayed_count,rejected_count) VALUES(d.tenant_id,batch_key,d.device_id::text,digest_value,inserted,replayed,0) RETURNING * INTO prior;
 RETURN jsonb_build_object('ok',true,'batchId',prior.sync_batch_id,'accepted',inserted,'replayed',replayed);
 EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range THEN RETURN jsonb_build_object('ok',false,'reason','invalid');
END $fn$;
REVOKE ALL ON FUNCTION attendance.basic_device_ingest(text,text,text,uuid,text,boolean,jsonb) FROM PUBLIC,app_runtime,app_production_runtime;
INSERT INTO platform.schema_migration(migration_id,stream_id,description) VALUES('202612020022_BASIC-22_device_adapter','BASIC-22','Disabled code-only ZKTeco raw punch storage and sync receipt') ON CONFLICT(migration_id) DO NOTHING;
