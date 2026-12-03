\set ON_ERROR_STOP on
BEGIN;
INSERT INTO iam.role_permission(tenant_id,role_id,permission_key) VALUES
('99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000005','billing.expense.approve'),
('99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000015','billing.expense.write'),
('99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000015','cashier.session.open') ON CONFLICT DO NOTHING;
SET ROLE app_production_runtime;
DO $test$
DECLARE admin uuid:='99300000-0000-4000-8000-000000000008'; writer uuid:='99300000-0000-4000-8000-000000000020'; r jsonb; aid text; jid text; cancelled text; cs text; req jsonb; settle jsonb;
BEGIN
 r:=platform.basic_expenses(admin,'account','{"code":"CORRECTION","name":"School supplies"}','expense-correct-account');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'account %',r;END IF;aid:=r->>'id';
 req:=jsonb_build_object('accountId',aid,'amountMinor','30000','description','QA purchase');
 r:=platform.basic_expenses(writer,'request',req,'expense-correct-cancel-request');cancelled:=r->>'id';
 r:=platform.basic_expenses(admin,'review',jsonb_build_object('expenseId',cancelled,'decision','approve','reason','Verified purchase'),'expense-correct-cancel-review');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'review %',r;END IF;
 r:=platform.basic_expenses(admin,'cancel',jsonb_build_object('expenseId',cancelled,'reason','Supplier cancelled order'),'expense-correct-cancel');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'cancel %',r;END IF;
 r:=platform.basic_cash_counter(writer,'open','{"amountMinor":"80000"}','expense-correct-cashier');cs:=r->>'cashierSessionId';
 r:=platform.basic_expenses(writer,'pay',jsonb_build_object('expenseId',cancelled,'cashierSessionId',cs,'confirmedCashPaid',true),'expense-correct-cancel-pay');IF r->>'reason' IS DISTINCT FROM 'conflict' THEN RAISE EXCEPTION 'cancelled pay %',r;END IF;
 r:=platform.basic_expenses(writer,'request',req,'expense-correct-request');jid:=r->>'id';
 r:=platform.basic_expenses(admin,'review',jsonb_build_object('expenseId',jid,'decision','approve','reason','Verified purchase'),'expense-correct-review');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'review %',r;END IF;
 r:=platform.basic_expenses(writer,'pay',jsonb_build_object('expenseId',jid,'cashierSessionId',cs,'confirmedCashPaid',true),'expense-correct-pay');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'pay %',r;END IF;
 settle:=jsonb_build_object('expenseId',jid,'cashierSessionId',cs,'confirmedCashReturned',true);
 r:=platform.basic_expenses(writer,'reverse-settle',settle,'expense-correct-no-approval');IF r->>'reason' IS DISTINCT FROM 'independent-approval-required' THEN RAISE EXCEPTION 'no approval %',r;END IF;
 r:=platform.basic_expenses(writer,'reverse-request',jsonb_build_object('expenseId',jid,'reason','Supplier returned cash'),'expense-correct-reverse-request');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'reverse request %',r;END IF;
 r:=platform.basic_expenses(admin,'reverse-approve',jsonb_build_object('expenseId',jid),'expense-correct-reverse-approve');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'reverse approve %',r;END IF;
 r:=platform.basic_expenses(writer,'reverse-settle',settle,'expense-correct-reverse-settle');IF r->>'ok' IS DISTINCT FROM 'true' OR r->>'reversalId' IS NULL THEN RAISE EXCEPTION 'reverse settle %',r;END IF;
 r:=platform.basic_expenses(writer,'reverse-settle',settle,'expense-correct-reverse-settle');IF r->>'replayed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'replay %',r;END IF;
 r:=platform.basic_expenses(writer,'reverse-settle',settle,'expense-correct-reverse-duplicate');IF r->>'reason' IS DISTINCT FROM 'conflict' THEN RAISE EXCEPTION 'duplicate %',r;END IF;
 r:=platform.basic_expenses(writer,'list','{}','');IF r->'totals'->>'expenseMinor'<>'0' OR r->'totals'->>'cashInMinor'<>'30000' OR r->'totals'->>'cashOutMinor'<>'30000' OR r->'cashierSession'->>'expectedMinor'<>'80000' OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r->'expenses') x WHERE x->>'id'=jid AND x->>'state'='reversed') OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r->'expenses') x WHERE x->>'id'=cancelled AND x->>'state'='cancelled') THEN RAISE EXCEPTION 'parity %',r;END IF;
END $test$;
RESET ROLE;
DO $test$ BEGIN
 IF (SELECT count(*) FROM ledger.journal_entry WHERE tenant_id='99300000-0000-4000-8000-000000000001' AND status='posted' AND source_document_type IN('basic-expense','basic-expense-reversal'))<>2 THEN RAISE EXCEPTION 'original and reversal parity';END IF;
END $test$;
ROLLBACK;
SELECT 'Expense cancellation, independent reversal, actual cash return, duplicate guard and ledger parity PASS' AS result;
