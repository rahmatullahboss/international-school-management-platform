\set ON_ERROR_STOP on
-- S07-04 QA: read-only catalog audit, then signed session read in rollback-only transaction.
BEGIN READ ONLY;
DO $check$
BEGIN
 IF (SELECT count(*) FROM platform.schema_migration
     WHERE migration_id='202612100003_S07-04_signed_http_release_status'
       AND stream_id='S07-04')<>1
 OR NOT EXISTS(
   SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='platform' AND p.proname='basic_fee_demands'
     AND p.prosecdef
     AND p.prosrc LIKE '%fee-release-status%'
     AND p.prosrc LIKE '%recurringAllowed%'
     AND p.prosrc LIKE '%school:s07:release:%'
 )
 THEN RAISE EXCEPTION 'S07-04 signed release status drift'; END IF;
 IF has_function_privilege('app_production_runtime','platform.s07_tenant_release_admitted(uuid)','EXECUTE')
 OR has_table_privilege('app_production_runtime','platform.s07_tenant_release_event','SELECT')
 OR NOT EXISTS (SELECT 1 FROM pg_trigger
   WHERE tgname='s07_event_lock_before_append' AND tgenabled='O')
 THEN RAISE EXCEPTION 'S07-04 release ledger private ACL/lock drift'; END IF;
END;
$check$;
COMMIT;
BEGIN;
SET LOCAL ROLE app_production_runtime;
DO $session$
DECLARE
 sid constant uuid:='96000000-0000-4000-8000-000000000002';
 result jsonb;
BEGIN
 result:=platform.basic_fee_demands(sid,'fee-release-status','{}'::jsonb,'');
 IF result->>'ok' IS DISTINCT FROM 'true'
   OR result->>'recurringAllowed' IS DISTINCT FROM 'false' THEN
   RAISE EXCEPTION 'S07-04 signed status failed closed: %',result;
 END IF;
 result:=platform.basic_fee_demands(sid,'list','{}'::jsonb,'');
 IF result->>'ok' IS DISTINCT FROM 'true'
   OR result->>'recurringAllowed' IS DISTINCT FROM 'false' THEN
   RAISE EXCEPTION 'S07-04 signed list failed closed: %',result;
 END IF;
END;
$session$;
SELECT 'S07-04 signed internal release status, list parity, private ACL and revocation PASS' AS assessment;
ROLLBACK;
