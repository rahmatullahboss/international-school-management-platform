\set ON_ERROR_STOP on
-- Immediately after S07-03 installation, before any approved release.
BEGIN;
SET LOCAL ROLE app_production_runtime;
DO $qa$
DECLARE
  sid constant uuid:='96000000-0000-4000-8000-000000000002';
  t constant uuid:='95000000-0000-4000-8000-000000000001';
  today date:=(clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date;
  r jsonb;
BEGIN
  IF platform.s07_tenant_release_admitted(t) THEN
    RAISE EXCEPTION 'runtime must not have direct S07 admission SELECT';
  END IF;
EXCEPTION WHEN insufficient_privilege THEN NULL;
END;
$qa$;
DO $qa$
DECLARE
  sid constant uuid:='96000000-0000-4000-8000-000000000002';
  today date:=(clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date;
  r jsonb;
BEGIN
 r:=platform.basic_fee_demands(sid,'fee-schedule',jsonb_build_object(
 'feeItemId','97000000-0000-4000-8000-000000000001',
 'sectionId','96000000-0000-4000-8000-000000000015',
 'frequency','weekly','startsOn',today,'endsOn',null,'dueDays',2
 ),'s07-qa-before-allow-schedule');
 IF r->>'reason' IS DISTINCT FROM 'release-not-authorized' THEN
   RAISE EXCEPTION 'S07 rejected schedule before approval: %',r;
 END IF;
 r:=platform.basic_fee_demands(sid,'fee-generate',jsonb_build_object(
   'scheduleId','97000000-0000-4000-8000-000000000001',
   'occurrenceOn',today
 ),'s07-qa-before-allow-generate');
 IF r->>'reason' IS DISTINCT FROM 'release-not-authorized' THEN
   RAISE EXCEPTION 'S07 rejected occurrence before approval: %',r;
 END IF;
END;
$qa$;
ROLLBACK;
SELECT 'S07-03 signed runtime schedule/generation denied before tenant admission PASS' AS result;
