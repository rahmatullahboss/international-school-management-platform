\set ON_ERROR_STOP on
-- Reuse BASIC-01 and BASIC-02 fixtures; no mocked or manually inserted invoice for this demand.
INSERT INTO iam.role_permission(tenant_id,role_id,permission_key)
SELECT '95000000-0000-4000-8000-000000000001','95200000-0000-4000-8000-000000000005',p
FROM unnest(ARRAY['billing.fee.write','billing.invoice.write','billing.account.write','billing.invoice.post','billing.opening-balance.write']) p ON CONFLICT DO NOTHING;
INSERT INTO iam.role_permission(tenant_id,role_id,permission_key)
VALUES('95000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000005','billing.invoice.post') ON CONFLICT DO NOTHING;
INSERT INTO ledger.account(tenant_id,legal_entity_id,book_id,account_id,account_code,account_name,account_type,natural_balance)
VALUES('95000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000002','97000000-0000-4000-8000-000000000001','98000000-0000-4000-8000-000000000002','OPENING','Opening balances','equity','credit');
UPDATE ledger.posting_rule_version SET rule_document=rule_document||jsonb_build_object('openingCutoverDate',date_trunc('month',clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date,'openingEquityAccountId','98000000-0000-4000-8000-000000000002') WHERE posting_rule_id='97000000-0000-4000-8000-000000000007';
INSERT INTO billing.document_sequence(tenant_id,legal_entity_id,document_type,prefix)
VALUES('95000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000002','invoice','BASIC-I-');
-- Provide synthetic existing student with a verified fixture guardian; not an invented production party.
INSERT INTO people.person(tenant_id,person_id) VALUES('95000000-0000-4000-8000-000000000001','98000000-0000-4000-8000-000000000001');
INSERT INTO people.person_relationship(tenant_id,subject_person_id,related_person_id,relationship_type,effective_from)
VALUES('95000000-0000-4000-8000-000000000001','96000000-0000-4000-8000-000000000020','98000000-0000-4000-8000-000000000001','guardian',current_date-1);
SELECT profile_id::text AS student_id FROM student_lifecycle.profile_identifier WHERE identifier_value='QA-001' \gset
SELECT set_config('basic.test_student',:'student_id',false);
SET ROLE app_production_runtime;
DO $test$
DECLARE sid uuid:='96000000-0000-4000-8000-000000000002'; approver uuid:='97000000-0000-4000-8000-000000000099'; denied uuid:='96000000-0000-4000-8000-000000000001'; item_id uuid; schedule_id uuid; invoice_id_value uuid; second_item uuid; second_schedule uuid; target_student uuid:=current_setting('basic.test_student')::uuid; result jsonb; request jsonb; cash_id uuid; service_month text:=to_char(clock_timestamp() AT TIME ZONE 'Asia/Dhaka','YYYY-MM'); day_value date:=(clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date; ids jsonb; old_month text:=to_char(date_trunc('month',clock_timestamp() AT TIME ZONE 'Asia/Dhaka')-interval '1 month','YYYY-MM'); old_due date:=(date_trunc('month',clock_timestamp() AT TIME ZONE 'Asia/Dhaka')-interval '1 day')::date; old_invoice uuid;
BEGIN
 result:=platform.basic_fee_demands(denied,'list','{}','');
 IF result->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'permission: %',result; END IF;
 request:=jsonb_build_object('code','TUITION-BASIC','name','Monthly Tuition','amountMinor','100000','incomeAccountId','97000000-0000-4000-8000-000000000006');
 result:=platform.basic_fee_demands(sid,'fee-item',request,'fee-item-monthly');
 IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'fee item: %',result; END IF;
 item_id:=(result->>'id')::uuid;
 result:=platform.basic_fee_demands(sid,'fee-item',request,'fee-item-monthly-again');
 IF result->>'id' IS DISTINCT FROM item_id::text OR result->>'reused' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'item reuse: %',result; END IF;
 request:=jsonb_build_object('feeItemId',item_id,'sectionId','96000000-0000-4000-8000-000000000015','frequency','monthly','startsOn',day_value,'endsOn',null,'dueDays',10);
 result:=platform.basic_fee_demands(sid,'fee-schedule',request||'{"sectionId":"96000000-0000-4000-8000-000000000016"}','fee-other-campus');
 IF result->>'reason' IS DISTINCT FROM 'scope-not-found' THEN RAISE EXCEPTION 'other campus: %',result; END IF;
 result:=platform.basic_fee_demands(sid,'fee-schedule',request,'fee-schedule-monthly');
 IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'schedule: %',result; END IF;
 schedule_id:=(result->>'id')::uuid;
 request:=jsonb_build_object('scheduleId',schedule_id,'month',service_month);
 result:=platform.basic_fee_demands(sid,'fee-generate',request,'fee-generate-class');
 IF result->>'created' IS DISTINCT FROM '3' THEN RAISE EXCEPTION 'class generation: %',result; END IF;
 ids:=result->'invoiceIds';
 result:=platform.basic_fee_demands(sid,'fee-generate',request,'fee-generate-class');
 IF result->>'replayed' IS DISTINCT FROM 'true' OR result->'invoiceIds' IS DISTINCT FROM ids THEN RAISE EXCEPTION 'replay: %',result; END IF;
 result:=platform.basic_fee_demands(sid,'fee-generate',request,'fee-generate-again');
 IF result->>'existing' IS DISTINCT FROM '3' OR result->>'created' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'semantic dedupe: %',result; END IF;
 result:=platform.basic_fee_demands(sid,'fee-generate',request||jsonb_build_object('studentId',target_student),'fee-generate-student');
 IF result->>'existing' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'student demand reuse: %',result; END IF;
 invoice_id_value:=(result->'invoiceIds'->>0)::uuid;
 result:=platform.basic_fee_demands(sid,'fee-post',jsonb_build_object('invoiceId',invoice_id_value),'fee-post-unauthorized');
 IF result->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'AAL1 post: %',result; END IF;
 result:=platform.basic_fee_demands(approver,'fee-post',jsonb_build_object('invoiceId',invoice_id_value),'fee-post-reviewed');
 IF result->>'status' IS DISTINCT FROM 'posted' THEN RAISE EXCEPTION 'posting: %',result; END IF;
 result:=platform.basic_fee_demands(approver,'fee-post',jsonb_build_object('invoiceId',invoice_id_value),'fee-post-reviewed');
 IF result->>'replayed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'post replay: %',result; END IF;
 result:=platform.basic_cash_counter(sid,'list','{"search":"QA-001"}','');
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(result->'invoices') q WHERE q->>'invoiceId'=invoice_id_value::text AND q->>'balanceMinor'='100000') THEN RAISE EXCEPTION 'generated invoice not collectible: %',result; END IF;
 cash_id:=(result->'cashierSession'->>'id')::uuid;
 result:=platform.basic_cash_counter(sid,'collect',jsonb_build_object('invoiceId',invoice_id_value,'cashierSessionId',cash_id,'amountMinor','40000'),'fee-real-collect');
 IF result->>'balanceMinor' IS DISTINCT FROM '60000' THEN RAISE EXCEPTION 'real demand payment: %',result; END IF;
 result:=platform.basic_fee_demands(sid,'fee-item',jsonb_build_object('code','EXAM-BASIC','name','Exam Fee','amountMinor','20000','incomeAccountId','97000000-0000-4000-8000-000000000006'),'fee-item-onetime');
 IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'one-time item: %',result; END IF;
 second_item:=(result->>'id')::uuid;
 result:=platform.basic_fee_demands(sid,'fee-schedule',jsonb_build_object('feeItemId',second_item,'sectionId','96000000-0000-4000-8000-000000000015','frequency','one-time','startsOn',day_value,'endsOn',null,'dueDays',0),'fee-schedule-onetime');
 IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'one-time schedule: %',result; END IF;
 second_schedule:=(result->>'id')::uuid;
 request:=jsonb_build_object('scheduleId',second_schedule,'month',service_month);
 result:=platform.basic_fee_demands(sid,'fee-generate',request,'fee-onetime');
 IF result->>'created' IS DISTINCT FROM '3' THEN RAISE EXCEPTION 'one-time demand: %',result; END IF;
 result:=platform.basic_fee_demands(sid,'fee-generate',request,'fee-onetime-repeat');
 IF result->>'existing' IS DISTINCT FROM '3' OR result->>'created' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'one-time duplicate: %',result; END IF;
 result:=platform.basic_fee_demands(sid,'fee-generate',jsonb_build_object('scheduleId',schedule_id,'month',old_month),'fee-old-month-block');
 IF result->>'reason' IS DISTINCT FROM 'opening-period-required' THEN RAISE EXCEPTION 'historical income blocked: %',result; END IF;
 request:=jsonb_build_object('scheduleId',schedule_id,'studentId',target_student,'month',old_month,'originalDueDate',old_due,'reference','QA reviewed old due list row 001','amountMinor','25000');
 result:=platform.basic_fee_demands(sid,'fee-opening',request,'fee-opening-old-due');
 IF result->>'created' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'opening draft: %',result; END IF;
 old_invoice:=(result->'invoiceIds'->>0)::uuid;
 result:=platform.basic_fee_demands(sid,'fee-opening',request,'fee-opening-old-due-retry');
 IF result->>'existing' IS DISTINCT FROM '1' OR result->>'created' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'opening dedupe: %',result; END IF;
 result:=platform.basic_fee_demands(sid,'fee-opening',request||'{"amountMinor":"26000"}','fee-opening-conflicting-amount');
 IF result->>'reason' IS DISTINCT FROM 'basic-fee-opening-conflict' THEN RAISE EXCEPTION 'opening amount conflict: %',result; END IF;
 result:=platform.basic_fee_demands(approver,'fee-post',jsonb_build_object('invoiceId',old_invoice),'fee-opening-post');
 IF result->>'status' IS DISTINCT FROM 'posted' THEN RAISE EXCEPTION 'opening post: %',result; END IF;
 result:=platform.basic_cash_counter(sid,'list','{"search":"QA-001"}','');
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(result->'invoices') q WHERE q->>'invoiceId'=old_invoice::text AND q->>'balanceMinor'='25000') THEN RAISE EXCEPTION 'opening collectible: %',result; END IF;
END $test$;
RESET ROLE;
DO $test$
BEGIN
 IF (SELECT count(*) FROM billing.invoice WHERE idempotency_key LIKE 'basic-fee:%')<>7 THEN RAISE EXCEPTION 'invoice count'; END IF;
 IF (SELECT count(*) FROM billing.fee_assignment a JOIN billing.fee_schedule s USING(tenant_id,legal_entity_id,fee_schedule_id) WHERE s.basic_section_id='96000000-0000-4000-8000-000000000015')<>6 THEN RAISE EXCEPTION 'assignment count'; END IF;
 IF (SELECT count(*) FROM billing.invoice WHERE idempotency_key LIKE 'basic-fee:%' AND status='partially-paid' AND balance_minor=60000)<>1 THEN RAISE EXCEPTION 'generated balance'; END IF;
 IF (SELECT sum(CASE side WHEN 'debit' THEN amount_minor ELSE -amount_minor END) FROM ledger.journal_line WHERE account_id='97000000-0000-4000-8000-000000000005')<>105000 THEN RAISE EXCEPTION 'receivable ledger'; END IF;
 IF (SELECT sum(CASE side WHEN 'debit' THEN amount_minor ELSE -amount_minor END) FROM ledger.journal_line WHERE account_id='97000000-0000-4000-8000-000000000003')<>120000 THEN RAISE EXCEPTION 'cash ledger'; END IF;
 IF (SELECT sum(amount_minor) FROM ledger.journal_line WHERE account_id='98000000-0000-4000-8000-000000000002' AND side='credit')<>25000 THEN RAISE EXCEPTION 'opening equity ledger'; END IF;
 IF (SELECT sum(amount_minor) FROM ledger.journal_line WHERE account_id='97000000-0000-4000-8000-000000000006' AND side='credit')<>200000 THEN RAISE EXCEPTION 'opening incorrectly recognized as income'; END IF;
 IF (SELECT count(*) FROM audit.audit_event WHERE action='finance.fee.post')<>2 THEN RAISE EXCEPTION 'posting audit'; END IF;
END $test$;
SELECT 'Class monthly/one-time/opening demands, canonical reuse, dedupe, independent posting, generated invoice cash and equity/ledger parity PASS' AS result;
