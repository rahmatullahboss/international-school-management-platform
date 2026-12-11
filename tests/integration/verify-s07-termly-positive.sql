\set ON_ERROR_STOP on
-- Network-isolated disposable PostgreSQL. No real student or release approval.
BEGIN;
-- Synthetic QA academic term starts on the billing-admitted date, not
-- before the existing opening-balance cutover. No real calendar is changed.
UPDATE academics.academic_term SET starts_on=current_date
WHERE tenant_id='95000000-0000-4000-8000-000000000001'
  AND term_id='96000000-0000-4000-8000-000000000011';
INSERT INTO academics.instructional_calendar(
 tenant_id,calendar_id,academic_year_id,campus_id,timezone,publication_state
) VALUES (
 '95000000-0000-4000-8000-000000000001',
 '97000000-0000-4000-8000-0000000000e5',
 '96000000-0000-4000-8000-000000000010',
 '95000000-0000-4000-8000-000000000003',
 'Asia/Dhaka','published'
);
INSERT INTO platform.s07_tenant_release_event(
 tenant_id,event_token,decision,proposal_sha256,operator_key,reviewer_key,reason
) VALUES (
 '95000000-0000-4000-8000-000000000001',
 's07-qa-termly-allow-007','allow',
 '310495a90c8b5a9689539e222801e3a301e96af07de8428003fb6574c4114157',
 'qa-termly-operator','qa-termly-independent-reviewer',
 'Synthetic academic-term approval in isolated PostgreSQL only'
);
SELECT set_config('basic.s07_qa_term_start',
 (SELECT starts_on::text FROM academics.academic_term
  WHERE tenant_id='95000000-0000-4000-8000-000000000001'
    AND term_id='96000000-0000-4000-8000-000000000011'),true);
SELECT set_config('basic.s07_qa_term_end',
 (SELECT ends_on::text FROM academics.academic_term
  WHERE tenant_id='95000000-0000-4000-8000-000000000001'
    AND term_id='96000000-0000-4000-8000-000000000011'),true);
SELECT set_config('basic.s07_qa_student',
 (SELECT profile_id::text FROM student_lifecycle.profile_identifier
  WHERE identifier_value='QA-001'),true);
SET LOCAL ROLE app_production_runtime;
DO $qa$
DECLARE
 sid CONSTANT uuid:='96000000-0000-4000-8000-000000000002';
 reviewer CONSTANT uuid:='97000000-0000-4000-8000-000000000099';
 start_on date:=current_setting('basic.s07_qa_term_start')::date;
 end_on date:=current_setting('basic.s07_qa_term_end')::date;
 pupil uuid:=current_setting('basic.s07_qa_student')::uuid;
 result jsonb;
 item_id uuid;
 schedule_id uuid;
 invoice_id uuid;
 cashier_id uuid;
