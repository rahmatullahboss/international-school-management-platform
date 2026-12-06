\set ON_ERROR_STOP on
BEGIN;
INSERT INTO iam.role_permission(tenant_id,role_id,permission_key) VALUES
('99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000005','billing.expense.approve'),
('99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000005','billing.expense.write') ON CONFLICT DO NOTHING;
INSERT INTO iam.role_permission(tenant_id,role_id,permission_key)
SELECT '99300000-0000-4000-8000-000000000001'::uuid,'99300000-0000-4000-8000-000000000015'::uuid,perm FROM unnest(ARRAY['billing.expense.write','cashier.session.open','cashier.session.close']) perm ON CONFLICT DO NOTHING;
SET ROLE app_production_runtime;
DO $test$
DECLARE admin uuid:='99300000-0000-4000-8000-000000000008'; writer uuid:='99300000-0000-4000-8000-000000000020'; low uuid:='99300000-0000-4000-8000-000000000009'; r jsonb; req jsonb; aid text; jid text; rejected text; cashier text; paid jsonb; report_month text; today date; day date; daily jsonb; monthly jsonb; income numeric:=0; expenses numeric:=0;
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
  today:=(r->>'date')::date;
  report_month:=to_char(today,'YYYY-MM');
  monthly:=platform.basic_expenses(writer,'monthly',jsonb_build_object('month',report_month),'');
  IF monthly->>'ok' IS DISTINCT FROM 'true' OR jsonb_array_length(monthly->'months')<>6 OR monthly->'months'->5->>'month' IS DISTINCT FROM report_month THEN RAISE EXCEPTION 'monthly shape %',monthly; END IF;
  FOR day IN SELECT generate_series(date_trunc('month',today::timestamp)::date,today,interval '1 day')::date LOOP
    daily:=platform.basic_expenses(writer,'list',jsonb_build_object('date',day),'');
    IF daily->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'daily read %',daily;END IF;
    income:=income+(daily->'totals'->>'incomeMinor')::numeric;
    expenses:=expenses+(daily->'totals'->>'expenseMinor')::numeric;
  END LOOP;
  IF monthly->'months'->5->>'incomeMinor' IS DISTINCT FROM income::text OR monthly->'months'->5->>'expenseMinor' IS DISTINCT FROM expenses::text OR expenses<>30000 THEN RAISE EXCEPTION 'monthly parity % % %',monthly,income,expenses;END IF;
  r:=platform.basic_expenses(low,'monthly',jsonb_build_object('month',report_month),''); IF r IS DISTINCT FROM monthly THEN RAISE EXCEPTION 'monthly authorized AAL1 read parity %',r; END IF;
  r:=platform.basic_expenses('ffffffff-ffff-ffff-ffff-ffffffffffff','monthly',jsonb_build_object('month',report_month),''); IF r->>'reason' IS DISTINCT FROM 'session-inactive' THEN RAISE EXCEPTION 'monthly anonymous session %',r; END IF;
  r:=platform.basic_expenses('96000000-0000-4000-8000-000000000001','monthly',jsonb_build_object('month',report_month),''); IF r->>'reason' IS DISTINCT FROM 'tenant-admin-required' THEN RAISE EXCEPTION 'monthly scope %',r; END IF;
  r:=platform.basic_expenses(writer,'monthly',jsonb_build_object('month',report_month,'tenantId','foreign'),''); IF r->>'reason' IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'monthly scope injection %',r; END IF;
  r:=platform.basic_expenses(writer,'monthly',jsonb_build_object('month',to_char(today+interval '1 month','YYYY-MM')),''); IF r->>'reason' IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'future month %',r; END IF;
  r:=platform.basic_expenses(writer,'monthly','{"month":"2026-13"}',''); IF r->>'reason' IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'invalid month %',r; END IF;
END $test$;
RESET ROLE;
-- Remove only fixture-tenant reporting grants, then prove the same active session fails closed.
DELETE FROM iam.role_permission WHERE tenant_id='99300000-0000-4000-8000-000000000001' AND permission_key IN ('billing.expense.write','billing.expense.approve','school.basic.finance.setup','hr.salary.write','hr.salary.approve');
SET ROLE app_production_runtime;
DO $test$ DECLARE r jsonb; BEGIN
  r:=platform.basic_expenses('99300000-0000-4000-8000-000000000009','monthly',jsonb_build_object('month',to_char(clock_timestamp() AT TIME ZONE 'Asia/Dhaka','YYYY-MM')),'');
  IF r->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'monthly permission after revocation %',r; END IF;
END $test$;
RESET ROLE;
ROLLBACK;
SELECT 'Monthly ledger parity, scope, permission, validation and posted-only totals PASS' AS result;
