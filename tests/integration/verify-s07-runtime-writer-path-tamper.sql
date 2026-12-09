\set ON_ERROR_STOP on
-- Disposable network-disabled PostgreSQL QA ONLY. All changes are rolled back.
BEGIN;
DO $safety$
BEGIN
  IF current_database()<>'postgres'
    OR NOT EXISTS (
      SELECT 1 FROM billing.fee_item
      WHERE tenant_id='95000000-0000-4000-8000-000000000001'
        AND legal_entity_id='95000000-0000-4000-8000-000000000002'
        AND code='TUITION-BASIC'
    )
    OR NOT EXISTS (SELECT 1 FROM platform.schema_migration
      WHERE migration_id='202612080001_S07-01_recurring_fee'
        AND stream_id='S07-01')
  THEN RAISE EXCEPTION 'S07 source metadata QA requires disposable migrated Basic V1 database'; END IF;
END;
$safety$;
ALTER FUNCTION platform.basic_fee_demands(uuid,text,jsonb,text) SET search_path=pg_catalog;
\ir ../../infra/database/verification/s07-runtime-schema-readiness.sql
ROLLBACK;
