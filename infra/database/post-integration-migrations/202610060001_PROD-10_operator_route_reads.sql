INSERT INTO iam.permission (permission_key, description, required_assurance)
VALUES
  ('admissions.interview.manage', 'Read and manage authorized admissions interviews', 'aal1'),
  ('finance.invoice.read', 'Read authorized finance invoice registers', 'aal1'),
  ('finance.cash-session.manage', 'Read and manage authorized cashier sessions', 'aal1')
ON CONFLICT (permission_key) DO UPDATE
SET description = EXCLUDED.description,
    required_assurance = EXCLUDED.required_assurance;

INSERT INTO iam.role_permission (tenant_id, role_id, permission_key)
SELECT role_permission.tenant_id, role_permission.role_id, derived.permission_key
FROM iam.role_permission AS role_permission
JOIN iam.role AS role
  ON role.tenant_id = role_permission.tenant_id
 AND role.role_id = role_permission.role_id
CROSS JOIN LATERAL (
  VALUES ('admissions.interview.manage'::text)
) AS derived(permission_key)
WHERE role_permission.permission_key = 'admissions.application.review'
  AND role.role_key = 'admissions'
ON CONFLICT (tenant_id, role_id, permission_key) DO NOTHING;

INSERT INTO iam.role_permission (tenant_id, role_id, permission_key)
SELECT role_permission.tenant_id, role_permission.role_id, derived.permission_key
FROM iam.role_permission AS role_permission
JOIN iam.role AS role
  ON role.tenant_id = role_permission.tenant_id
 AND role.role_id = role_permission.role_id
CROSS JOIN LATERAL (
  VALUES
    ('finance.invoice.read'::text),
    ('finance.cash-session.manage'::text)
) AS derived(permission_key)
WHERE role_permission.permission_key = 'finance.reconciliation.write'
  AND role.role_key = 'finance'
ON CONFLICT (tenant_id, role_id, permission_key) DO NOTHING;

