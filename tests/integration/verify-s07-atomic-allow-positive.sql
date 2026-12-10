\set ON_ERROR_STOP on
-- Synthetic independent review record is inserted by privileged disposable DBA,
-- NOT by the signed runtime. No real user identity attestation is implied.
BEGIN;
INSERT INTO platform.s07_tenant_release_event
 (tenant_id,event_token,decision,proposal_sha256,operator_key,reviewer_key,reason)
 VALUES(
 '95000000-0000-4000-8000-000000000001',
 's07-qa-atomic-allow-003','allow',
 '310495a90c8b5a9689539e222801e3a301e96af07de8428003fb6574c4114157',
 'qa-release-operator','qa-independent-reviewer',
 'Synthetic offline acceptance for isolated signed fee QA'
);
SELECT set_config('basic.s07_test_student',
  (SELECT profile_id::text FROM student_lifecycle.profile_identifier
    WHERE identifier_value='QA-001'),true);
SET LOCAL ROLE app_production_runtime;
DO $qa$
DECLARE
 sid constant uuid:='96000000-0000-4000-8000-000000000002';
 approver constant uuid:='97000000-0000-4000-8000-000000000099';
 pupil uuid:=current_setting('basic.s07_test_student')::uuid;
 today date:=(clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date;
 frequency text;
 result jsonb;
 fee uuid; schedule uuid; invoice uuid; cashier uuid;
BEGIN
 FOREACH frequency IN ARRAY ARRAY['weekly','quarterly','annually'] LOOP
  result:=platform.basic_fee_demands(sid,'fee-item',jsonb_build_object(
    'code','S07-GUARD-'||upper(frequency),
    'name','S07-03 synthetic '||frequency||' protected fee',
    'amountMinor','17500',
    'incomeAccountId','97000000-0000-4000-8000-000000000006'
  ),'s07-atomic-item-'||frequency);
  IF result->>'ok' IS DISTINCT FROM 'true' THEN
   RAISE EXCEPTION 'S07 fee item %: %',frequency,result; END IF;
  fee:=(result->>'id')::uuid;

  result:=platform.basic_fee_demands(sid,'fee-schedule',jsonb_build_object(
    'feeItemId',fee,
    'sectionId','96000000-0000-4000-8000-000000000015',
    'frequency',frequency,
    'startsOn',today,'endsOn',null,'dueDays',4
  ),'s07-atomic-schedule-'||frequency);
  IF result->>'ok' IS DISTINCT FROM 'true' THEN
   RAISE EXCEPTION 'S07 guarded schedule %: %',frequency,result; END IF;
  schedule:=(result->>'id')::uuid;

  result:=platform.basic_fee_demands(sid,'fee-generate',
    jsonb_build_object('scheduleId',schedule,'studentId',pupil,'occurrenceOn',today),
    's07-atomic-generate-'||frequency);
  IF result->>'created' IS DISTINCT FROM '1' THEN
   RAISE EXCEPTION 'S07 guarded invoice %: %',frequency,result; END IF;
  invoice:=(result->'invoiceIds'->>0)::uuid;
  result:=platform.basic_fee_demands(approver,'fee-post',
    jsonb_build_object('invoiceId',invoice),'s07-atomic-post-'||frequency);
  IF result->>'status' IS DISTINCT FROM 'posted' THEN
    RAISE EXCEPTION 'S07 independent posting %: %',frequency,result; END IF;
  result:=platform.basic_cash_counter(sid,'list','{"search":"QA-001"}','');
  cashier:=(result->'cashierSession'->>'id')::uuid;
  IF cashier IS NULL THEN RAISE EXCEPTION 'S07 synthetic cashier unavailable'; END IF;
  result:=platform.basic_cash_counter(sid,'collect',jsonb_build_object(
    'invoiceId',invoice,'cashierSessionId',cashier,'amountMinor','3000'
  ),'s07-atomic-cash-'||frequency);
  IF result->>'balanceMinor' IS DISTINCT FROM '14500' THEN
   RAISE EXCEPTION 'S07 guarded collection %: %',frequency,result; END IF;
 END LOOP;
END;
$qa$;
COMMIT;
SELECT 'S07-03 three signed weekly/quarterly/annual invoices posted and partially collected with tenant admission PASS' AS result;
