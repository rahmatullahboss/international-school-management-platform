\set ON_ERROR_STOP on
-- S07 isolated *persisted* fixture. Never run outside the ephemeral BASIC harness.
-- The signed function makes a real canonical posted + partially collected invoice.
BEGIN;
SELECT set_config('basic.test_student', (SELECT profile_id::text FROM student_lifecycle.profile_identifier WHERE identifier_value='QA-001'), true);
SET LOCAL ROLE app_production_runtime;
DO $s07$
DECLARE
  sid constant uuid := '96000000-0000-4000-8000-000000000002';
  approver constant uuid := '97000000-0000-4000-8000-000000000099';
  student uuid;
  today date := (clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date;
  fee uuid;
  schedule uuid;
  invoice uuid;
  cashier uuid;
  pay uuid;
  r jsonb;
BEGIN
  student:=current_setting('basic.test_student')::uuid;
  r:=platform.basic_fee_demands(sid,'fee-item',
    jsonb_build_object(
      'code','S07-COLD-RESTORE-QA',
      'name','S07 reversible cold recovery fixture',
      'amountMinor','17500',
      'incomeAccountId','97000000-0000-4000-8000-000000000006'),
    's07-restore-fee-item');
  IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'S07 restore item: %',r; END IF;
  fee:=(r->>'id')::uuid;
  r:=platform.basic_fee_demands(sid,'fee-schedule',
    jsonb_build_object(
      'feeItemId',fee,
      'sectionId','96000000-0000-4000-8000-000000000015',
      'frequency','quarterly',
      'startsOn',today,
      'endsOn',NULL,
      'dueDays',4),
    's07-restore-fee-schedule');
  IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'S07 restore schedule: %',r; END IF;
  schedule:=(r->>'id')::uuid;
  r:=platform.basic_fee_demands(sid,'fee-generate',
    jsonb_build_object('scheduleId',schedule,'studentId',student,'occurrenceOn',today),
    's07-restore-fee-generate');
  IF r->>'created' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'S07 restore invoice: %',r; END IF;
  invoice:=(r->'invoiceIds'->>0)::uuid;
  r:=platform.basic_fee_demands(approver,'fee-post',
    jsonb_build_object('invoiceId',invoice),'s07-restore-fee-post');
  IF r->>'status' IS DISTINCT FROM 'posted' THEN RAISE EXCEPTION 'S07 restore posting: %',r; END IF;
  r:=platform.basic_cash_counter(sid,'list','{"search":"QA-001"}','');
  cashier:=(r->'cashierSession'->>'id')::uuid;
  IF cashier IS NULL THEN RAISE EXCEPTION 'S07 restore cashier session missing: %',r; END IF;
  r:=platform.basic_cash_counter(sid,'collect',
    jsonb_build_object('invoiceId',invoice,'cashierSessionId',cashier,'amountMinor','7500'),
    's07-restore-fee-cash');
  IF r->>'balanceMinor' IS DISTINCT FROM '10000' THEN RAISE EXCEPTION 'S07 restore collection: %',r; END IF;
  pay:=(r->>'paymentId')::uuid;
  IF pay IS NULL THEN RAISE EXCEPTION 'S07 restore payment identity missing: %',r; END IF;
END;
$s07$;
COMMIT;
\echo 'S07 quarterly persisted synthetic invoice, independent journal and cash allocation PASS'
