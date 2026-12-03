\set ON_ERROR_STOP on
BEGIN;
INSERT INTO iam.role_permission(tenant_id,role_id,permission_key) VALUES
('99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000005','billing.expense.approve'),
('99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000005','billing.expense.write') ON CONFLICT DO NOTHING;
INSERT INTO iam.role_permission(tenant_id,role_id,permission_key)
SELECT '99300000-0000-4000-8000-000000000001'::uuid,'99300000-0000-4000-8000-000000000015'::uuid,perm FROM unnest(ARRAY['billing.expense.write','cashier.session.open','cashier.session.close']) perm ON CONFLICT DO NOTHING;
SET ROLE app_production_runtime;
DO $test$
DECLARE admin uuid:='99300000-0000-4000-8000-000000000008'; writer uuid:='99300000-0000-4000-8000-000000000020'; low uuid:='99300000-0000-4000-8000-000000000009'; r jsonb; req jsonb; aid text; jid text; rejected text; cashier text; paid jsonb;
BEGIN
 r:=platform.basic_expenses('96000000-0000-4000-8000-000000000001','list','{}','');IF r->>'reason' IS DISTINCT FROM 'tenant-admin-required' THEN RAISE EXCEPTION 'scope %',r;END IF;
 r:=platform.basic_expenses(writer,'account','{"code":"OFFICE","name":"Office supplies"}','expense-unauthorized');IF r->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'account denial %',r;END IF;
 r:=platform.basic_expenses(admin,'account','{"code":"OFFICE","name":"Office supplies"}','expense-account-001');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'account %',r;END IF;aid:=r->>'id';
 r:=platform.basic_expenses(admin,'account','{"code":"OFFICE","name":"Office supplies"}','expense-account-001');IF r->>'replayed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'account replay %',r;END IF;
 req:=jsonb_build_object('accountId',aid,'amountMinor','30000','description','QA stationery');
 r:=platform.basic_expenses(writer,'request',req,'expense-request-001');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'request %',r;END IF;jid:=r->>'id';
 r:=platform.basic_expenses(writer,'request',req,'expense-request-001');IF r->>'replayed' IS DISTINCT FROM 'true' OR r->>'id'<>jid THEN RAISE EXCEPTION 'request replay %',r;END IF;
 r:=platform.basic_expenses(writer,'list','{}','');IF r->'totals'->>'expenseMinor'<>'0' OR r->'totals'->>'cashOutMinor'<>'0' THEN RAISE EXCEPTION 'draft counted %',r;END IF;
 r:=platform.basic_cash_counter(writer,'open','{"amountMinor":"100000"}','expense-cashier-open');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'open %',r;END IF;cashier:=r->>'cashierSessionId';
 paid:=jsonb_build_object('expenseId',jid,'cashierSessionId',cashier,'confirmedCashPaid',true);
 r:=platform.basic_expenses(writer,'pay',paid,'expense-no-approval');IF r->>'reason' IS DISTINCT FROM 'independent-approval-required' THEN RAISE EXCEPTION 'approval guard %',r;END IF;
 req:=jsonb_build_object('expenseId',jid,'decision','approve','reason','Verified stationery');
 r:=platform.basic_expenses(low,'review',req,'expense-low-approve');IF r->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'low %',r;END IF;
 r:=platform.basic_expenses(admin,'review',req,'expense-approve-001');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'review %',r;END IF;
 r:=platform.basic_expenses(writer,'list','{}','');IF r->'totals'->>'expenseMinor'<>'0' OR r->'cashierSession'->>'expectedMinor'<>'100000' THEN RAISE EXCEPTION 'approval counted %',r;END IF;
 r:=platform.basic_expenses(admin,'pay',paid,'expense-wrong-payer');IF r->>'reason' IS DISTINCT FROM 'independent-approval-required' THEN RAISE EXCEPTION 'wrong payer %',r;END IF;
 r:=platform.basic_expenses(writer,'pay',paid,'expense-pay-001');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'pay %',r;END IF;
 r:=platform.basic_expenses(writer,'pay',paid,'expense-pay-001');IF r->>'replayed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'pay replay %',r;END IF;
 r:=platform.basic_expenses(writer,'pay',paid,'expense-pay-duplicate');IF r->>'reason' IS DISTINCT FROM 'conflict' THEN RAISE EXCEPTION 'duplicate %',r;END IF;
 r:=platform.basic_expenses(writer,'list','{}','');IF r->'totals'->>'expenseMinor'<>'30000' OR r->'totals'->>'cashExpensesMinor'<>'30000' OR r->'totals'->>'cashOutMinor'<>'30000' OR r->'totals'->>'incomeMinor'<>'0' OR r->'cashierSession'->>'expectedMinor'<>'70000' THEN RAISE EXCEPTION 'totals %',r;END IF;
 r:=platform.basic_expenses(admin,'request',jsonb_build_object('accountId',aid,'amountMinor','1000','description','QA self review'),'expense-self-request');rejected:=r->>'id';IF rejected IS NULL THEN RAISE EXCEPTION 'self request %',r;END IF;
 r:=platform.basic_expenses(admin,'review',jsonb_build_object('expenseId',rejected,'decision','approve','reason','Not independent'),'expense-self-review');IF r->>'reason' IS DISTINCT FROM 'independent-approval-required' THEN RAISE EXCEPTION 'self approval %',r;END IF;
 r:=platform.basic_expenses(writer,'request',jsonb_build_object('accountId',aid,'amountMinor','90000','description','QA excessive'),'expense-large-request');jid:=r->>'id';
 r:=platform.basic_expenses(admin,'review',jsonb_build_object('expenseId',jid,'decision','approve','reason','Verified cost'),'expense-large-review');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'review %',r;END IF;
 r:=platform.basic_expenses(writer,'pay',jsonb_build_object('expenseId',jid,'cashierSessionId',cashier,'confirmedCashPaid',true),'expense-large-pay');IF r->>'reason' IS DISTINCT FROM 'balance-conflict' THEN RAISE EXCEPTION 'insufficient %',r;END IF;
 r:=platform.basic_expenses(writer,'request',jsonb_build_object('accountId',aid,'amountMinor','5000','description','QA rejected'),'expense-reject-request');jid:=r->>'id';
 r:=platform.basic_expenses(admin,'review',jsonb_build_object('expenseId',jid,'decision','reject','reason','Not necessary'),'expense-reject-review');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'reject %',r;END IF;
 r:=platform.basic_expenses(writer,'pay',jsonb_build_object('expenseId',jid,'cashierSessionId',cashier,'confirmedCashPaid',true),'expense-reject-pay');IF r->>'reason' IS DISTINCT FROM 'independent-approval-required' THEN RAISE EXCEPTION 'rejected paid %',r;END IF;
 r:=platform.basic_cash_counter(writer,'close',jsonb_build_object('cashierSessionId',cashier,'amountMinor','70000'),'expense-cashier-close');IF r->>'ok' IS DISTINCT FROM 'true' OR r->>'varianceMinor'<>'0' THEN RAISE EXCEPTION 'close %',r;END IF;
END $test$;
RESET ROLE;
DO $test$ BEGIN
 IF (SELECT count(*) FROM ledger.journal_entry WHERE tenant_id='99300000-0000-4000-8000-000000000001' AND source_document_type='basic-expense' AND status='posted')<>1 THEN RAISE EXCEPTION 'posting parity';END IF;
 IF (SELECT sum(CASE WHEN l.side='debit' THEN l.amount_minor ELSE -l.amount_minor END) FROM ledger.journal_line l JOIN ledger.journal_entry j USING(tenant_id,legal_entity_id,journal_entry_id) WHERE j.tenant_id='99300000-0000-4000-8000-000000000001' AND j.source_document_type='basic-expense' AND j.status='posted')<>0 THEN RAISE EXCEPTION 'unbalanced expense';END IF;
 IF has_table_privilege('app_production_runtime','ledger.journal_entry','UPDATE') THEN RAISE EXCEPTION 'direct runtime update';END IF;
END $test$;
ROLLBACK;
SELECT 'Canonical expense, independent approval, confirmed cash payout, idempotency, rejection, insufficient cash and daily totals PASS' AS result;
