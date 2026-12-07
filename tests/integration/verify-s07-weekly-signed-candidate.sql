\set ON_ERROR_STOP on
BEGIN;
\ir ../../infra/database/verification/s07-fee-occurrence-candidate.sql
\ir ../../infra/database/verification/s07-fee-service-range-candidate.sql
\ir ../../infra/database/verification/s07-weekly-signed-writer-candidate.sql
SELECT set_config('basic.test_student',(SELECT profile_id::text FROM student_lifecycle.profile_identifier WHERE identifier_value='QA-001'),true);
SET ROLE app_production_runtime;
DO $test$
DECLARE
 sid uuid:='96000000-0000-4000-8000-000000000002';
 approver uuid:='97000000-0000-4000-8000-000000000099';
 denied uuid:='96000000-0000-4000-8000-000000000001';
 target_student uuid:=current_setting('basic.test_student')::uuid;
 day_value date:=(clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date;
 item_id uuid; schedule_id uuid; invoice_id uuid; result jsonb; request jsonb;
BEGIN
 result:=platform.basic_fee_demands(sid,'fee-item',jsonb_build_object('code','WEEKLY-S07-QA','name','Weekly QA','amountMinor','15000','incomeAccountId','97000000-0000-4000-8000-000000000006'),'s07-item-weekly');
 IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'weekly item: %',result; END IF;
 item_id:=(result->>'id')::uuid;
 result:=platform.basic_fee_demands(sid,'fee-schedule',jsonb_build_object('feeItemId',item_id,'sectionId','96000000-0000-4000-8000-000000000015','frequency','weekly','startsOn',day_value,'endsOn',day_value+6,'dueDays',3),'s07-sched-weekly');
 IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'weekly schedule: %',result; END IF;
 schedule_id:=(result->>'id')::uuid;
 request:=jsonb_build_object('scheduleId',schedule_id,'studentId',target_student,'occurrenceOn',day_value);
 result:=platform.basic_fee_demands(denied,'fee-generate',request,'s07-denied-weekly');
 IF result->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'denied: %',result; END IF;
 result:=platform.basic_fee_demands(sid,'fee-generate',request||jsonb_build_object('amountMinor','1'),'s07-forged-amount');
 IF result->>'reason' IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'forged amount: %',result; END IF;
 result:=platform.basic_fee_demands(sid,'fee-generate',request||jsonb_build_object('occurrenceOn',day_value-1),'s07-off-anchor');
 IF result->>'reason' IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'off anchor: %',result; END IF;
 result:=platform.basic_fee_demands(sid,'fee-generate',request,'s07-generate-weekly');
 IF result->>'created' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'generate: %',result; END IF;
 invoice_id:=(result->'invoiceIds'->>0)::uuid;
 result:=platform.basic_fee_demands(sid,'fee-generate',request,'s07-generate-weekly');
 IF result->>'replayed' IS DISTINCT FROM 'true' OR result->'invoiceIds'->>0 IS DISTINCT FROM invoice_id::text THEN RAISE EXCEPTION 'replay: %',result; END IF;
 result:=platform.basic_fee_demands(sid,'fee-generate',request,'s07-generate-again');
 IF result->>'existing' IS DISTINCT FROM '1' OR result->>'created' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'semantic replay: %',result; END IF;
 result:=platform.basic_fee_demands(sid,'fee-post',jsonb_build_object('invoiceId',invoice_id),'s07-no-self-post');
 IF result->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'AAL1 posting: %',result; END IF;
 result:=platform.basic_fee_demands(approver,'fee-post',jsonb_build_object('invoiceId',invoice_id),'s07-post-weekly');
 IF result->>'status' IS DISTINCT FROM 'posted' THEN RAISE EXCEPTION 'posting: %',result; END IF;
 result:=platform.basic_cash_counter(sid,'list','{"search":"QA-001"}','');
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(result->'invoices') q WHERE q->>'invoiceId'=invoice_id::text AND q->>'balanceMinor'='15000') THEN RAISE EXCEPTION 'weekly collectible: %',result; END IF;
END $test$;
RESET ROLE;
DO $test$
DECLARE t constant uuid:='95000000-0000-4000-8000-000000000001';
 day_value date:=(clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date;
BEGIN
 PERFORM set_config('app.tenant_id',t::text,true);
 IF (SELECT count(*) FROM billing.invoice i JOIN billing.invoice_line l USING(tenant_id,legal_entity_id,invoice_id)
   JOIN billing.fee_item f USING(tenant_id,legal_entity_id,fee_item_id)
   WHERE i.tenant_id=t AND f.code='WEEKLY-S07-QA' AND i.status='posted' AND i.total_minor=15000
   AND l.basic_service_starts_on=day_value AND l.basic_service_ends_on=day_value+6
   AND i.due_date=day_value+3 AND i.journal_entry_id IS NOT NULL) <> 1 THEN RAISE EXCEPTION 'weekly persistence parity'; END IF;
 IF has_function_privilege('app_production_runtime','billing.s07_candidate_history_guard(uuid,uuid,uuid,uuid,date,date)','EXECUTE') THEN RAISE EXCEPTION 'private grant'; END IF;
END $test$;
ROLLBACK;
\echo 'S07 signed weekly candidate: generation, replay, AAL2 post, collectible and persisted range PASS'
