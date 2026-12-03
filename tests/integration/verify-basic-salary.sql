\set ON_ERROR_STOP on
BEGIN;
INSERT INTO iam.role_permission(tenant_id,role_id,permission_key) VALUES
('99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000005','hr.salary.approve'),
('99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000005','billing.expense.approve'),
('99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000015','hr.salary.write'),
('99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000015','cashier.session.open')
ON CONFLICT DO NOTHING;
SET ROLE app_production_runtime;
DO $test$
DECLARE admin uuid:='99300000-0000-4000-8000-000000000008'; writer uuid:='99300000-0000-4000-8000-000000000020'; r jsonb; req jsonb; account_value text; staff_value text:='99300000-0000-4000-8000-000000000019'; month_value text; jid text; cs text; pay jsonb;
BEGIN
 r:=platform.basic_expenses(admin,'account','{"code":"SALARY","name":"Staff salaries"}','salary-account-001');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'account %',r;END IF;account_value:=r->>'id';
 r:=platform.basic_expenses(writer,'list','{}','');month_value:=left(r->>'date',7);IF r->>'salaryWrite'<>'true' OR r->>'canWrite'<>'false' OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r->'staff') x WHERE x->>'id'=staff_value) THEN RAISE EXCEPTION 'permissions %',r;END IF;
 req:=jsonb_build_object('accountId',account_value,'amountMinor','50000','description','QA monthly pay','staffId',staff_value,'month',month_value);
 r:=platform.basic_expenses(writer,'salary-request',req||'{"staffId":"99000000-0000-4000-8000-000000000006"}','salary-cross-scope');IF r->>'reason' IS DISTINCT FROM 'scope-not-found' THEN RAISE EXCEPTION 'foreign staff %',r;END IF;
 r:=platform.basic_expenses(writer,'salary-request',req,'salary-request-001');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'salary %',r;END IF;jid:=r->>'id';
 r:=platform.basic_expenses(writer,'salary-request',req,'salary-request-001');IF r->>'replayed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'replay %',r;END IF;
 r:=platform.basic_expenses(writer,'salary-request',req,'salary-request-duplicate');IF r->>'reason' IS DISTINCT FROM 'salary-month-conflict' THEN RAISE EXCEPTION 'month conflict %',r;END IF;
 r:=platform.basic_expenses(admin,'review',jsonb_build_object('expenseId',jid,'decision','approve','reason','Verified agreed pay'),'salary-approve-001');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'approve %',r;END IF;
 r:=platform.basic_cash_counter(writer,'open','{"amountMinor":"80000"}','salary-counter-open');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'cashier %',r;END IF;cs:=r->>'cashierSessionId';
 pay:=jsonb_build_object('expenseId',jid,'cashierSessionId',cs,'confirmedCashPaid',true);
 r:=platform.basic_expenses(writer,'pay',pay,'salary-pay-001');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'pay %',r;END IF;
 r:=platform.basic_expenses(writer,'pay',pay,'salary-pay-001');IF r->>'replayed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'pay replay %',r;END IF;
 r:=platform.basic_expenses(writer,'salary-request',req,'salary-paid-duplicate');IF r->>'reason' IS DISTINCT FROM 'salary-month-conflict' THEN RAISE EXCEPTION 'paid duplicate %',r;END IF;
 r:=platform.basic_expenses(writer,'list','{}','');IF r->'totals'->>'cashExpensesMinor'<>'50000' OR r->'totals'->>'expenseMinor'<>'50000' OR r->'cashierSession'->>'expectedMinor'<>'30000' OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r->'expenses') x WHERE x->>'id'=jid AND x->>'salary'='true' AND x->>'state'='paid') THEN RAISE EXCEPTION 'readback %',r;END IF;
END $test$;
RESET ROLE;
DO $test$ BEGIN
 IF (SELECT count(*) FROM ledger.journal_entry WHERE tenant_id='99300000-0000-4000-8000-000000000001' AND source_document_type='basic-salary' AND status='posted')<>1 THEN RAISE EXCEPTION 'salary posting parity';END IF;
END $test$;
ROLLBACK;
SELECT 'Monthly salary identity, duplicate prevention, scoped approval, cash payout and ledger parity PASS' AS result;
