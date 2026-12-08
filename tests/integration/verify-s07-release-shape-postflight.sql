\set ON_ERROR_STOP on
-- RELEASE-SHAPE-ONLY verification: read-only, existing framework connection.
-- Must run before dump and on each independent cold restore.
BEGIN READ ONLY;
DO $s07_release$
DECLARE
  receipt_count integer;
  helper_count integer;
  forbidden_count integer;
  legacy_count bigint;
BEGIN
  SELECT count(*) INTO receipt_count
  FROM platform.schema_migration
  WHERE migration_id='202612080001_S07-01_recurring_fee'
    AND stream_id='S07-01';
  IF receipt_count<>1
    OR EXISTS (SELECT 1 FROM platform.schema_migration
      WHERE stream_id='S07-01'
      AND migration_id<>'202612080001_S07-01_recurring_fee')
  THEN RAISE EXCEPTION 'S07_RELEASE_RECEIPT_INVALID'; END IF;

  SELECT count(*) INTO helper_count
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='billing'
    AND p.proname IN (
      'basic_fee_occurrence',
      's07_keep_service_range',
      's07_history_guard',
      's07_validate_advanced_line',
      's07_keep_invoice_source',
      's07_keep_assignment_source',
      's07_keep_schedule_source',
      's07_keep_account_holder'
    )
    AND NOT has_function_privilege('app_production_runtime',p.oid,'EXECUTE');
  IF helper_count<>8 THEN RAISE EXCEPTION 'S07_RELEASE_PRIVATE_FUNCTION_DRIFT'; END IF;

  SELECT count(*) INTO forbidden_count FROM pg_proc p
  JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='billing'
    AND (p.proname LIKE 's07_candidate_%'
      OR p.proname='basic_fee_occurrence_candidate');
  IF forbidden_count<>0 THEN
    RAISE EXCEPTION 'S07_QA_FUNCTION_LEAKED_INTO_RELEASE';
  END IF;

  IF NOT EXISTS(
      SELECT 1 FROM pg_constraint
      WHERE conrelid='billing.fee_schedule'::regclass
        AND conname='fee_schedule_frequency_check'
        AND convalidated
        AND pg_get_constraintdef(oid) LIKE '%quarterly%'
    )
    OR NOT EXISTS(
      SELECT 1 FROM pg_constraint
      WHERE conrelid='billing.invoice_line'::regclass
        AND conname='s07_service_range'
        AND convalidated
    )
    OR NOT EXISTS(
      SELECT 1 FROM pg_constraint
      WHERE conrelid='billing.invoice_line'::regclass
        AND conname='s07_advanced_range_required'
        AND convalidated
    )
  THEN RAISE EXCEPTION 'S07_RELEASE_CONSTRAINT_DRIFT'; END IF;

  -- Existing unclassified legacy lines remain stored as-is; no write/repair
  -- is attempted, even when financial history needs separate review.
  SELECT count(*) INTO legacy_count FROM billing.invoice_line
  WHERE basic_service_starts_on IS NULL
    AND basic_service_ends_on IS NULL;
  IF legacy_count<1 THEN RAISE EXCEPTION 'S07_RELEASE_LEGACY_FIXTURE_MISSING'; END IF;
END;
$s07_release$;
SELECT 'S07-01 forward-only release receipt, private helpers, constraints and unchanged legacy-line evidence PASS' AS assessment;
COMMIT;
