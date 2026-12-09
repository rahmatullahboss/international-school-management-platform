\set ON_ERROR_STOP on
-- Disposable, network-disabled Basic V1 Docker integration only.
-- Does not commit any function change.
BEGIN;
DO $safety$
BEGIN
  IF current_database() <> 'postgres'
     OR NOT EXISTS (
       SELECT 1 FROM billing.fee_item f
       WHERE f.tenant_id='95000000-0000-4000-8000-000000000001'
         AND f.legal_entity_id='95000000-0000-4000-8000-000000000002'
         AND f.code='TUITION-BASIC'
     )
     OR NOT EXISTS (SELECT 1 FROM platform.schema_migration
       WHERE migration_id='202612080001_S07-01_recurring_fee' AND stream_id='S07-01')
  THEN RAISE EXCEPTION 'S07 runtime tamper QA requires isolated migrated Basic V1 database'; END IF;
END;
$safety$;
CREATE OR REPLACE FUNCTION billing.s07_keep_invoice_source()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $test$
BEGIN
  RETURN NEW;
END;
$test$;
\ir ../../infra/database/verification/s07-runtime-schema-readiness.sql
ROLLBACK;