BEGIN
 IF pupil IS NULL THEN RAISE EXCEPTION 'S07-05 fixture student missing'; END IF;
 result:=platform.basic_fee_demands(sid,'fee-item',jsonb_build_object(
   'code','S07-AUTH-TERM',
   'name','S07-05 authoritative term fee',
   'amountMinor','17500',
   'incomeAccountId','97000000-0000-4000-8000-000000000006'
 ),'s07-term-item-001');
 IF result->>'ok' IS DISTINCT FROM 'true' THEN
   RAISE EXCEPTION 'S07-05 fee item not created: %',result; END IF;
 item_id:=(result->>'id')::uuid;

 result:=platform.basic_fee_demands(sid,'fee-schedule',jsonb_build_object(
    'feeItemId',item_id,'sectionId','96000000-0000-4000-8000-000000000015',
    'frequency','termly','startsOn',start_on+1,'endsOn',end_on,'dueDays',4
 ),'s07-term-wrong-start-001');
 IF result->>'reason' IS DISTINCT FROM 'academic-term-required' THEN
   RAISE EXCEPTION 'S07-05 unaligned term schedule accepted: %',result; END IF;

 result:=platform.basic_fee_demands(sid,'fee-schedule',jsonb_build_object(
    'feeItemId',item_id,'sectionId','96000000-0000-4000-8000-000000000015',
    'frequency','termly','startsOn',start_on,'endsOn',end_on-1,'dueDays',4
 ),'s07-term-short-end-001');
 IF result->>'reason' IS DISTINCT FROM 'academic-term-required' THEN
   RAISE EXCEPTION 'S07-05 short service period accepted: %',result; END IF;

 result:=platform.basic_fee_demands(sid,'fee-schedule',jsonb_build_object(
    'feeItemId',item_id,'sectionId','96000000-0000-4000-8000-000000000015',
    'frequency','termly','startsOn',start_on,'endsOn',end_on,'dueDays',4
 ),'s07-term-schedule-001');
 IF result->>'ok' IS DISTINCT FROM 'true' THEN
   RAISE EXCEPTION 'S07-05 schedule failed: %',result; END IF;
 schedule_id:=(result->>'id')::uuid;

 result:=platform.basic_fee_demands(sid,'fee-generate',jsonb_build_object(
  'scheduleId',schedule_id,'studentId',pupil,'occurrenceOn',start_on+1
 ),'s07-term-wrong-occurrence-001');
 IF result->>'ok' IS DISTINCT FROM 'false' THEN
   RAISE EXCEPTION 'S07-05 unaligned term invoice accepted: %',result; END IF;

 result:=platform.basic_fee_demands(sid,'fee-generate',jsonb_build_object(
  'scheduleId',schedule_id,'studentId',pupil,'occurrenceOn',start_on
 ),'s07-term-invoice-001');
 IF result->>'created' IS DISTINCT FROM '1' THEN
   RAISE EXCEPTION 'S07-05 signed termly invoice failed: %',result; END IF;
 invoice_id:=(result->'invoiceIds'->>0)::uuid;

 result:=platform.basic_fee_demands(sid,'fee-generate',jsonb_build_object(
  'scheduleId',schedule_id,'studentId',pupil,'occurrenceOn',start_on
 ),'s07-term-invoice-001');
 IF result->>'replayed' IS DISTINCT FROM 'true' THEN
   RAISE EXCEPTION 'S07-05 idempotent termly invoice replay failed: %',result; END IF;

 result:=platform.basic_fee_demands(reviewer,'fee-post',
   jsonb_build_object('invoiceId',invoice_id),'s07-term-post-001');
 IF result->>'status' IS DISTINCT FROM 'posted' THEN
   RAISE EXCEPTION 'S07-05 independent termly posting failed: %',result; END IF;
 result:=platform.basic_cash_counter(sid,'list','{"search":"QA-001"}','');
 cashier_id:=(result->'cashierSession'->>'id')::uuid;
 IF cashier_id IS NULL THEN RAISE EXCEPTION 'S07-05 cashier session missing'; END IF;
 result:=platform.basic_cash_counter(sid,'collect',jsonb_build_object(
   'invoiceId',invoice_id,'cashierSessionId',cashier_id,'amountMinor','3000'
 ),'s07-term-cash-001');
 IF result->>'balanceMinor' IS DISTINCT FROM '14500' THEN
   RAISE EXCEPTION 'S07-05 partial collection failed: %',result; END IF;
END;
$qa$;
RESET ROLE;
DO $qa$
BEGIN
 BEGIN
  UPDATE academics.academic_term SET ends_on=ends_on-1
  WHERE tenant_id='95000000-0000-4000-8000-000000000001'
    AND term_id='96000000-0000-4000-8000-000000000011';
  RAISE EXCEPTION 'S07-05 billed academic term metadata unexpectedly mutable';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
  UPDATE academics.class_section
    SET term_id='96000000-0000-4000-8000-000000000010'
  WHERE tenant_id='95000000-0000-4000-8000-000000000001'
    AND section_id='96000000-0000-4000-8000-000000000015';
  RAISE EXCEPTION 'S07-05 billed term section unexpectedly mutable' USING ERRCODE='P0002';
 EXCEPTION WHEN check_violation OR raise_exception THEN NULL;
 END;
END;
$qa$;
INSERT INTO platform.s07_tenant_release_event(
 tenant_id,event_token,decision,proposal_sha256,operator_key,reviewer_key,reason
) VALUES (
 '95000000-0000-4000-8000-000000000001',
 's07-qa-termly-deny-008','deny',
 '310495a90c8b5a9689539e222801e3a301e96af07de8428003fb6574c4114157',
 'qa-termly-operator','qa-termly-independent-reviewer',
 'Synthetic immediate revocation after published-term financial issuance'
);
SET LOCAL ROLE app_production_runtime;
DO $qa$
DECLARE
 result jsonb;
 sid constant uuid:='96000000-0000-4000-8000-000000000002';
BEGIN
 result:=platform.basic_fee_demands(sid,'fee-schedule',jsonb_build_object(
 'feeItemId','97000000-0000-4000-8000-000000000001',
 'sectionId','96000000-0000-4000-8000-000000000015',
 'frequency','termly','startsOn',current_date,'endsOn',NULL,'dueDays',4
 ),'s07-term-revoked-schedule-002');
 IF result->>'reason' IS DISTINCT FROM 'release-not-authorized' THEN
  RAISE EXCEPTION 'S07-05 revoked termly schedule accepted: %',result; END IF;
END;
$qa$;
COMMIT;
SELECT 'S07-05 signed published academic term invoice, posting, partial cash, immutable term, revocation PASS' AS result;
