\set ON_ERROR_STOP on
BEGIN;
INSERT INTO platform.s07_tenant_release_event
 (tenant_id,event_token,decision,proposal_sha256,operator_key,reviewer_key,reason)
 VALUES(
 '95000000-0000-4000-8000-000000000001',
 's07-qa-atomic-deny-004','deny',
 '310495a90c8b5a9689539e222801e3a301e96af07de8428003fb6574c4114157',
 'qa-release-operator','qa-independent-reviewer',
 'Synthetic offline immediate revocation of advanced financial writes'
);
SET LOCAL ROLE app_production_runtime;
DO $qa$
DECLARE
 sid constant uuid:='96000000-0000-4000-8000-000000000002';
 today date:=(clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date;
 result jsonb;
BEGIN
 result:=platform.basic_fee_demands(sid,'fee-schedule',jsonb_build_object(
   'feeItemId','97000000-0000-4000-8000-000000000001',
   'sectionId','96000000-0000-4000-8000-000000000015',
   'frequency','weekly','startsOn',today,'endsOn',null,'dueDays',4
 ),'s07-atomic-revoked-schedule');
 IF result->>'reason' IS DISTINCT FROM 'release-not-authorized' THEN
   RAISE EXCEPTION 'S07 revoked schedule unexpectedly accepted: %',result; END IF;
 result:=platform.basic_fee_demands(sid,'fee-generate',jsonb_build_object(
   'scheduleId','97000000-0000-4000-8000-000000000001',
   'occurrenceOn',today
 ),'s07-atomic-revoked-generate');
 IF result->>'reason' IS DISTINCT FROM 'release-not-authorized' THEN
   RAISE EXCEPTION 'S07 revoked occurrence unexpectedly accepted: %',result; END IF;
END;
$qa$;
COMMIT;
SELECT 'S07-03 immediate release denial after revocation, without financial writes PASS' AS result;
