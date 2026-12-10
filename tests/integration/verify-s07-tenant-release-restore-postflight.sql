\set ON_ERROR_STOP on
-- Read-only postflight for source DB and both independent cold-restored DBs.
BEGIN READ ONLY;
DO $check$
DECLARE tenant_one constant uuid := '95000000-0000-4000-8000-000000000001';
BEGIN
 IF (SELECT count(*) FROM platform.schema_migration
     WHERE migration_id='202612100001_S07-02_tenant_release_admission'
       AND stream_id='S07-02')<>1
  OR (SELECT count(*) FROM platform.s07_tenant_release_event
      WHERE tenant_id=tenant_one
      AND event_token IN ('s07-qa-test-allow-001','s07-qa-test-deny-002'))<>2
  OR (SELECT count(*) FROM platform.s07_tenant_release_event
      WHERE tenant_id=tenant_one AND decision='allow'
        AND event_token='s07-qa-test-allow-001')<>1
  OR (SELECT count(*) FROM platform.s07_tenant_release_event
      WHERE tenant_id=tenant_one AND decision='deny'
        AND event_token='s07-qa-test-deny-002')<>1
  OR platform.s07_tenant_release_admitted(tenant_one)
  OR platform.s07_tenant_release_admitted('95000000-0000-4000-8000-000000000011')
 THEN RAISE EXCEPTION 'S07 tenant release receipt/effective denial missing after restore'; END IF;
 IF has_table_privilege('app_production_runtime','platform.s07_tenant_release_event','SELECT')
  OR has_table_privilege('app_production_runtime','platform.s07_tenant_release_event','INSERT')
  OR has_table_privilege('app_runtime','platform.s07_tenant_release_event','SELECT')
  OR has_function_privilege('app_production_runtime',
    'platform.s07_tenant_release_admitted(uuid)','EXECUTE')
  OR NOT EXISTS(
   SELECT 1 FROM pg_trigger WHERE tgname='s07_tenant_release_event_immutable'
      AND tgenabled='O' AND NOT tgisinternal
  )
 THEN RAISE EXCEPTION 'S07 tenant release isolation ACL/trigger drift'; END IF;
END;
$check$;
SELECT 'S07 tenant release immutable approval, effective revocation, tenant isolation and private ACL recovery PASS' AS assessment;
COMMIT;
