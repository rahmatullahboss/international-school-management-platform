\set ON_ERROR_STOP on
BEGIN;
SET ROLE app_production_runtime;
DO $test$
DECLARE admin uuid:='99300000-0000-4000-8000-000000000008'; low uuid:='99300000-0000-4000-8000-000000000009'; r jsonb; req jsonb; old_end date; previous text; fresh text;
BEGIN
 r:=platform.basic_finance_setup(admin,'list','{}','');previous:=r->'lastPeriod'->>'id';old_end:=(r->'lastPeriod'->>'endsOn')::date;
 req:=jsonb_build_object('expectedLastPeriodId',previous,'endsOn',old_end+365,'reason','Approved next fiscal period');
 r:=platform.basic_finance_setup(low,'extend-period',req,'period-low');IF r->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'low %',r;END IF;
 r:=platform.basic_finance_setup(admin,'extend-period',req||jsonb_build_object('endsOn',old_end),'period-overlap');IF r->>'reason' IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'invalid end %',r;END IF;
 r:=platform.basic_finance_setup(admin,'extend-period',req,'period-create-001');IF r->>'ok' IS DISTINCT FROM 'true' OR r->>'startsOn'<>(old_end+1)::text THEN RAISE EXCEPTION 'create %',r;END IF;fresh:=r->>'id';
 r:=platform.basic_finance_setup(admin,'extend-period',req,'period-create-001');IF r->>'replayed' IS DISTINCT FROM 'true' OR r->>'id'<>fresh THEN RAISE EXCEPTION 'replay %',r;END IF;
 r:=platform.basic_finance_setup(admin,'extend-period',req,'period-stale');IF r->>'reason' IS DISTINCT FROM 'revision-conflict' THEN RAISE EXCEPTION 'stale %',r;END IF;
 r:=platform.basic_finance_setup(admin,'list','{}','');IF r->'lastPeriod'->>'id'<>fresh OR r->>'ready'<>'true' THEN RAISE EXCEPTION 'readback %',r;END IF;
END $test$;
RESET ROLE;
DO $test$ BEGIN
 IF (SELECT count(*) FROM ledger.fiscal_period WHERE tenant_id='99300000-0000-4000-8000-000000000001')<>2 OR (SELECT count(*) FROM ledger.journal_entry WHERE tenant_id='99300000-0000-4000-8000-000000000001')<>0 THEN RAISE EXCEPTION 'period parity';END IF;
END $test$;
ROLLBACK;
SELECT 'Fiscal period continuation, no overlap or invented journal, AAL2 and replay PASS' AS result;
