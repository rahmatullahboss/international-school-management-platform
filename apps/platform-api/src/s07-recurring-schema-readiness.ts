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
      AND array_length(p.proconfig,1) = 1
      AND regexp_replace(p.proconfig[1], '[[:space:]]+', '', 'g')
        = 'search_path=pg_catalog,platform,iam,tenancy,billing,ledger,student_lifecycle,academics,people,audit,pg_temp'
      AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')
        = 'e6701bdeba0207e2e50c5324410b5ba710cc6d46420ea42c4f0b250d65361ef6'
      AND has_function_privilege('app_production_runtime',p.oid,'EXECUTE')
  ) AS canonical_writer,
  (
    SELECT count(*) = 8 AND bool_and(
      NOT has_function_privilege('app_production_runtime',p.oid,'EXECUTE')
      AND NOT has_function_privilege('app_runtime',p.oid,'EXECUTE')
    )
    FROM (VALUES
      ('basic_fee_occurrence','c8611ac8dfc69fd66a07302f6a79e4146db6a6031d638307e3ae96645ad437c4'),
      ('s07_keep_service_range','af70b23996d5abbe33ce2032b97685f488dd39880cf6572c914039789552f1c2'),
      ('s07_history_guard','4d1afe7b5f2917c539358c07dd9dfface00450eb6c51d759725391df60802b30'),
      ('s07_validate_advanced_line','ef9cc4bdb928c1ae8c9423485ee5a4146f43aa7cf0e2debbe600f8d9e5c89096'),
      ('s07_keep_invoice_source','3613de69a4d181599ee3c6980f0a41cab88d0217a3f5b8b150ba7e8cdb665e7c'),
      ('s07_keep_assignment_source','2cd5d10fe48d6cd572b714205b2d24a95ad286e52f4076e61ea61d8829bf195b'),
      ('s07_keep_schedule_source','223860cb2091dc7c5f69a23103d8d38b80042c88c54ade54c7acb131cbe21b80'),
      ('s07_keep_account_holder','17db3d9e93ecc2ca52c85eda793d3d8c153c6ff08d6ead7753c473cd66587d45')
    ) AS expected(name,digest)
    JOIN pg_proc p ON p.proname=expected.name
    JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname = 'billing'
      AND p.proconfig = ARRAY['search_path=pg_catalog']::text[]
      AND p.prosecdef = (expected.name NOT IN ('basic_fee_occurrence','s07_keep_service_range','s07_history_guard'))
      AND p.provolatile = CASE WHEN expected.name='basic_fee_occurrence' THEN 'i' ELSE 'v' END
      AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=expected.digest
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
