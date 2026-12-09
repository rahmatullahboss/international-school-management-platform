\set ON_ERROR_STOP on
-- Disposable, network-disabled Basic V1 Docker integration only.
-- Do not use with the School Production target; no mutation is committed.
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
  THEN RAISE EXCEPTION 'S07 runtime writer tamper QA requires isolated migrated Basic V1 database'; END IF;
END;
$safety$;
CREATE OR REPLACE FUNCTION platform.basic_fee_demands(
    p_session uuid,p_action text,p_payload jsonb,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,platform,iam,tenancy,billing,ledger,student_lifecycle,academics,people,audit,pg_temp
AS $test$
BEGIN
  RETURN jsonb_build_object('ok',false,'reason','isolated-test');
END;
$test$;
\ir ../../infra/database/verification/s07-runtime-schema-readiness.sql
ROLLBACK;
