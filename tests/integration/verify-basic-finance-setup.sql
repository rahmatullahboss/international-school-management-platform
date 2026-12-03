\set ON_ERROR_STOP on
INSERT INTO iam.role_permission(tenant_id,role_id,permission_key) VALUES
('99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000005','school.basic.finance.setup'),
('95000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000005','school.basic.finance.setup');
SET ROLE app_production_runtime;
DO $test$
DECLARE admin uuid:='99300000-0000-4000-8000-000000000008'; low uuid:='99300000-0000-4000-8000-000000000009'; office uuid:='96000000-0000-4000-8000-000000000001'; multi uuid:='97000000-0000-4000-8000-000000000099'; r jsonb; req jsonb; book text; today date:=(clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date;
BEGIN
 r:=platform.basic_finance_setup(admin,'list','{}','');IF r->>'empty' IS DISTINCT FROM 'true' OR r->>'eligible' IS DISTINCT FROM 'true' OR r->>'ready' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'initial: %',r; END IF;
 req:=jsonb_build_object('startsOn',date_trunc('year',today)::date,'endsOn',(date_trunc('year',today)+interval '1 year - 1 day')::date,'openingCutover',date_trunc('month',today)::date,'invoicePrefix','INV-','receiptPrefix','RC-','refundPrefix','RF-');
 r:=platform.basic_finance_setup(low,'bootstrap',req,'fin-setup-low');IF r->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'low: %',r;END IF;
 r:=platform.basic_finance_setup(office,'bootstrap',req,'fin-setup-office');IF r->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'office: %',r;END IF;
 r:=platform.basic_finance_setup(multi,'bootstrap',req,'fin-setup-multi');IF r->>'reason' NOT IN('tenant-admin-required','existing-finance-review') THEN RAISE EXCEPTION 'existing/multi: %',r;END IF;
 r:=platform.basic_finance_setup(admin,'bootstrap',req||'{"refundPrefix":"RC-"}','fin-setup-invalid');IF r->>'reason' IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'prefix: %',r;END IF;
 r:=platform.basic_finance_setup(admin,'bootstrap',req,'fin-setup-001');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'create: %',r;END IF;book:=r->>'bookId';
 r:=platform.basic_finance_setup(admin,'bootstrap',req,'fin-setup-001');IF r->>'replayed' IS DISTINCT FROM 'true' OR r->>'bookId'<>book THEN RAISE EXCEPTION 'replay';END IF;
 r:=platform.basic_finance_setup(admin,'bootstrap',req,'fin-setup-002');IF r->>'reason' IS DISTINCT FROM 'existing-finance-review' THEN RAISE EXCEPTION 'overwrite: %',r;END IF;
 r:=platform.basic_finance_setup(admin,'list','{}','');IF r->>'ready' IS DISTINCT FROM 'true' OR r->>'empty' IS DISTINCT FROM 'false' OR r->>'openingCutover' IS DISTINCT FROM date_trunc('month',today)::date::text THEN RAISE EXCEPTION 'ready: %',r;END IF;
END $test$;
RESET ROLE;
DO $test$ DECLARE t uuid:='99300000-0000-4000-8000-000000000001';BEGIN
 IF (SELECT count(*) FROM ledger.book WHERE tenant_id=t)<>1 OR (SELECT count(*) FROM ledger.account WHERE tenant_id=t)<>5 OR (SELECT count(*) FROM ledger.fiscal_period WHERE tenant_id=t)<>1 OR (SELECT count(*) FROM billing.document_sequence WHERE tenant_id=t)<>3 OR (SELECT count(*) FROM ledger.journal_entry WHERE tenant_id=t)<>0 THEN RAISE EXCEPTION 'bootstrap created wrong financial state';END IF;
END $test$;
SELECT 'Explicit school finance bootstrap, BDT ledger, opening policy, numbering, no invented balances, replay and permission PASS' AS result;
