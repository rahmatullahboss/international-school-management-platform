\set ON_ERROR_STOP on
-- Reuse the exact registered student from BASIC-01.
INSERT INTO iam.role_permission(tenant_id,role_id,permission_key)
SELECT '95000000-0000-4000-8000-000000000001','95200000-0000-4000-8000-000000000005',p
FROM unnest(ARRAY['billing.payment.verify','billing.allocation.write','cashier.session.open','cashier.session.close','billing.refund.request','billing.refund.settle','billing.refund.approve']) p ON CONFLICT DO NOTHING;
INSERT INTO iam.role_permission(tenant_id,role_id,permission_key)
VALUES('95000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000005','billing.refund.approve') ON CONFLICT DO NOTHING;
DO $session$
BEGIN
 IF NOT iam.register_browser_session('97000000-0000-4000-8000-000000000099','95000000-0000-4000-8000-000000000004','95000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000006','95000000-0000-4000-8000-000000000003','cash-reviewer-qa',ARRAY['95000000-0000-4000-8000-000000000005'::uuid],'aal2',clock_timestamp(),clock_timestamp()+interval '10 minutes') THEN RAISE EXCEPTION 'approval session fixture failed'; END IF;
END $session$;
INSERT INTO ledger.book(tenant_id,legal_entity_id,book_id,code,name,base_currency)
VALUES('95000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000002','97000000-0000-4000-8000-000000000001','BASIC','Basic V1 ledger','BDT');
INSERT INTO ledger.fiscal_period(tenant_id,legal_entity_id,book_id,fiscal_period_id,period_code,starts_on,ends_on)
VALUES('95000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000002','97000000-0000-4000-8000-000000000001','97000000-0000-4000-8000-000000000002','QA',current_date-5,current_date+5);
INSERT INTO ledger.account(tenant_id,legal_entity_id,book_id,account_id,account_code,account_name,account_type,natural_balance)
SELECT '95000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000002','97000000-0000-4000-8000-000000000001',id::uuid,code,name,kind,side
FROM (VALUES ('97000000-0000-4000-8000-000000000003','CASH','Cash','asset','debit'),
('97000000-0000-4000-8000-000000000004','UNAPPLIED','Unapplied cash','liability','credit'),
('97000000-0000-4000-8000-000000000005','AR','Receivables','asset','debit'),
('97000000-0000-4000-8000-000000000006','FEES','Fee income','income','credit')) x(id,code,name,kind,side);
INSERT INTO ledger.posting_rule_version(tenant_id,legal_entity_id,posting_rule_id,version,trigger_name,rule_document,effective_from,created_by)
VALUES('95000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000002','97000000-0000-4000-8000-000000000007',1,'basic.cash-counter',
'{"bookId":"97000000-0000-4000-8000-000000000001","cashAccountId":"97000000-0000-4000-8000-000000000003","unappliedCashAccountId":"97000000-0000-4000-8000-000000000004","receivableAccountId":"97000000-0000-4000-8000-000000000005"}',clock_timestamp()-interval '1 day','qa');
INSERT INTO billing.document_sequence(tenant_id,legal_entity_id,document_type,prefix) VALUES('95000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000002','receipt','QA-R-'),('95000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000002','refund','QA-REV-');
INSERT INTO billing.billing_account(tenant_id,legal_entity_id,billing_account_id,account_holder_ref,currency)
SELECT sp.tenant_id,'95000000-0000-4000-8000-000000000002','97000000-0000-4000-8000-000000000008',sp.person_id::text,'BDT'
FROM student_lifecycle.student_profile sp JOIN student_lifecycle.profile_identifier i ON i.tenant_id=sp.tenant_id AND i.profile_id=sp.student_profile_id WHERE i.identifier_value='QA-001';
SELECT set_config('app.tenant_id','95000000-0000-4000-8000-000000000001',false);
INSERT INTO ledger.journal_entry(tenant_id,legal_entity_id,book_id,fiscal_period_id,journal_entry_id,entry_date,description,source_document_type,source_document_id,correlation_id,idempotency_key,created_by)
VALUES('95000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000002','97000000-0000-4000-8000-000000000001','97000000-0000-4000-8000-000000000002','97000000-0000-4000-8000-000000000009',current_date,'QA fee demand','invoice','97000000-0000-4000-8000-000000000010','qa-fee','qa-fee','qa');
INSERT INTO ledger.journal_line(tenant_id,legal_entity_id,journal_entry_id,line_number,account_id,side,amount_minor,currency)
VALUES('95000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000002','97000000-0000-4000-8000-000000000009',1,'97000000-0000-4000-8000-000000000005','debit',100000,'BDT'),
('95000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000002','97000000-0000-4000-8000-000000000009',2,'97000000-0000-4000-8000-000000000006','credit',100000,'BDT');
SELECT (ledger.post_journal_entry('97000000-0000-4000-8000-000000000009','qa-reviewer')).status;
INSERT INTO billing.invoice(tenant_id,legal_entity_id,invoice_id,billing_account_id,invoice_number,issue_date,due_date,currency,status,subtotal_minor,total_minor,balance_minor,created_by,posted_by,posted_at,journal_entry_id,idempotency_key)
VALUES('95000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000002','97000000-0000-4000-8000-000000000010','97000000-0000-4000-8000-000000000008','QA-I-001',current_date-1,current_date,'BDT','posted',100000,100000,100000,'qa','qa-reviewer',clock_timestamp(),'97000000-0000-4000-8000-000000000009','qa-invoice');
RESET app.tenant_id;
SET ROLE app_production_runtime;
DO $test$
DECLARE sid uuid:='96000000-0000-4000-8000-000000000002'; denied uuid:='96000000-0000-4000-8000-000000000001'; result jsonb; payload jsonb; cash_id uuid; first_payment uuid; second_payment uuid; ref_id uuid; receipt text; approver uuid:='97000000-0000-4000-8000-000000000099';
BEGIN
 result:=platform.basic_cash_counter(denied,'list','{}','');
 IF result->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'denied: %',result; END IF;
 result:=platform.basic_cash_counter(sid,'list','{"search":"QA-001"}','');
 IF result->>'ok' IS DISTINCT FROM 'true' OR jsonb_array_length(result->'invoices')<>1 THEN RAISE EXCEPTION 'student lookup: %',result; END IF;
 result:=platform.basic_cash_counter(sid,'open','{"amountMinor":"0"}','cash-qa-open-1');
 IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'open: %',result; END IF;
 cash_id:=(result->>'cashierSessionId')::uuid;
 payload:=jsonb_build_object('invoiceId','97000000-0000-4000-8000-000000000010','cashierSessionId',cash_id,'amountMinor','40000');
 result:=platform.basic_cash_counter(sid,'collect',payload,'cash-qa-pay-1');
 IF result->>'ok' IS DISTINCT FROM 'true' OR result->>'balanceMinor' IS DISTINCT FROM '60000' THEN RAISE EXCEPTION 'partial payment: %',result; END IF;
 first_payment:=(result->>'paymentId')::uuid; receipt:=result->>'receiptNumber';
 result:=platform.basic_cash_counter(sid,'collect',payload,'cash-qa-pay-1');
 IF result->>'replayed' IS DISTINCT FROM 'true' OR result->>'receiptNumber' IS DISTINCT FROM receipt THEN RAISE EXCEPTION 'replay: %',result; END IF;
 result:=platform.basic_cash_counter(sid,'collect',payload||'{"amountMinor":"100"}','cash-qa-pay-1');
 IF result->>'reason' IS DISTINCT FROM 'conflict' THEN RAISE EXCEPTION 'changed replay: %',result; END IF;
 result:=platform.basic_cash_counter(sid,'receipt',jsonb_build_object('paymentId',first_payment),'');
 IF result->>'receiptNumber' IS DISTINCT FROM receipt OR result->>'amountMinor' IS DISTINCT FROM '40000' THEN RAISE EXCEPTION 'reprint: %',result; END IF;
 result:=platform.basic_cash_counter(sid,'collect',payload||'{"amountMinor":"60001"}','cash-qa-over-1');
 IF result->>'reason' IS DISTINCT FROM 'balance-conflict' THEN RAISE EXCEPTION 'overpayment: %',result; END IF;
 result:=platform.basic_cash_counter(sid,'collect',payload||'{"amountMinor":"60000"}','cash-qa-pay-2');
 IF result->>'balanceMinor' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'full settlement: %',result; END IF;
 second_payment:=(result->>'paymentId')::uuid;
 result:=platform.basic_cash_counter(sid,'reverse-request',jsonb_build_object('paymentId',second_payment,'reason','Incorrect cash receipt'),'cash-qa-reverse-request');
 IF result->>'status' IS DISTINCT FROM 'pending-approval' THEN RAISE EXCEPTION 'request: %',result; END IF;
 ref_id:=(result->>'refundId')::uuid;
 result:=platform.basic_cash_counter(sid,'reverse-settle',jsonb_build_object('refundId',ref_id,'confirmedCashReturn',true),'cash-qa-premature-settle');
 IF result->>'reason' IS DISTINCT FROM 'independent-approval-required' THEN RAISE EXCEPTION 'unapproved return: %',result; END IF;
 result:=platform.basic_cash_counter(sid,'reverse-approve',jsonb_build_object('refundId',ref_id),'cash-qa-self-approve');
 IF result->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'AAL1 approval: %',result; END IF;
 result:=platform.basic_cash_counter(approver,'reverse-approve',jsonb_build_object('refundId',ref_id),'cash-qa-approve');
 IF result->>'status' IS DISTINCT FROM 'approved' THEN RAISE EXCEPTION 'independent approval: %',result; END IF;
 result:=platform.basic_cash_counter(sid,'reverse-settle',jsonb_build_object('refundId',ref_id,'confirmedCashReturn',true),'cash-qa-reverse-settle');
 IF result->>'status' IS DISTINCT FROM 'settled' OR result->>'balanceMinor' IS DISTINCT FROM '60000' THEN RAISE EXCEPTION 'reverse: %',result; END IF;
 result:=platform.basic_cash_counter(sid,'reverse-settle',jsonb_build_object('refundId',ref_id,'confirmedCashReturn',true),'cash-qa-reverse-settle');
 IF result->>'replayed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'reverse replay: %',result; END IF;
 result:=platform.basic_cash_counter(sid,'receipt',jsonb_build_object('paymentId',second_payment),'');
 IF result->>'status' IS DISTINCT FROM 'reversed' THEN RAISE EXCEPTION 'reversed receipt print: %',result; END IF;
 result:=platform.basic_cash_counter(sid,'close',jsonb_build_object('cashierSessionId',cash_id,'amountMinor','40000'),'cash-qa-close-1');
 IF result->>'varianceMinor' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'day close: %',result; END IF;