CREATE OR REPLACE FUNCTION platform.resolve_operator_route_read(
  p_session_id uuid,
  p_route text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, platform, iam, tenancy, admissions, billing, people
AS $function$
DECLARE
  selected_tenant_id uuid;
  selected_campus_id uuid;
  selected_role_key text;
  selected_permission_key text;
  selected_permission_decision jsonb;
  selected_legal_entity_id uuid;
  selected_items jsonb;
BEGIN
  IF p_session_id IS NULL
     OR p_route IS NULL
     OR p_route NOT IN (
       '/admissions/interviews',
       '/finance/invoices',
       '/finance/cashier'
     ) THEN
    RETURN NULL;
  END IF;

  WITH active_session AS (
    SELECT
      session.tenant_id,
      session.campus_id,
      session.binding_id,
      session.role_ids
    FROM iam.browser_session_registry AS session
    JOIN iam.oidc_membership_binding AS binding
      ON binding.binding_id = session.binding_id
     AND binding.account_id = session.account_id
     AND binding.tenant_id = session.tenant_id
     AND binding.membership_id = session.membership_id
     AND binding.campus_id IS NOT DISTINCT FROM session.campus_id
     AND binding.status = 'active'
    JOIN iam.account AS account
      ON account.account_id = session.account_id
     AND account.disabled_at IS NULL
    JOIN iam.membership AS membership
      ON membership.tenant_id = session.tenant_id
     AND membership.membership_id = session.membership_id
     AND membership.account_id = session.account_id
     AND membership.campus_id IS NOT DISTINCT FROM session.campus_id
     AND membership.status = 'active'
    WHERE session.session_id = p_session_id
      AND session.revoked_at IS NULL
      AND session.expires_at > clock_timestamp()
  ),
  current_roles AS (
    SELECT
      session.tenant_id,
      session.campus_id,
      session.role_ids,
      array_agg(role_binding.role_id ORDER BY role_binding.role_id) AS current_role_ids,
      min(role.role_key) AS role_key,
      count(DISTINCT role.role_key) AS role_key_count
    FROM active_session AS session
    JOIN iam.oidc_membership_role_binding AS role_binding
      ON role_binding.binding_id = session.binding_id
     AND role_binding.tenant_id = session.tenant_id
    JOIN iam.role AS role
      ON role.tenant_id = role_binding.tenant_id
     AND role.role_id = role_binding.role_id
    GROUP BY session.tenant_id, session.campus_id, session.role_ids
  )
  SELECT tenant_id, campus_id, role_key
  INTO selected_tenant_id, selected_campus_id, selected_role_key
  FROM current_roles
  WHERE role_ids = current_role_ids
    AND role_key_count = 1;

  IF selected_tenant_id IS NULL
     OR selected_campus_id IS NULL
     OR selected_role_key IS NULL THEN
    RETURN NULL;
  END IF;

  selected_permission_key := CASE p_route
    WHEN '/admissions/interviews' THEN
      CASE WHEN selected_role_key = 'admissions' THEN 'admissions.interview.manage' END
    WHEN '/finance/invoices' THEN
      CASE WHEN selected_role_key = 'finance' THEN 'finance.invoice.read' END
    WHEN '/finance/cashier' THEN
      CASE WHEN selected_role_key = 'finance' THEN 'finance.cash-session.manage' END
    ELSE NULL
  END;

  IF selected_permission_key IS NULL THEN
    RETURN NULL;
  END IF;

  selected_permission_decision := iam.evaluate_browser_permission(
    p_session_id,
    selected_permission_key
  );
  IF COALESCE((selected_permission_decision->>'allowed')::boolean, false) IS NOT TRUE THEN
    RETURN NULL;
  END IF;

  IF p_route = '/admissions/interviews' THEN
    SELECT COALESCE(
      jsonb_agg(candidate.item ORDER BY candidate.scheduled_at DESC, candidate.application_number),
      '[]'::jsonb
    )
    INTO selected_items
    FROM (
      SELECT
        interview.scheduled_at,
        application.application_number::text AS application_number,
        jsonb_build_object(
          'interviewId', interview.interview_id,
          'applicationNumber', application.application_number::text,
          'applicantName', applicant_name.display_name,
          'scheduledAt', to_char(
            interview.scheduled_at AT TIME ZONE 'UTC',
            'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'
          ),
          'status', interview.status,
          'interviewerCount', CASE
            WHEN jsonb_typeof(interview.interviewer_account_ids) = 'array'
              THEN jsonb_array_length(interview.interviewer_account_ids)
            ELSE 0
          END
        ) AS item
      FROM admissions.interview_event AS interview
      JOIN admissions.application AS application
        ON application.tenant_id = interview.tenant_id
       AND application.application_id = interview.application_id
      LEFT JOIN LATERAL (
        SELECT concat_ws(' ', name.given_name, name.family_name) AS display_name
        FROM people.person_name AS name
        WHERE name.tenant_id = application.tenant_id
          AND name.person_id = application.applicant_person_id
          AND name.effective_to IS NULL
          AND name.usage IN ('preferred', 'legal')
        ORDER BY CASE name.usage WHEN 'preferred' THEN 0 ELSE 1 END,
                 name.effective_from DESC
        LIMIT 1
      ) AS applicant_name ON true
      WHERE interview.tenant_id = selected_tenant_id
        AND interview.campus_id = selected_campus_id
      ORDER BY interview.scheduled_at DESC, application.application_number
      LIMIT 25
    ) AS candidate;
  ELSE
    SELECT campus.legal_entity_id
    INTO selected_legal_entity_id
    FROM tenancy.campus AS campus
    WHERE campus.tenant_id = selected_tenant_id
      AND campus.campus_id = selected_campus_id;

    IF selected_legal_entity_id IS NULL THEN
      RETURN NULL;
    END IF;

    IF p_route = '/finance/invoices' THEN
      SELECT COALESCE(
        jsonb_agg(candidate.item ORDER BY candidate.due_date DESC, candidate.invoice_number),
        '[]'::jsonb
      )
      INTO selected_items
      FROM (
        SELECT
          invoice.due_date,
          invoice.invoice_number::text AS invoice_number,
          jsonb_build_object(
            'invoiceId', invoice.invoice_id,
            'invoiceNumber', invoice.invoice_number::text,
            'accountHolderRef', billing_account.account_holder_ref,
            'dueDate', to_char(invoice.due_date, 'YYYY-MM-DD'),
            'currency', invoice.currency,
            'totalMinor', invoice.total_minor::text,
            'balanceMinor', invoice.balance_minor::text,
            'status', invoice.status
          ) AS item
        FROM billing.invoice AS invoice
        JOIN billing.billing_account AS billing_account
          ON billing_account.tenant_id = invoice.tenant_id
         AND billing_account.legal_entity_id = invoice.legal_entity_id
         AND billing_account.billing_account_id = invoice.billing_account_id
        WHERE invoice.tenant_id = selected_tenant_id
          AND invoice.legal_entity_id = selected_legal_entity_id
        ORDER BY invoice.due_date DESC, invoice.invoice_number
        LIMIT 25
      ) AS candidate;
    ELSE
      SELECT COALESCE(
        jsonb_agg(
          candidate.item
          ORDER BY candidate.open_rank, candidate.opened_at DESC, candidate.cashier_session_id
        ),
        '[]'::jsonb
      )
      INTO selected_items
      FROM (
        SELECT
          CASE cashier.status WHEN 'open' THEN 0 ELSE 1 END AS open_rank,
          cashier.opened_at,
          cashier.cashier_session_id,
          jsonb_build_object(
            'cashierSessionId', cashier.cashier_session_id,
            'cashierId', cashier.cashier_id,
            'openedAt', to_char(
              cashier.opened_at AT TIME ZONE 'UTC',
              'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'
            ),
            'currency', cashier.currency,
            'expectedCashMinor', cashier.expected_cash_minor::text,
            'countedCashMinor', CASE
              WHEN cashier.counted_cash_minor IS NULL THEN NULL
              ELSE cashier.counted_cash_minor::text
            END,
            'varianceMinor', CASE
              WHEN cashier.variance_minor IS NULL THEN NULL
              ELSE cashier.variance_minor::text
            END,
            'status', cashier.status
          ) AS item
        FROM billing.cashier_session AS cashier
        WHERE cashier.tenant_id = selected_tenant_id
          AND cashier.legal_entity_id = selected_legal_entity_id
        ORDER BY
          CASE cashier.status WHEN 'open' THEN 0 ELSE 1 END,
          cashier.opened_at DESC,
          cashier.cashier_session_id
        LIMIT 25
      ) AS candidate;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'schemaVersion', 1,
    'role', selected_role_key,
    'route', p_route,
    'items', COALESCE(selected_items, '[]'::jsonb)
  );
