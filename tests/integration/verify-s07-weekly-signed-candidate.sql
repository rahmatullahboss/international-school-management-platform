\set ON_ERROR_STOP on
BEGIN;
\ir ../../infra/database/verification/s07-fee-occurrence-candidate.sql
\ir ../../infra/database/verification/s07-fee-service-range-candidate.sql
\ir ../../infra/database/verification/s07-weekly-signed-writer-candidate.sql
\ir ../../infra/database/verification/s07-fee-provenance-candidate.sql
\ir ../../infra/database/verification/s07-fee-account-holder-candidate.sql
SELECT set_config('basic.test_student',(SELECT profile_id::text FROM student_lifecycle.profile_identifier WHERE identifier_value='QA-001'),true);
CREATE TEMP TABLE s07_before_ledger AS
SELECT account_id,sum(CASE side WHEN 'debit' THEN amount_minor ELSE -amount_minor END) AS net
FROM ledger.journal_line WHERE tenant_id='95000000-0000-4000-8000-000000000001'
GROUP BY account_id;
-- Synthetic pre-existing conflicting schedule; signed schedule creation itself disallows overlap.
INSERT INTO billing.fee_schedule(tenant_id,legal_entity_id,fee_schedule_id,fee_item_id,frequency,starts_on,ends_on,due_days,basic_section_id)
SELECT tenant_id,legal_entity_id,'98000000-0000-4000-8000-000000000071',fee_item_id,'weekly',
  (clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date,NULL,3,'96000000-0000-4000-8000-000000000015'
FROM billing.fee_item WHERE tenant_id='95000000-0000-4000-8000-000000000001' AND code='TUITION-BASIC';
SET ROLE app_production_runtime;
DO $test$
DECLARE
 sid uuid:='96000000-0000-4000-8000-000000000002';
 approver uuid:='97000000-0000-4000-8000-000000000099';
 denied uuid:='96000000-0000-4000-8000-000000000001';
 target_student uuid:=current_setting('basic.test_student')::uuid;
 day_value date:=(clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date;
 item_id uuid; schedule_id uuid; invoice_id uuid; cash_id uuid; payment_id uuid; refund_id uuid; result jsonb; request jsonb;
BEGIN
 result:=platform.basic_fee_demands(sid,'fee-generate',jsonb_build_object('scheduleId','98000000-0000-4000-8000-000000000071','studentId',target_student,'occurrenceOn',day_value),'s07-overlap-legacy');
 IF result->>'reason' IS DISTINCT FROM 'basic-fee-range-review' THEN RAISE EXCEPTION 'weekly overlaps legacy monthly: %',result; END IF;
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
 cash_id:=(result->'cashierSession'->>'id')::uuid;
 request:=jsonb_build_object('invoiceId',invoice_id,'cashierSessionId',cash_id,'amountMinor','6000');
 result:=platform.basic_cash_counter(sid,'collect',request,'s07-weekly-collect');
 IF result->>'balanceMinor' IS DISTINCT FROM '9000' THEN RAISE EXCEPTION 'weekly collection: %',result; END IF;
 payment_id:=(result->>'paymentId')::uuid;
 result:=platform.basic_cash_counter(sid,'collect',request,'s07-weekly-collect');
 IF result->>'replayed' IS DISTINCT FROM 'true' OR result->>'paymentId' IS DISTINCT FROM payment_id::text THEN RAISE EXCEPTION 'weekly collection replay: %',result; END IF;
 result:=platform.basic_cash_counter(sid,'reverse-request',jsonb_build_object('paymentId',payment_id,'reason','Synthetic weekly cash reversal'),'s07-weekly-refund-request');
 IF result->>'status' IS DISTINCT FROM 'pending-approval' THEN RAISE EXCEPTION 'weekly reversal request: %',result; END IF;
 refund_id:=(result->>'refundId')::uuid;
 result:=platform.basic_cash_counter(sid,'reverse-settle',jsonb_build_object('refundId',refund_id,'confirmedCashReturn',true),'s07-weekly-premature-refund');
 IF result->>'reason' IS DISTINCT FROM 'independent-approval-required' THEN RAISE EXCEPTION 'premature reversal: %',result; END IF;
 result:=platform.basic_cash_counter(approver,'reverse-approve',jsonb_build_object('refundId',refund_id),'s07-weekly-refund-approve');
 IF result->>'status' IS DISTINCT FROM 'approved' THEN RAISE EXCEPTION 'weekly reversal approval: %',result; END IF;
 result:=platform.basic_cash_counter(sid,'reverse-settle',jsonb_build_object('refundId',refund_id,'confirmedCashReturn',true),'s07-weekly-refund-settle');
 IF result->>'status' IS DISTINCT FROM 'settled' OR result->>'balanceMinor' IS DISTINCT FROM '15000' THEN RAISE EXCEPTION 'weekly reversal: %',result; END IF;
 result:=platform.basic_cash_counter(sid,'reverse-settle',jsonb_build_object('refundId',refund_id,'confirmedCashReturn',true),'s07-weekly-refund-settle');
 IF result->>'replayed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'weekly reversal replay: %',result; END IF;
END $test$;
-- Both added cadences use the same signed generation and posting function.
DO $test$
DECLARE
 sid constant uuid:='96000000-0000-4000-8000-000000000002';
 approver constant uuid:='97000000-0000-4000-8000-000000000099';
 day_value date:=(clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date;
 target_student uuid:=current_setting('basic.test_student')::uuid;
 freq text; item_id uuid; schedule_id uuid; invoice_id uuid; r jsonb; payload jsonb;
BEGIN
 FOREACH freq IN ARRAY ARRAY['quarterly','annually'] LOOP
   r:=platform.basic_fee_demands(sid,'fee-item',jsonb_build_object('code','S07-QA-'||upper(freq),'name',freq||' QA','amountMinor','20000','incomeAccountId','97000000-0000-4000-8000-000000000006'),'s07-item-'||freq);
   IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'item %: %',freq,r; END IF;
   item_id:=(r->>'id')::uuid;
   payload:=jsonb_build_object('feeItemId',item_id,'sectionId','96000000-0000-4000-8000-000000000015','frequency',freq,'startsOn',day_value,'endsOn',NULL,'dueDays',5);
   r:=platform.basic_fee_demands(sid,'fee-schedule',payload||jsonb_build_object('frequency','termly'),'s07-termly-deny-'||freq);
   IF r->>'reason' IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'termly premature enablement: %',r; END IF;
   r:=platform.basic_fee_demands(sid,'fee-schedule',payload,'s07-schedule-'||freq);
   IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'schedule %: %',freq,r; END IF;
   schedule_id:=(r->>'id')::uuid;
   payload:=jsonb_build_object('scheduleId',schedule_id,'studentId',target_student,'occurrenceOn',day_value);
   r:=platform.basic_fee_demands(sid,'fee-generate',payload||jsonb_build_object('occurrenceOn',day_value+1),'s07-future-'||freq);
   IF r->>'reason' IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'future %: %',freq,r; END IF;
   r:=platform.basic_fee_demands(sid,'fee-generate',payload||jsonb_build_object('month',to_char(day_value,'YYYY-MM')),'s07-mixed-'||freq);
   IF r->>'reason' IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'mixed period %: %',freq,r; END IF;
   r:=platform.basic_fee_demands(sid,'fee-generate',payload,'s07-generate-'||freq);
   IF r->>'created' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'generate %: %',freq,r; END IF;
   invoice_id:=(r->'invoiceIds'->>0)::uuid;
   r:=platform.basic_fee_demands(sid,'fee-generate',payload,'s07-new-key-'||freq);
   IF r->>'existing' IS DISTINCT FROM '1' OR r->'invoiceIds'->>0 IS DISTINCT FROM invoice_id::text THEN RAISE EXCEPTION 'dedupe %: %',freq,r; END IF;
   r:=platform.basic_fee_demands(approver,'fee-post',jsonb_build_object('invoiceId',invoice_id),'s07-post-'||freq);
   IF r->>'status' IS DISTINCT FROM 'posted' THEN RAISE EXCEPTION 'post %: %',freq,r; END IF;
   r:=platform.basic_cash_counter(sid,'list','{"search":"QA-001"}','');
   IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r->'invoices') q WHERE q->>'invoiceId'=invoice_id::text AND q->>'balanceMinor'='20000') THEN RAISE EXCEPTION 'collectible %: %',freq,r; END IF;
 END LOOP;
END $test$;
RESET ROLE;
-- Inject legacy monthly schedule drift after the weekly invoice exists.
INSERT INTO billing.fee_schedule(tenant_id,legal_entity_id,fee_schedule_id,fee_item_id,frequency,starts_on,ends_on,due_days,basic_section_id)
SELECT tenant_id,legal_entity_id,'98000000-0000-4000-8000-000000000072',fee_item_id,'monthly',
  date_trunc('month',clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date,NULL,3,'96000000-0000-4000-8000-000000000015'
FROM billing.fee_item WHERE tenant_id='95000000-0000-4000-8000-000000000001' AND code='WEEKLY-S07-QA';
SET ROLE app_production_runtime;
DO $test$
DECLARE r jsonb;
BEGIN
 r:=platform.basic_fee_demands('96000000-0000-4000-8000-000000000002','fee-generate',
 jsonb_build_object('scheduleId','98000000-0000-4000-8000-000000000072','studentId',current_setting('basic.test_student')::uuid,'month',to_char(clock_timestamp() AT TIME ZONE 'Asia/Dhaka','YYYY-MM')),'s07-overlap-advanced');
 IF r->>'reason' IS DISTINCT FROM 'basic-fee-range-review' THEN RAISE EXCEPTION 'monthly overlaps weekly: %',r; END IF;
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
   AND i.balance_minor=15000 AND l.basic_service_starts_on=day_value AND l.basic_service_ends_on=day_value+6
   AND i.due_date=day_value+3 AND i.journal_entry_id IS NOT NULL) <> 1 THEN RAISE EXCEPTION 'weekly persistence parity'; END IF;
 IF EXISTS (
   SELECT 1 FROM (VALUES
     ('97000000-0000-4000-8000-000000000003'::uuid,0),
     ('97000000-0000-4000-8000-000000000005'::uuid,55000),
     ('97000000-0000-4000-8000-000000000006'::uuid,-55000)
   ) expected(account_id,delta)
   WHERE (SELECT coalesce(sum(CASE side WHEN 'debit' THEN amount_minor ELSE -amount_minor END),0)
     FROM ledger.journal_line WHERE tenant_id=t AND account_id=expected.account_id)
     - coalesce((SELECT net FROM s07_before_ledger b WHERE b.account_id=expected.account_id),0) <> expected.delta
 ) THEN RAISE EXCEPTION 'recurring cash/receivable/income net ledger mismatch'; END IF;
 IF (SELECT count(*) FROM billing.invoice i JOIN billing.invoice_line l USING(tenant_id,legal_entity_id,invoice_id)
     JOIN billing.fee_item f USING(tenant_id,legal_entity_id,fee_item_id)
     WHERE i.tenant_id=t AND f.code='WEEKLY-S07-QA') <> 1 THEN RAISE EXCEPTION 'duplicate weekly invoice'; END IF;
 IF (SELECT count(*) FROM billing.invoice i JOIN billing.invoice_line l USING(tenant_id,legal_entity_id,invoice_id)
   JOIN billing.fee_item f USING(tenant_id,legal_entity_id,fee_item_id)
   WHERE i.tenant_id=t AND i.status='posted' AND i.total_minor=20000 AND i.balance_minor=20000
     AND i.due_date=day_value+5 AND i.journal_entry_id IS NOT NULL
     AND l.basic_service_starts_on=day_value
     AND ((f.code='S07-QA-QUARTERLY' AND l.basic_service_period='quarterly:'||to_char(day_value,'YYYY-MM-DD')
       AND l.basic_service_ends_on=(day_value+interval '3 months')::date-1)
       OR (f.code='S07-QA-ANNUALLY' AND l.basic_service_period='annually:'||to_char(day_value,'YYYY-MM-DD')
       AND l.basic_service_ends_on=(day_value+interval '12 months')::date-1))) <> 2
 THEN RAISE EXCEPTION 'quarterly/annual persistence parity'; END IF;
 IF (SELECT count(*) FROM billing.invoice i JOIN billing.invoice_line l USING(tenant_id,legal_entity_id,invoice_id)
   JOIN billing.fee_item f USING(tenant_id,legal_entity_id,fee_item_id)
   WHERE i.tenant_id=t AND f.code IN ('S07-QA-QUARTERLY','S07-QA-ANNUALLY')) <> 2
 THEN RAISE EXCEPTION 'duplicate advanced invoices'; END IF;
 IF has_function_privilege('app_production_runtime','billing.s07_candidate_history_guard(uuid,uuid,uuid,uuid,date,date)','EXECUTE') THEN RAISE EXCEPTION 'private grant'; END IF;
END $test$;
\ir verify-s07-fee-provenance-guards.sql
ROLLBACK;
\echo 'S07 signed recurring candidate: weekly/quarterly/annual generation, replay, AAL2 post, overlap, cash reversal, canonical source and ledger parity PASS'
