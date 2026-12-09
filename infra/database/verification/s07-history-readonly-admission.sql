-- S07-01 READ-ONLY historical fee and catalog admission inspection.
-- Privileged reviewer ONLY. No PII is selected; aggregate counts only.
-- All results are advisory. A clean scan is NOT release authorization.
\set ON_ERROR_STOP on
BEGIN TRANSACTION READ ONLY;
SET LOCAL statement_timeout = '15s';
SET LOCAL lock_timeout = '2s';

WITH catalog AS (
  SELECT
    current_setting('server_version_num')::integer BETWEEN 170000 AND 189999 AS supported_pg,
    EXISTS(
      SELECT 1 FROM platform.schema_migration
      WHERE migration_id='202612020015_BASIC-15_student_lifecycle'
        AND stream_id='BASIC-15'
    ) AS canonical_basic15,
    (SELECT count(*) FROM platform.schema_migration
     WHERE migration_id='202612080001_S07-01_recurring_fee'
       OR stream_id='S07-01') AS s07_receipts,
    EXISTS(
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='platform' AND p.proname='basic_fee_demands'
        AND pg_get_function_identity_arguments(p.oid)
          ='p_session uuid, p_action text, p_payload jsonb, p_key text'
        AND p.prosecdef
    ) AS signed_writer,
    has_function_privilege('app_production_runtime',
      'platform.basic_fee_demands(uuid,text,jsonb,text)', 'EXECUTE') AS runtime_signed,
    (SELECT count(*) FROM pg_attribute
      WHERE attrelid='billing.invoice_line'::regclass
        AND attname IN('basic_service_period','basic_assignment_id','basic_opening_reference')
        AND attnum>0 AND NOT attisdropped) AS legacy_columns,
    (SELECT count(*) FROM pg_attribute
      WHERE attrelid='billing.invoice_line'::regclass
        AND attname IN('basic_service_starts_on','basic_service_ends_on')
        AND attnum>0 AND NOT attisdropped) AS advanced_columns,
    EXISTS(SELECT 1 FROM pg_constraint
      WHERE conrelid='billing.fee_schedule'::regclass
        AND conname='fee_schedule_frequency_check' AND contype='c' AND convalidated) AS frequency_check,
    (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='billing'
        AND (p.proname LIKE 's07_%' OR p.proname='basic_fee_occurrence')) AS foreign_helpers,
    (SELECT count(*) FROM pg_trigger g JOIN pg_class c ON c.oid=g.tgrelid
      JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='billing' AND NOT g.tgisinternal
        AND g.tgname LIKE 's07_%') AS foreign_triggers
), totals AS (
  SELECT
    (SELECT count(*) FROM tenancy.legal_entity) AS entities_scanned,
    (SELECT count(*) FROM billing.invoice) AS invoices_scanned,
    (SELECT count(*) FROM billing.invoice_line) AS invoice_lines_scanned,
    (SELECT count(*) FROM billing.fee_schedule WHERE active
      AND frequency IN ('weekly','termly','annually','quarterly')) AS active_nonmonthly_schedules
), risk AS (
  SELECT
    -- Multiple canonical accounts for one student identity cause ambiguity.
    (SELECT count(*) FROM (
      SELECT tenant_id,legal_entity_id,account_holder_ref
      FROM billing.billing_account
      GROUP BY tenant_id,legal_entity_id,account_holder_ref
      HAVING count(*)>1
    ) accounts) AS ambiguous_student_accounts,
    -- Repeated assignment scope would not let the signed writer select
    -- a unique source for the new immutable invoice.
    (SELECT count(*) FROM (
      SELECT tenant_id,legal_entity_id,billing_account_id,fee_schedule_id
      FROM billing.fee_assignment
      GROUP BY tenant_id,legal_entity_id,billing_account_id,fee_schedule_id
      HAVING count(*)>1
    ) assignments) AS ambiguous_fee_assignments,
    -- Source cannot establish a range for these legacy lines.
    (SELECT count(*) FROM billing.invoice_line l
      WHERE l.basic_service_period IS NULL
        OR l.basic_service_period NOT SIMILAR TO
          '[0-9][0-9][0-9][0-9]-(0[1-9]|1[0-2])|once:%'
    ) AS unknown_period_lines,
    (SELECT count(*) FROM billing.invoice i
      JOIN billing.invoice_line l USING(tenant_id,legal_entity_id,invoice_id)
      WHERE l.basic_assignment_id IS NOT NULL AND i.status='voided') AS voided_fee_lines,
    -- Same account, item and period in more than one invoice is a
    -- duplicate service history requiring manual reconciliation.
    (SELECT count(*) FROM (
      SELECT i.tenant_id,i.legal_entity_id,i.billing_account_id,
             l.fee_item_id,l.basic_service_period
      FROM billing.invoice i
      JOIN billing.invoice_line l USING(tenant_id,legal_entity_id,invoice_id)
      WHERE l.basic_service_period IS NOT NULL
      GROUP BY i.tenant_id,i.legal_entity_id,i.billing_account_id,
               l.fee_item_id,l.basic_service_period
      HAVING count(DISTINCT i.invoice_id)>1
    ) duplicates) AS duplicate_fee_period_groups
), scanned AS (
  SELECT c.*,t.*,r.*,
    (NOT c.supported_pg OR NOT c.canonical_basic15 OR NOT c.signed_writer
       OR NOT c.runtime_signed OR c.legacy_columns<>3 OR c.advanced_columns<>0
       OR NOT c.frequency_check OR c.s07_receipts<>0
       OR c.foreign_helpers<>0 OR c.foreign_triggers<>0) AS catalog_blocker,
    (r.ambiguous_student_accounts>0 OR r.ambiguous_fee_assignments>0
      OR r.unknown_period_lines>0 OR r.voided_fee_lines>0
      OR r.duplicate_fee_period_groups>0 OR t.active_nonmonthly_schedules>0
    ) AS history_review
  FROM catalog c CROSS JOIN totals t CROSS JOIN risk r
)
SELECT
  'school-s07-history-readonly-admission-v1' AS assessment,
  CASE
    WHEN catalog_blocker THEN 'BLOCKED_SOURCE_OR_SCHEMA_DRIFT'
    WHEN history_review THEN 'HISTORY_REVIEW_REQUIRED'
    ELSE 'BASELINE_REVIEWABLE_NOT_AUTHORIZED'
  END AS status,
  false AS production_authorized,
  supported_pg, canonical_basic15, signed_writer, runtime_signed,
  legacy_columns, advanced_columns, frequency_check,
  s07_receipts, foreign_helpers, foreign_triggers,
  entities_scanned, invoices_scanned, invoice_lines_scanned,
  active_nonmonthly_schedules, ambiguous_student_accounts,
  ambiguous_fee_assignments, unknown_period_lines, voided_fee_lines,
  duplicate_fee_period_groups
FROM scanned;
COMMIT;
