/**
 * Future S07 activation prerequisite, NOT a launch switch.
 *
 * Keep this checker separate from the live fee HTTP handler until the
 * reviewed release is independently admitted. It cannot grant permission,
 * activate a feature, execute DDL or bypass the signed fee writer.
 */
export const S07_RECURRING_SCHEMA_READINESS_SQL = `
SELECT
  (current_setting('server_version_num')::integer BETWEEN 170000 AND 189999)
    AS supported_pg,
  (SELECT count(*) = 1 AND
     bool_and(migration_id = '202612080001_S07-01_recurring_fee'
       AND stream_id = 'S07-01')
   FROM platform.schema_migration
   WHERE migration_id = '202612080001_S07-01_recurring_fee'
      OR stream_id = 'S07-01') AS exact_migration_receipt,
  EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'platform' AND p.proname = 'basic_fee_demands'
      AND pg_get_function_identity_arguments(p.oid)
        = 'p_session uuid, p_action text, p_payload jsonb, p_key text'
      AND p.prosecdef
      AND p.prosrc LIKE '%billing.s07_history_guard%'
      AND p.prosrc LIKE '%billing.basic_fee_occurrence%'
      AND has_function_privilege('app_production_runtime',p.oid,'EXECUTE')
  ) AS canonical_writer,
  (
    SELECT count(*) = 8 AND bool_and(
      NOT has_function_privilege('app_production_runtime',p.oid,'EXECUTE')
      AND NOT has_function_privilege('app_runtime',p.oid,'EXECUTE')
    )
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'billing' AND p.proname IN (
      'basic_fee_occurrence',
      's07_keep_service_range',
      's07_history_guard',
      's07_validate_advanced_line',
      's07_keep_invoice_source',
      's07_keep_assignment_source',
      's07_keep_schedule_source',
      's07_keep_account_holder'
    )
  ) AS private_helpers,
  (
    SELECT count(*) = 6
    FROM pg_trigger tr JOIN pg_class c ON c.oid = tr.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'billing'
      AND NOT tr.tgisinternal AND tr.tgenabled = 'O'
      AND (
        (c.relname = 'invoice_line' AND tr.tgname IN (
          's07_keep_service_range','s07_validate_advanced_line'))
        OR (c.relname = 'invoice' AND tr.tgname = 's07_keep_invoice_source')
        OR (c.relname = 'fee_assignment' AND tr.tgname = 's07_keep_assignment_source')
        OR (c.relname = 'fee_schedule' AND tr.tgname = 's07_keep_schedule_source')
        OR (c.relname = 'billing_account' AND tr.tgname = 's07_keep_account_holder')
      )
  ) AS protected_triggers,
  (
    SELECT count(*) = 2 AND bool_and(c.convalidated)
    FROM pg_constraint c
    WHERE c.conrelid = 'billing.invoice_line'::regclass
      AND c.conname IN ('s07_service_range','s07_advanced_range_required')
      AND c.contype = 'c'
  ) AS service_range_constraints,
  EXISTS (
    SELECT 1 FROM pg_constraint c
    WHERE c.conrelid = 'billing.fee_schedule'::regclass
      AND c.conname = 'fee_schedule_frequency_check'
      AND c.contype = 'c' AND c.convalidated
      AND pg_get_constraintdef(c.oid) LIKE '%quarterly%'
  ) AS quarterly_constraint,
  (
    SELECT count(*) = 2 AND bool_and(a.atttypid = 'date'::regtype)
    FROM pg_attribute a
    WHERE a.attrelid = 'billing.invoice_line'::regclass
      AND a.attname IN ('basic_service_starts_on','basic_service_ends_on')
      AND a.attnum > 0 AND NOT a.attisdropped
  ) AS advanced_columns,
  (
    SELECT count(*) = 0 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='billing' AND
      (p.proname LIKE 's07_candidate_%' OR
       p.proname='basic_fee_occurrence_candidate')
  ) AS no_qa_helpers
`;

export const S07_RECURRING_READINESS_KEYS = [
  'supported_pg',
  'exact_migration_receipt',
  'canonical_writer',
  'private_helpers',
  'protected_triggers',
  'service_range_constraints',
  'quarterly_constraint',
  'advanced_columns',
  'no_qa_helpers',
] as const;

export type S07RecurringReadinessKey = (typeof S07_RECURRING_READINESS_KEYS)[number];

/**
 * One unprivileged SELECT only. Fail closed for missing migration,
 * malformed result, catalog permission denial or disconnected PostgreSQL.
 * A true result is a schema prerequisite, never release authorization.
 */
export async function inspectS07RecurringSchemaReadiness(database: {
  readonly query: (statement: string) => Promise<readonly Record<string, unknown>[]>;
}): Promise<boolean> {
  try {
    const rows = await database.query(S07_RECURRING_SCHEMA_READINESS_SQL);
    if (rows.length !== 1) return false;
    const row = rows[0];
    if (!row || Object.keys(row).length !== S07_RECURRING_READINESS_KEYS.length) return false;
    return (
      S07_RECURRING_READINESS_KEYS.every((key) => row[key] === true) &&
      Object.keys(row).every((key) =>
        (S07_RECURRING_READINESS_KEYS as readonly string[]).includes(key),
      )
    );
  } catch {
    return false;
  }
}