END $test$;
RESET ROLE;
DO $test$
BEGIN
 IF (SELECT count(*) FROM billing.payment_record WHERE provider='cash-counter')<>2 THEN RAISE EXCEPTION 'duplicate payments'; END IF;
 IF (SELECT sum(amount_minor) FROM billing.payment_record WHERE provider='cash-counter')<>100000 THEN RAISE EXCEPTION 'payment amount'; END IF;
 IF (SELECT balance_minor FROM billing.invoice WHERE invoice_id='97000000-0000-4000-8000-000000000010')<>60000 THEN RAISE EXCEPTION 'invoice balance'; END IF;
 IF (SELECT count(*) FROM billing.payment_allocation a JOIN billing.payment_record p USING(tenant_id,legal_entity_id,payment_id) WHERE p.provider='cash-counter')<>2 THEN RAISE EXCEPTION 'allocation count'; END IF;
 IF (SELECT sum(CASE side WHEN 'debit' THEN amount_minor ELSE -amount_minor END) FROM ledger.journal_line WHERE account_id='97000000-0000-4000-8000-000000000003')<>40000 THEN RAISE EXCEPTION 'cash ledger'; END IF;
 IF (SELECT sum(CASE side WHEN 'debit' THEN amount_minor ELSE -amount_minor END) FROM ledger.journal_line WHERE account_id='97000000-0000-4000-8000-000000000005')<>60000 THEN RAISE EXCEPTION 'AR ledger'; END IF;
 IF (SELECT sum(CASE side WHEN 'debit' THEN amount_minor ELSE -amount_minor END) FROM ledger.journal_line WHERE account_id='97000000-0000-4000-8000-000000000004')<>0 THEN RAISE EXCEPTION 'unapplied ledger'; END IF;
 IF (SELECT count(*) FROM ledger.journal_entry WHERE reversal_of IS NOT NULL AND source_document_type IN ('payment-allocation-reversal','payment-reversal'))<>2 THEN RAISE EXCEPTION 'reversal journal chain'; END IF;
 IF (SELECT count(*) FROM billing.refund WHERE status='settled' AND requested_by<>approved_by)<>1 THEN RAISE EXCEPTION 'refund approval'; END IF;
 IF (SELECT count(*) FROM audit.audit_event WHERE action='finance.cash.collect')<>2 THEN RAISE EXCEPTION 'audit count'; END IF;
END $test$;
SELECT 'Cash counter partial/full settlement, replay, reprint, independent reversal, ledger parity, close and permission PASS' AS result;
