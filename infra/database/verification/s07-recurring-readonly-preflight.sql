\set ON_ERROR_STOP on
-- Pure read-only check: it never authorizes migration or releases data.
BEGIN TRANSACTION READ ONLY;
WITH markers AS (
 SELECT
  EXISTS(SELECT 1 FROM platform.schema_migration WHERE stream_id='BASIC-15') AS basic15,
  EXISTS(
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='platform' AND p.proname='basic_fee_demands'
      AND pg_get_function_identity_arguments(p.oid)='p_session uuid, p_action text, p_payload jsonb, p_key text'
      AND p.prosecdef
  ) AS signed_writer,
  has_function_privilege('app_production_runtime',
    'platform.basic_fee_demands(uuid,text,jsonb,text)','EXECUTE') AS runtime_signed,
  EXISTS(SELECT 1 FROM pg_attribute
    WHERE attrelid='billing.invoice_line'::regclass
      AND attname='basic_service_period' AND attnum>0 AND NOT attisdropped) AS legacy_period,
  EXISTS(SELECT 1 FROM pg_attribute
    WHERE attrelid='billing.invoice_line'::regclass
      AND attname='basic_assignment_id' AND attnum>0 AND NOT attisdropped) AS legacy_assignment,
  NOT EXISTS(SELECT 1 FROM pg_attribute
    WHERE attrelid='billing.invoice_line'::regclass
      AND attname IN ('basic_service_starts_on','basic_service_ends_on')
      AND attnum>0 AND NOT attisdropped) AS no_advanced_range,
  current_setting('server_version_num')::integer BETWEEN 170000 AND 189999 AS supported_pg
), history AS (
 SELECT
   count(*) FILTER(WHERE l.basic_service_period IS NULL) AS unclassified_lines,
   count(*) FILTER(WHERE l.basic_service_period ~ '^once:') AS annual_once_lines,
   count(*) AS invoice_lines
 FROM billing.invoice_line l
)
SELECT 'school-s07-readonly-preflight-v1' AS assessment,
       CASE WHEN basic15 AND signed_writer AND runtime_signed
             AND legacy_period AND legacy_assignment
             AND no_advanced_range AND supported_pg
         THEN 'BASELINE_READY_RELEASE_NOT_AUTHORIZED'
         ELSE 'BLOCKED_SOURCE_OR_SCHEMA_DRIFT' END AS status,
       false AS production_authorized,
       basic15,signed_writer,runtime_signed,legacy_period,
       legacy_assignment,no_advanced_range,supported_pg,
       history.unclassified_lines,history.annual_once_lines,history.invoice_lines
FROM markers CROSS JOIN history;
COMMIT;