END
$function$;

REVOKE ALL ON FUNCTION platform.resolve_operator_route_read(uuid, text) FROM PUBLIC, app_runtime;
GRANT EXECUTE ON FUNCTION platform.resolve_operator_route_read(uuid, text)
  TO app_production_runtime;

CREATE OR REPLACE FUNCTION platform.production_runtime_credential_ready()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, platform
AS $function$
DECLARE
  login_role_name text := session_user;
  login_role pg_roles%ROWTYPE;
  executable_security_definer_count bigint;
BEGIN
  SELECT *
  INTO login_role
  FROM pg_roles
  WHERE rolname = login_role_name;

  IF NOT FOUND
     OR NOT login_role.rolcanlogin
     OR login_role.rolsuper
     OR login_role.rolcreatedb
     OR login_role.rolcreaterole
     OR login_role.rolreplication
     OR login_role.rolbypassrls THEN
    RETURN false;
  END IF;

  IF NOT pg_has_role(login_role_name, 'app_production_runtime', 'MEMBER')
     OR pg_has_role(login_role_name, 'app_runtime', 'MEMBER') THEN
    RETURN false;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'neon_superuser')
     AND pg_has_role(login_role_name, 'neon_superuser', 'MEMBER') THEN
    RETURN false;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_class AS relation
    JOIN pg_namespace AS namespace ON namespace.oid = relation.relnamespace
    WHERE namespace.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
      AND namespace.nspname NOT LIKE 'pg_temp_%'
      AND namespace.nspname NOT LIKE 'pg_toast_temp_%'
      AND relation.relkind IN ('r', 'p', 'v', 'm', 'f')
      AND (
        has_table_privilege(login_role_name, relation.oid, 'SELECT')
        OR has_table_privilege(login_role_name, relation.oid, 'INSERT')
        OR has_table_privilege(login_role_name, relation.oid, 'UPDATE')
        OR has_table_privilege(login_role_name, relation.oid, 'DELETE')
      )
  ) THEN
    RETURN false;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_class AS sequence
    JOIN pg_namespace AS namespace ON namespace.oid = sequence.relnamespace
    WHERE namespace.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
      AND namespace.nspname NOT LIKE 'pg_temp_%'
      AND namespace.nspname NOT LIKE 'pg_toast_temp_%'
      AND sequence.relkind = 'S'
      AND (
        has_sequence_privilege(login_role_name, sequence.oid, 'USAGE')
        OR has_sequence_privilege(login_role_name, sequence.oid, 'SELECT')
        OR has_sequence_privilege(login_role_name, sequence.oid, 'UPDATE')
      )
  ) THEN
    RETURN false;
  END IF;

  SELECT count(*)
  INTO executable_security_definer_count
  FROM pg_proc AS callable
  JOIN pg_namespace AS namespace ON namespace.oid = callable.pronamespace
  WHERE callable.prosecdef
    AND namespace.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast', 'public')
    AND has_function_privilege(login_role_name, callable.oid, 'EXECUTE');

  IF executable_security_definer_count <> 20 THEN
    RETURN false;
  END IF;

  IF has_function_privilege(login_role_name, 'billing.allocate_document_number(uuid,text,text)', 'EXECUTE')
     OR has_function_privilege(login_role_name, 'ledger.close_period(uuid,text)', 'EXECUTE')
     OR has_function_privilege(login_role_name, 'ledger.post_journal_entry(uuid,text)', 'EXECUTE')
     OR has_function_privilege(login_role_name, 'ledger.reopen_period(uuid,text,text)', 'EXECUTE') THEN
    RETURN false;
  END IF;

  RETURN true;
END
$function$;

REVOKE ALL ON FUNCTION platform.production_runtime_credential_ready() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.production_runtime_credential_ready()
  TO app_production_runtime;

INSERT INTO platform.schema_migration (migration_id, stream_id, description)
VALUES (
  '202610060001_PROD-10_operator_route_reads',
  'PROD-10',
  'Database-owned production reads for interviews, invoices and cashier sessions'
)
ON CONFLICT (migration_id) DO NOTHING;
