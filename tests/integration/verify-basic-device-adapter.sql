\set ON_ERROR_STOP on
BEGIN;
DO $test$
DECLARE tenant_value uuid:='99300000-0000-4000-8000-000000000001'; campus_value uuid:='99300000-0000-4000-8000-000000000003'; staff_value uuid:='99300000-0000-4000-8000-000000000019'; device_value uuid; fixture_token text:=encode(public.gen_random_bytes(16),'hex'); result jsonb; row_value jsonb; rows_value jsonb; stamp text; stamp2 text;
BEGIN
 INSERT INTO attendance.basic_device(tenant_id,campus_id,device_alias,serial,token_sha256,field_order) VALUES(tenant_value,campus_value,'qa-school','QA-SN',encode(public.digest(convert_to(fixture_token,'UTF8'),'sha256'),'hex'),'status-first') RETURNING device_id INTO device_value;
 INSERT INTO attendance.basic_device_enrollment(tenant_id,device_id,enrollment_code,staff_id,starts_at) VALUES(tenant_value,device_value,'QA01',staff_value,clock_timestamp()-interval '2 days');
 result:=attendance.basic_device_identity('qa-school','QA-SN',fixture_token);IF result->>'ok' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'disabled identity';END IF;
 stamp:=to_char((clock_timestamp()-interval '2 minutes') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"');
 stamp2:=to_char((clock_timestamp()-interval '1 minute') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"');
 row_value:=jsonb_build_object('enrollmentCode','QA01','occurredAtUtc',stamp,'sourceEventKey','zkt:'||repeat('a',64),'verificationMethod','fingerprint','machineStatus','0');
 rows_value:=jsonb_build_array(row_value);
 result:=attendance.basic_device_ingest('qa-school','QA-SN',fixture_token,device_value,'status-first',false,rows_value);IF result->>'ok' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'disabled write';END IF;
 UPDATE attendance.basic_device SET enabled=true WHERE tenant_id=tenant_value AND device_id=device_value;
 result:=attendance.basic_device_identity('qa-school','QA-SN',encode(public.gen_random_bytes(16),'hex'));IF result->>'ok' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'wrong credential';END IF;
 result:=attendance.basic_device_identity('qa-school','QA-SN',fixture_token);IF result->>'ok' IS DISTINCT FROM 'true' OR result->>'fieldOrder'<>'status-first' OR result ? 'token_sha256' THEN RAISE EXCEPTION 'identity readback';END IF;
 result:=attendance.basic_device_ingest('qa-school','QA-SN',fixture_token,device_value,'verify-first',false,rows_value);IF result->>'reason' IS DISTINCT FROM 'device-denied' THEN RAISE EXCEPTION 'profile mismatch';END IF;
 result:=attendance.basic_device_ingest('qa-school','QA-SN',fixture_token,device_value,'status-first',false,jsonb_build_array(row_value,row_value||'{"enrollmentCode":"UNKNOWN"}'));IF result->>'reason' IS DISTINCT FROM 'enrollment-review' OR EXISTS(SELECT 1 FROM attendance.basic_device_punch) THEN RAISE EXCEPTION 'invalid partial batch';END IF;
 result:=attendance.basic_device_ingest('qa-school','QA-SN',fixture_token,device_value,'status-first',false,rows_value);IF result->>'accepted'<>'1' OR result->>'replayed'<>'0' THEN RAISE EXCEPTION 'commit %',result;END IF;
 result:=attendance.basic_device_ingest('qa-school','QA-SN',fixture_token,device_value,'status-first',false,rows_value);IF result->>'accepted'<>'0' OR result->>'replayed'<>'1' THEN RAISE EXCEPTION 'replay %',result;END IF;
 result:=attendance.basic_device_ingest('qa-school','QA-SN',fixture_token,device_value,'status-first',false,jsonb_build_array(row_value||'{"machineStatus":"1"}'));IF result->>'reason' IS DISTINCT FROM 'event-conflict' THEN RAISE EXCEPTION 'tamper %',result;END IF;
 result:=attendance.basic_device_ingest('qa-school','QA-SN',fixture_token,device_value,'status-first',false,jsonb_build_array(row_value,row_value||jsonb_build_object('occurredAtUtc',stamp2,'sourceEventKey','zkt:'||repeat('b',64),'machineStatus','255','verificationMethod',NULL)));IF result->>'accepted'<>'1' OR result->>'replayed'<>'1' THEN RAISE EXCEPTION 'mixed batch %',result;END IF;
 IF (SELECT count(*) FROM attendance.basic_device_punch WHERE tenant_id=tenant_value AND device_id=device_value)<>2 OR EXISTS(SELECT 1 FROM hr.staff_attendance WHERE tenant_id=tenant_value) OR EXISTS(SELECT 1 FROM attendance.arrival_departure_event WHERE tenant_id=tenant_value) THEN RAISE EXCEPTION 'raw/official boundary';END IF;
 BEGIN UPDATE attendance.basic_device_punch SET machine_status='1' WHERE tenant_id=tenant_value; RAISE EXCEPTION 'raw mutable';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'raw device punches are immutable' THEN RAISE;END IF;END;
 IF has_function_privilege('app_production_runtime','attendance.basic_device_identity(text,text,text)','EXECUTE') OR has_function_privilege('app_production_runtime','attendance.basic_device_ingest(text,text,text,uuid,text,boolean,jsonb)','EXECUTE') OR has_table_privilege('app_production_runtime','attendance.basic_device_punch','SELECT') THEN RAISE EXCEPTION 'web runtime ingress privilege';END IF;
END $test$;
ROLLBACK;
SELECT 'Disabled device, exact credential/profile, atomic enrollment validation, committed replay, immutable raw data and official attendance isolation PASS' AS result;
