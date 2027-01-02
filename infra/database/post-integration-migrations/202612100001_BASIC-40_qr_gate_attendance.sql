-- BASIC-40: Zero-Hardware QR Gate Attendance System
-- Follows BASIC-22 security invariants:
--   * ENABLE + FORCE ROW LEVEL SECURITY on all new tables
--   * REVOKE ALL FROM PUBLIC, app_runtime, app_production_runtime
--   * Immutable BEFORE UPDATE OR DELETE trigger on attendance.basic_gate_scan
--   * SECURITY DEFINER functions with strict SET search_path
--   * Asia/Dhaka date normalization and HMAC-SHA256 signed compact QR payloads
--   * Preserves teacher daily attendance finalization authority (gate scans are evidence only)

CREATE TABLE IF NOT EXISTS attendance.basic_gate_campus_key (
  tenant_id uuid NOT NULL,
  campus_id uuid NOT NULL,
  key_ref text NOT NULL DEFAULT 'v1' CHECK (key_ref ~ '^[a-z0-9_-]{1,24}$'),
  signing_secret text NOT NULL CHECK (char_length(signing_secret) >= 32),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, campus_id),
  FOREIGN KEY (tenant_id, campus_id) REFERENCES tenancy.campus(tenant_id, campus_id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS attendance.basic_gate_kiosk (
  tenant_id uuid NOT NULL,
  campus_id uuid NOT NULL,
  kiosk_id uuid NOT NULL DEFAULT gen_random_uuid(),
  label text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 80),
  token_sha256 text NOT NULL UNIQUE CHECK (token_sha256 ~ '^[a-f0-9]{64}$'),
  qr_signing_key_ref text NOT NULL DEFAULT 'v1' CHECK (qr_signing_key_ref ~ '^[a-z0-9_-]{1,24}$'),
  enabled boolean NOT NULL DEFAULT true,
  revoked_at timestamptz,
  last_seen_at timestamptz,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, kiosk_id),
  FOREIGN KEY (tenant_id, campus_id) REFERENCES tenancy.campus(tenant_id, campus_id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS basic_gate_kiosk_campus_idx
  ON attendance.basic_gate_kiosk (tenant_id, campus_id, created_at DESC);

CREATE TABLE IF NOT EXISTS attendance.basic_gate_scan (
  tenant_id uuid NOT NULL,
  campus_id uuid NOT NULL,
  kiosk_id uuid NOT NULL,
  scan_id uuid NOT NULL DEFAULT gen_random_uuid(),
  person_type text NOT NULL CHECK (person_type IN ('student', 'staff')),
  student_profile_id uuid,
  staff_id uuid,
  source_event_key text NOT NULL CHECK (source_event_key ~ '^qr:[a-f0-9]{64}$'),
  occurred_at timestamptz NOT NULL,
  scan_date date NOT NULL,
  direction text NOT NULL DEFAULT 'auto' CHECK (direction IN ('in', 'out', 'auto')),
  verification_method text NOT NULL DEFAULT 'qr_card' CHECK (verification_method IN ('qr_card')),
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, scan_id),
  UNIQUE (tenant_id, kiosk_id, source_event_key),
  CHECK (
    (person_type = 'student' AND student_profile_id IS NOT NULL AND staff_id IS NULL)
    OR (person_type = 'staff' AND staff_id IS NOT NULL AND student_profile_id IS NULL)
  ),
  FOREIGN KEY (tenant_id, kiosk_id) REFERENCES attendance.basic_gate_kiosk(tenant_id, kiosk_id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, campus_id) REFERENCES tenancy.campus(tenant_id, campus_id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, student_profile_id) REFERENCES student_lifecycle.student_profile(tenant_id, student_profile_id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, staff_id) REFERENCES hr.staff_profile(tenant_id, staff_id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS basic_gate_scan_campus_date_student_idx
  ON attendance.basic_gate_scan (tenant_id, campus_id, scan_date, student_profile_id)
  WHERE student_profile_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS basic_gate_scan_campus_date_staff_idx
  ON attendance.basic_gate_scan (tenant_id, campus_id, scan_date, staff_id)
  WHERE staff_id IS NOT NULL;

DO $fn$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['basic_gate_campus_key', 'basic_gate_kiosk', 'basic_gate_scan'] LOOP
    EXECUTE format('ALTER TABLE attendance.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE attendance.%I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I_tenant_isolation ON attendance.%I', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY %I_tenant_isolation ON attendance.%I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid)',
      tbl,
      tbl
    );
    EXECUTE format('REVOKE ALL ON attendance.%I FROM PUBLIC, app_runtime, app_production_runtime', tbl);
  END LOOP;
END
$fn$;

CREATE OR REPLACE FUNCTION attendance.reject_basic_gate_scan_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $fn$
BEGIN
  RAISE EXCEPTION 'gate scans are immutable';
END
$fn$;

DROP TRIGGER IF EXISTS basic_gate_scan_immutable ON attendance.basic_gate_scan;
CREATE TRIGGER basic_gate_scan_immutable
  BEFORE UPDATE OR DELETE ON attendance.basic_gate_scan
  FOR EACH ROW EXECUTE FUNCTION attendance.reject_basic_gate_scan_mutation();

-- Internal HMAC-SHA256 QR payload helper (v1.<short_code>.<16-hex-hmac>)
CREATE OR REPLACE FUNCTION attendance.basic_gate_qr_payload(p_secret text, p_short_code text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public
AS $fn$
  SELECT 'v1.' || p_short_code || '.' || substring(
    encode(
      public.hmac(convert_to(p_short_code, 'UTF8'), convert_to(p_secret, 'UTF8'), 'sha256'),
      'hex'
    )
    FROM 1 FOR 16
  );
$fn$;
REVOKE ALL ON FUNCTION attendance.basic_gate_qr_payload(text, text) FROM PUBLIC, app_runtime, app_production_runtime;

CREATE OR REPLACE FUNCTION attendance.basic_gate_ensure_campus_key(p_tenant_id uuid, p_campus_id uuid)
RETURNS text
LANGUAGE plpgsql
SET search_path = pg_catalog, attendance, public
AS $fn$
DECLARE
  secret_val text;
BEGIN
  SELECT k.signing_secret INTO secret_val
  FROM attendance.basic_gate_campus_key k
  WHERE k.tenant_id = p_tenant_id AND k.campus_id = p_campus_id;

  IF secret_val IS NULL THEN
    secret_val := encode(public.gen_random_bytes(32), 'hex');
    INSERT INTO attendance.basic_gate_campus_key(tenant_id, campus_id, key_ref, signing_secret)
    VALUES (p_tenant_id, p_campus_id, 'v1', secret_val)
    ON CONFLICT (tenant_id, campus_id) DO NOTHING;

    SELECT k.signing_secret INTO secret_val
    FROM attendance.basic_gate_campus_key k
    WHERE k.tenant_id = p_tenant_id AND k.campus_id = p_campus_id;
  END IF;

  RETURN secret_val;
END
$fn$;
REVOKE ALL ON FUNCTION attendance.basic_gate_ensure_campus_key(uuid, uuid) FROM PUBLIC, app_runtime, app_production_runtime;

-- 1. Admin Gate Kiosk Management (list / create / toggle / revoke)
CREATE OR REPLACE FUNCTION attendance.basic_gate_kiosk_manage(
  p_session uuid,
  p_action text,
  p_payload jsonb,
  p_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, platform, iam, tenancy, attendance, audit, public, pg_temp
AS $fn$
DECLARE
  ctx record;
  can_setup boolean;
  can_approve boolean;
  label_value text;
  kiosk_id_value uuid;
  enabled_value boolean;
  raw_token text;
  token_hash text;
  kiosk_row attendance.basic_gate_kiosk%ROWTYPE;
  kiosks jsonb;
  corr uuid := gen_random_uuid();
BEGIN
  SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'session-inactive');
  END IF;

  PERFORM set_config('app.tenant_id', ctx.tenant_id::text, true);

  can_setup := COALESCE((iam.evaluate_browser_permission(p_session, 'school.basic.setup')->>'allowed')::boolean, false);
  can_approve := COALESCE((iam.evaluate_browser_permission(p_session, 'attendance.daily.approve')->>'allowed')::boolean, false);
  IF NOT can_setup AND NOT can_approve THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'permission-denied');
  END IF;

  IF p_action = 'list' THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'kioskId', k.kiosk_id,
          'label', k.label,
          'enabled', k.enabled,
          'revokedAt', k.revoked_at,
          'lastSeenAt', k.last_seen_at,
          'createdAt', k.created_at
        )
        ORDER BY k.created_at DESC
      ),
      '[]'::jsonb
    )
    INTO kiosks
    FROM attendance.basic_gate_kiosk k
    WHERE k.tenant_id = ctx.tenant_id AND k.campus_id = ctx.campus_id;

    RETURN jsonb_build_object('ok', true, 'kiosks', kiosks);
  END IF;

  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid');
  END IF;

  IF p_action = 'create' THEN
    label_value := btrim(COALESCE(p_payload->>'label', ''));
    IF char_length(label_value) NOT BETWEEN 1 AND 80 THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'invalid');
    END IF;

    PERFORM attendance.basic_gate_ensure_campus_key(ctx.tenant_id, ctx.campus_id);
    raw_token := encode(public.gen_random_bytes(32), 'hex');
    token_hash := encode(public.digest(convert_to(raw_token, 'UTF8'), 'sha256'), 'hex');

    INSERT INTO attendance.basic_gate_kiosk(
      tenant_id, campus_id, label, token_sha256, qr_signing_key_ref, enabled, created_by
    )
    VALUES (
      ctx.tenant_id, ctx.campus_id, label_value, token_hash, 'v1', true, ctx.account_id
    )
    RETURNING * INTO kiosk_row;

    INSERT INTO audit.audit_event(
      tenant_id, actor_account_id, action, subject_type, subject_id, correlation_id, metadata
    )
    VALUES (
      ctx.tenant_id, ctx.account_id, 'attendance.gate_kiosk.create', 'basic_gate_kiosk',
      kiosk_row.kiosk_id::text, corr::text,
      jsonb_build_object('campusId', ctx.campus_id, 'label', kiosk_row.label)
    );

    -- Plaintext kioskToken is returned ONCE at creation time.
    RETURN jsonb_build_object(
      'ok', true,
      'kiosk', jsonb_build_object(
        'kioskId', kiosk_row.kiosk_id,
        'label', kiosk_row.label,
        'enabled', kiosk_row.enabled,
        'revokedAt', kiosk_row.revoked_at,
        'lastSeenAt', kiosk_row.last_seen_at,
        'createdAt', kiosk_row.created_at
      ),
      'kioskToken', raw_token
    );
  END IF;

  BEGIN
    kiosk_id_value := (p_payload->>'kioskId')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid');
  END;

  IF kiosk_id_value IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid');
  END IF;

  IF p_action = 'toggle' THEN
    IF jsonb_typeof(p_payload->'enabled') IS DISTINCT FROM 'boolean' THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'invalid');
    END IF;
    enabled_value := (p_payload->>'enabled')::boolean;

    UPDATE attendance.basic_gate_kiosk k
    SET enabled = enabled_value
    WHERE k.tenant_id = ctx.tenant_id
      AND k.campus_id = ctx.campus_id
      AND k.kiosk_id = kiosk_id_value
      AND k.revoked_at IS NULL
    RETURNING * INTO kiosk_row;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'scope-not-found');
    END IF;

    INSERT INTO audit.audit_event(
      tenant_id, actor_account_id, action, subject_type, subject_id, correlation_id, metadata
    )
    VALUES (
      ctx.tenant_id, ctx.account_id, 'attendance.gate_kiosk.toggle', 'basic_gate_kiosk',
      kiosk_row.kiosk_id::text, corr::text,
      jsonb_build_object('campusId', ctx.campus_id, 'enabled', kiosk_row.enabled)
    );

    RETURN jsonb_build_object(
      'ok', true,
      'kiosk', jsonb_build_object(
        'kioskId', kiosk_row.kiosk_id,
        'label', kiosk_row.label,
        'enabled', kiosk_row.enabled,
        'revokedAt', kiosk_row.revoked_at,
        'lastSeenAt', kiosk_row.last_seen_at,
        'createdAt', kiosk_row.created_at
      )
    );
  END IF;

  IF p_action = 'revoke' THEN
    UPDATE attendance.basic_gate_kiosk k
    SET enabled = false, revoked_at = COALESCE(k.revoked_at, clock_timestamp())
    WHERE k.tenant_id = ctx.tenant_id
      AND k.campus_id = ctx.campus_id
      AND k.kiosk_id = kiosk_id_value
    RETURNING * INTO kiosk_row;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'scope-not-found');
    END IF;

    INSERT INTO audit.audit_event(
      tenant_id, actor_account_id, action, subject_type, subject_id, correlation_id, metadata
    )
    VALUES (
      ctx.tenant_id, ctx.account_id, 'attendance.gate_kiosk.revoke', 'basic_gate_kiosk',
      kiosk_row.kiosk_id::text, corr::text,
      jsonb_build_object('campusId', ctx.campus_id, 'revokedAt', kiosk_row.revoked_at)
    );

    RETURN jsonb_build_object(
      'ok', true,
      'kiosk', jsonb_build_object(
        'kioskId', kiosk_row.kiosk_id,
        'label', kiosk_row.label,
        'enabled', kiosk_row.enabled,
        'revokedAt', kiosk_row.revoked_at,
        'lastSeenAt', kiosk_row.last_seen_at,
        'createdAt', kiosk_row.created_at
      )
    );
  END IF;

  RETURN jsonb_build_object('ok', false, 'reason', 'invalid');
END
$fn$;
REVOKE ALL ON FUNCTION attendance.basic_gate_kiosk_manage(uuid, text, jsonb, text) FROM PUBLIC, app_runtime;
GRANT EXECUTE ON FUNCTION attendance.basic_gate_kiosk_manage(uuid, text, jsonb, text) TO app_production_runtime;

-- 2. Gate Roster Readback (least-privilege kiosk token auth; offline cache download)
CREATE OR REPLACE FUNCTION attendance.basic_gate_roster(p_token_sha256 text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, platform, tenancy, attendance, academics, student_lifecycle, people, hr, integration_core, public, pg_temp
AS $fn$
DECLARE
  k attendance.basic_gate_kiosk%ROWTYPE;
  school_name text;
  campus_name text;
  secret_val text;
  today date;
  people_json jsonb;
  roster_version text;
BEGIN
  IF COALESCE(p_token_sha256, '') !~ '^[a-f0-9]{64}$' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'kiosk-denied');
  END IF;

  SELECT bk.* INTO k
  FROM attendance.basic_gate_kiosk bk
  WHERE bk.token_sha256 = p_token_sha256
    AND bk.enabled = true
    AND bk.revoked_at IS NULL;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'kiosk-denied');
  END IF;

  PERFORM set_config('app.tenant_id', k.tenant_id::text, true);

  SELECT t.display_name, c.name
  INTO school_name, campus_name
  FROM platform.tenant t
  JOIN tenancy.campus c USING (tenant_id)
  WHERE t.tenant_id = k.tenant_id
    AND c.campus_id = k.campus_id
    AND t.provisioning_status = 'active';

  IF school_name IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'kiosk-denied');
  END IF;

  today := (clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date;
  secret_val := attendance.basic_gate_ensure_campus_key(k.tenant_id, k.campus_id);

  UPDATE attendance.basic_gate_kiosk
  SET last_seen_at = clock_timestamp()
  WHERE tenant_id = k.tenant_id AND kiosk_id = k.kiosk_id;

  SELECT COALESCE(jsonb_agg(to_jsonb(q) ORDER BY q."personType", q."sectionLabel", q.roll NULLS LAST, q.name), '[]'::jsonb)
  INTO people_json
  FROM (
    SELECT
      sp.student_profile_id AS "personId",
      'student'::text AS "personType",
      attendance.basic_gate_qr_payload(secret_val, 's-' || replace(sp.student_profile_id::text, '-', '')) AS "qrCodePayload",
      concat_ws(' ', n.given_name, n.family_name) AS name,
      r.roll_number AS roll,
      s.section_title AS "sectionLabel",
      CASE WHEN p.date_of_birth IS NOT NULL THEN to_char(p.date_of_birth, 'MM-DD') ELSE NULL END AS "birthMonthDay",
      d.document_id AS "photoId",
      im.content_sha256 AS "photoVersion"
    FROM student_lifecycle.student_profile sp
    JOIN student_lifecycle.enrollment e
      ON e.tenant_id = sp.tenant_id
      AND e.student_profile_id = sp.student_profile_id
      AND e.campus_id = k.campus_id
      AND e.status = 'active'
      AND e.effective_to IS NULL
      AND e.effective_from <= today
    LEFT JOIN LATERAL (
      SELECT sr.section_id, sr.roll_number
      FROM academics.section_roster sr
      WHERE sr.tenant_id = sp.tenant_id
        AND sr.student_profile_id = sp.student_profile_id
        AND sr.left_on IS NULL
        AND sr.joined_on <= today
      ORDER BY sr.joined_on DESC
      LIMIT 1
    ) r ON true
    LEFT JOIN academics.class_section s
      ON s.tenant_id = sp.tenant_id AND s.section_id = r.section_id
    LEFT JOIN people.person p
      ON p.tenant_id = sp.tenant_id AND p.person_id = sp.person_id
    LEFT JOIN people.person_name n
      ON n.tenant_id = sp.tenant_id AND n.person_id = sp.person_id AND n.usage = 'legal' AND n.effective_to IS NULL
    LEFT JOIN student_lifecycle.profile_document d
      ON d.tenant_id = sp.tenant_id
      AND d.profile_kind = 'student'
      AND d.profile_id = sp.student_profile_id
      AND d.document_type = 'student-photo'
      AND d.valid_to IS NULL
      AND (d.valid_from IS NULL OR d.valid_from <= today)
    LEFT JOIN integration_core.basic_private_image im
      ON im.tenant_id = d.tenant_id AND im.document_id = d.document_id
    WHERE sp.tenant_id = k.tenant_id AND sp.status = 'active'

    UNION ALL

    SELECT
      h.staff_id AS "personId",
      'staff'::text AS "personType",
      attendance.basic_gate_qr_payload(secret_val, 't-' || replace(h.staff_id::text, '-', '')) AS "qrCodePayload",
      concat_ws(' ', n.given_name, n.family_name) AS name,
      NULL::integer AS roll,
      COALESCE(h.job_title, 'স্টাফ') AS "sectionLabel",
      CASE WHEN p.date_of_birth IS NOT NULL THEN to_char(p.date_of_birth, 'MM-DD') ELSE NULL END AS "birthMonthDay",
      NULL::uuid AS "photoId",
      NULL::text AS "photoVersion"
    FROM hr.staff_profile h
    LEFT JOIN people.person p
      ON p.tenant_id = h.tenant_id AND p.person_id::text = h.person_ref
    LEFT JOIN people.person_name n
      ON n.tenant_id = h.tenant_id AND n.person_id = p.person_id AND n.usage = 'legal' AND n.effective_to IS NULL
    WHERE h.tenant_id = k.tenant_id
      AND h.campus_id = k.campus_id
      AND h.employment_status IN ('active', 'on-leave')
  ) q;

  roster_version := substring(encode(public.digest(convert_to(people_json::text, 'UTF8'), 'sha256'), 'hex') FROM 1 FOR 16);

  RETURN jsonb_build_object(
    'ok', true,
    'kioskId', k.kiosk_id,
    'kioskLabel', k.label,
    'school', school_name,
    'campus', campus_name,
    'rosterVersion', roster_version,
    'people', people_json
  );
END
$fn$;
REVOKE ALL ON FUNCTION attendance.basic_gate_roster(text) FROM PUBLIC, app_runtime;
GRANT EXECUTE ON FUNCTION attendance.basic_gate_roster(text) TO app_production_runtime;

-- 3. Gate Photo Readback (least-privilege kiosk token auth; small JPEG avatar)
CREATE OR REPLACE FUNCTION attendance.basic_gate_photo(
  p_token_sha256 text,
  p_person_id uuid,
  p_photo_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, attendance, student_lifecycle, integration_core, public, pg_temp
AS $fn$
DECLARE
  k attendance.basic_gate_kiosk%ROWTYPE;
  today date;
  photo_bytes bytea;
  photo_sha text;
BEGIN
  IF COALESCE(p_token_sha256, '') !~ '^[a-f0-9]{64}$' OR p_person_id IS NULL OR p_photo_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'kiosk-denied');
  END IF;

  SELECT bk.* INTO k
  FROM attendance.basic_gate_kiosk bk
  WHERE bk.token_sha256 = p_token_sha256
    AND bk.enabled = true
    AND bk.revoked_at IS NULL;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'kiosk-denied');
  END IF;

  PERFORM set_config('app.tenant_id', k.tenant_id::text, true);
  today := (clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date;

  IF NOT EXISTS (
    SELECT 1
    FROM student_lifecycle.enrollment e
    WHERE e.tenant_id = k.tenant_id
      AND e.campus_id = k.campus_id
      AND e.student_profile_id = p_person_id
      AND e.status = 'active'
      AND e.effective_to IS NULL
      AND e.effective_from <= today
  ) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'scope-not-found');
  END IF;

  SELECT im.jpeg_bytes, im.content_sha256
  INTO photo_bytes, photo_sha
  FROM student_lifecycle.profile_document d
  JOIN integration_core.basic_private_image im USING (tenant_id, document_id)
  WHERE d.tenant_id = k.tenant_id
    AND d.profile_kind = 'student'
    AND d.profile_id = p_person_id
    AND d.document_type = 'student-photo'
    AND d.document_id = p_photo_id
    AND d.valid_to IS NULL
    AND (d.valid_from IS NULL OR d.valid_from <= today);

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'scope-not-found');
  END IF;

  RETURN jsonb_build_object('ok', true, 'jpeg', encode(photo_bytes, 'base64'), 'sha256', photo_sha);
END
$fn$;
REVOKE ALL ON FUNCTION attendance.basic_gate_photo(text, uuid, uuid) FROM PUBLIC, app_runtime;
GRANT EXECUTE ON FUNCTION attendance.basic_gate_photo(text, uuid, uuid) TO app_production_runtime;

-- 4. Gate Scan Batch Ingest (1-100 rows, <= 128 KiB, partial-reject safe, 100% idempotent)
CREATE OR REPLACE FUNCTION attendance.basic_gate_ingest(
  p_token_sha256 text,
  p_rows jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, attendance, tenancy, student_lifecycle, hr, public, pg_temp
AS $fn$
DECLARE
  k attendance.basic_gate_kiosk%ROWTYPE;
  secret_val text;
  row_value jsonb;
  idx integer := 0;
  key_value text;
  qr_value text;
  dir_value text;
  occurred timestamptz;
  day_value date;
  qr_parts text[];
  short_code text;
  expected_qr text;
  raw_hex text;
  person_uuid uuid;
  p_type text;
  accepted_count integer := 0;
  replayed_count integer := 0;
  rejected_list jsonb := '[]'::jsonb;
BEGIN
  IF COALESCE(p_token_sha256, '') !~ '^[a-f0-9]{64}$' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'kiosk-denied');
  END IF;

  SELECT bk.* INTO k
  FROM attendance.basic_gate_kiosk bk
  WHERE bk.token_sha256 = p_token_sha256
    AND bk.enabled = true
    AND bk.revoked_at IS NULL
  FOR UPDATE OF bk;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'kiosk-denied');
  END IF;

  PERFORM set_config('app.tenant_id', k.tenant_id::text, true);

  IF jsonb_typeof(p_rows) IS DISTINCT FROM 'array'
     OR octet_length(p_rows::text) > 131072
     OR jsonb_array_length(p_rows) NOT BETWEEN 1 AND 100 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid');
  END IF;

  secret_val := attendance.basic_gate_ensure_campus_key(k.tenant_id, k.campus_id);

  FOR row_value IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
    idx := idx + 1;
    key_value := row_value->>'sourceEventKey';
    qr_value := row_value->>'qrCodePayload';
    dir_value := COALESCE(row_value->>'direction', 'auto');

    IF jsonb_typeof(row_value) IS DISTINCT FROM 'object'
       OR COALESCE(key_value, '') !~ '^qr:[a-f0-9]{64}$'
       OR dir_value NOT IN ('in', 'out', 'auto')
       OR COALESCE(row_value->>'occurredAtUtc', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,3})?Z$' THEN
      rejected_list := rejected_list || jsonb_build_array(jsonb_build_object('index', idx - 1, 'sourceEventKey', key_value, 'reason', 'invalid-row'));
      CONTINUE;
    END IF;

    BEGIN
      occurred := (row_value->>'occurredAtUtc')::timestamptz;
    EXCEPTION WHEN OTHERS THEN
      rejected_list := rejected_list || jsonb_build_array(jsonb_build_object('index', idx - 1, 'sourceEventKey', key_value, 'reason', 'invalid-timestamp'));
      CONTINUE;
    END;

    IF occurred IS NULL OR occurred < '2020-01-01'::timestamptz OR occurred > clock_timestamp() + interval '10 minutes' THEN
      rejected_list := rejected_list || jsonb_build_array(jsonb_build_object('index', idx - 1, 'sourceEventKey', key_value, 'reason', 'timestamp-out-of-range'));
      CONTINUE;
    END IF;

    qr_parts := string_to_array(COALESCE(qr_value, ''), '.');
    IF array_length(qr_parts, 1) <> 3 OR qr_parts[1] <> 'v1' THEN
      rejected_list := rejected_list || jsonb_build_array(jsonb_build_object('index', idx - 1, 'sourceEventKey', key_value, 'reason', 'invalid-qr'));
      CONTINUE;
    END IF;

    short_code := qr_parts[2];
    expected_qr := attendance.basic_gate_qr_payload(secret_val, short_code);
    IF qr_value IS DISTINCT FROM expected_qr THEN
      rejected_list := rejected_list || jsonb_build_array(jsonb_build_object('index', idx - 1, 'sourceEventKey', key_value, 'reason', 'forged-qr'));
      CONTINUE;
    END IF;

    IF short_code ~ '^s-[0-9a-f]{32}$' THEN
      p_type := 'student';
      raw_hex := substring(short_code FROM 3);
    ELSIF short_code ~ '^t-[0-9a-f]{32}$' THEN
      p_type := 'staff';
      raw_hex := substring(short_code FROM 3);
    ELSE
      rejected_list := rejected_list || jsonb_build_array(jsonb_build_object('index', idx - 1, 'sourceEventKey', key_value, 'reason', 'invalid-qr'));
      CONTINUE;
    END IF;

    person_uuid := (
      substring(raw_hex FROM 1 FOR 8) || '-' ||
      substring(raw_hex FROM 9 FOR 4) || '-' ||
      substring(raw_hex FROM 13 FOR 4) || '-' ||
      substring(raw_hex FROM 17 FOR 4) || '-' ||
      substring(raw_hex FROM 21 FOR 12)
    )::uuid;

    day_value := (occurred AT TIME ZONE 'Asia/Dhaka')::date;

    IF p_type = 'student' THEN
      IF NOT EXISTS (
        SELECT 1 FROM student_lifecycle.enrollment e
        WHERE e.tenant_id = k.tenant_id
          AND e.campus_id = k.campus_id
          AND e.student_profile_id = person_uuid
          AND e.effective_from <= day_value
          AND (e.effective_to IS NULL OR e.effective_to >= day_value)
      ) THEN
        rejected_list := rejected_list || jsonb_build_array(jsonb_build_object('index', idx - 1, 'sourceEventKey', key_value, 'reason', 'inactive-enrollment'));
        CONTINUE;
      END IF;

      INSERT INTO attendance.basic_gate_scan(
        tenant_id, campus_id, kiosk_id, person_type, student_profile_id, staff_id,
        source_event_key, occurred_at, scan_date, direction, verification_method
      )
      VALUES (
        k.tenant_id, k.campus_id, k.kiosk_id, 'student', person_uuid, NULL,
        key_value, occurred, day_value, dir_value, 'qr_card'
      )
      ON CONFLICT (tenant_id, kiosk_id, source_event_key) DO NOTHING;

      IF FOUND THEN accepted_count := accepted_count + 1;
      ELSE replayed_count := replayed_count + 1;
      END IF;
    ELSE
      IF NOT EXISTS (
        SELECT 1 FROM hr.staff_profile h
        WHERE h.tenant_id = k.tenant_id
          AND h.campus_id = k.campus_id
          AND h.staff_id = person_uuid
          AND h.joined_on <= day_value
          AND h.employment_status IN ('active', 'on-leave')
      ) THEN
        rejected_list := rejected_list || jsonb_build_array(jsonb_build_object('index', idx - 1, 'sourceEventKey', key_value, 'reason', 'inactive-staff'));
        CONTINUE;
      END IF;

      INSERT INTO attendance.basic_gate_scan(
        tenant_id, campus_id, kiosk_id, person_type, student_profile_id, staff_id,
        source_event_key, occurred_at, scan_date, direction, verification_method
      )
      VALUES (
        k.tenant_id, k.campus_id, k.kiosk_id, 'staff', NULL, person_uuid,
        key_value, occurred, day_value, dir_value, 'qr_card'
      )
      ON CONFLICT (tenant_id, kiosk_id, source_event_key) DO NOTHING;

      IF FOUND THEN accepted_count := accepted_count + 1;
      ELSE replayed_count := replayed_count + 1;
      END IF;
    END IF;
  END LOOP;

  UPDATE attendance.basic_gate_kiosk
  SET last_seen_at = clock_timestamp()
  WHERE tenant_id = k.tenant_id AND kiosk_id = k.kiosk_id;

  RETURN jsonb_build_object(
    'ok', true,
    'accepted', accepted_count,
    'replayed', replayed_count,
    'rejected', rejected_list
  );
END
$fn$;
REVOKE ALL ON FUNCTION attendance.basic_gate_ingest(text, jsonb) FROM PUBLIC, app_runtime;
GRANT EXECUTE ON FUNCTION attendance.basic_gate_ingest(text, jsonb) TO app_production_runtime;

-- 5. Enhance daily attendance register readback with gateArrivalAt (Asia/Dhaka HH:mm)
CREATE OR REPLACE FUNCTION platform.basic_daily_attendance(p_session uuid,p_action text,p_payload jsonb,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,platform,iam,tenancy,attendance,academics,student_lifecycle,people,hr,audit,pg_temp AS $fn$
DECLARE ctx record; staff_id_value uuid; actor uuid; zone text; today date; day_value date; month_value date; section_value uuid; sec academics.class_section%ROWTYPE;
 is_approver boolean; can_take boolean; session_row attendance.attendance_session%ROWTYPE; policy_id uuid; policy_count integer; roster jsonb; lines jsonb;
 cmd text; digest_value text; previous platform.operator_domain_command_receipt%ROWTYPE; req platform.operator_domain_command_receipt%ROWTYPE;
 result jsonb; corr uuid:=gen_random_uuid(); evidence uuid; command_id_value uuid:=gen_random_uuid(); rev bigint; code_id uuid; line_value jsonb; student_value uuid; mark_value text; reason_value text; req_id uuid; record_row attendance.attendance_record%ROWTYPE; current_code uuid; current_version bigint;
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 actor:=ctx.account_id;
 SELECT c.time_zone INTO zone FROM tenancy.campus c WHERE c.tenant_id=ctx.tenant_id AND c.campus_id=ctx.campus_id;
 IF zone IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 today:=(clock_timestamp() AT TIME ZONE zone)::date;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 is_approver:=ctx.assurance_level='aal2' AND COALESCE((iam.evaluate_browser_permission(p_session,'attendance.daily.approve')->>'allowed')::boolean,false);
 can_take:=COALESCE((iam.evaluate_browser_permission(p_session,'attendance.take')->>'allowed')::boolean,false);
 IF can_take THEN
   SELECT CASE WHEN count(*)=1 THEN min(h.staff_id::text)::uuid END INTO staff_id_value
   FROM iam.person_link l JOIN people.person p USING(tenant_id,person_id) JOIN hr.staff_profile h ON h.tenant_id=l.tenant_id AND h.person_ref=l.person_id::text
   WHERE l.tenant_id=ctx.tenant_id AND l.account_id=actor AND p.status='active' AND h.campus_id=ctx.campus_id AND h.employment_status='active';
   can_take:=staff_id_value IS NOT NULL;
 END IF;
 IF NOT can_take AND NOT is_approver THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 IF p_action='sections' THEN
  RETURN jsonb_build_object('ok',true,'date',today,'canTake',can_take,'canApprove',is_approver,'sections',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',s.section_id,'name',s.section_title) ORDER BY s.section_title) FROM academics.class_section s WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND s.publication_state='published' AND (is_approver OR EXISTS(SELECT 1 FROM academics.staff_assignment a WHERE a.tenant_id=s.tenant_id AND a.section_id=s.section_id AND a.staff_profile_id=staff_id_value AND a.assignment_role IN('teacher','co-teacher') AND a.effective_from<=today AND (a.effective_to IS NULL OR a.effective_to>=today)))),'[]'));
 END IF;
 BEGIN
  section_value:=(p_payload->>'sectionId')::uuid;
  IF p_action='monthly' THEN
    IF COALESCE(p_payload->>'month','') !~ '^[0-9]{4}-[0-9]{2}$' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
    month_value:=((p_payload->>'month')||'-01')::date; day_value:=least(today,(month_value+interval '1 month - 1 day')::date);
  ELSE day_value:=(p_payload->>'date')::date; END IF;
 EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END;
 IF day_value IS NULL OR day_value>today OR section_value IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 SELECT s.* INTO sec FROM academics.class_section s JOIN academics.academic_year y USING(tenant_id,academic_year_id) JOIN academics.academic_term term ON term.tenant_id=s.tenant_id AND term.term_id=s.term_id
 WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND s.section_id=section_value AND s.publication_state='published' AND day_value BETWEEN greatest(y.starts_on,term.starts_on) AND least(y.ends_on,term.ends_on)
 AND ((is_approver AND p_action IN('register','monthly','correct-approve')) OR EXISTS(SELECT 1 FROM academics.staff_assignment a WHERE a.tenant_id=s.tenant_id AND a.section_id=s.section_id AND a.staff_profile_id=staff_id_value AND a.assignment_role IN('teacher','co-teacher') AND a.effective_from<=COALESCE(month_value,day_value) AND (a.effective_to IS NULL OR a.effective_to>=day_value)));
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 IF p_action='monthly' THEN
  RETURN jsonb_build_object('ok',true,'month',to_char(month_value,'YYYY-MM'),'rows',COALESCE((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.name,q."studentId") FROM (
    SELECT r.student_profile_id AS "studentId",concat_ws(' ',n.given_name,n.family_name) AS name,count(*) FILTER(WHERE c.meaning='present') AS present,count(*) FILTER(WHERE c.meaning='absent') AS absent,count(*) FILTER(WHERE c.meaning='excused') AS excused,count(*) FILTER(WHERE c.meaning='late') AS late,count(*) FILTER(WHERE c.meaning='remote') AS remote,count(*) AS days
    FROM attendance.attendance_session s JOIN attendance.attendance_record r USING(tenant_id,session_id)
    LEFT JOIN LATERAL(SELECT a.replacement_attendance_code_id FROM attendance.attendance_amendment a WHERE a.tenant_id=r.tenant_id AND a.attendance_record_id=r.attendance_record_id ORDER BY a.replacement_version DESC LIMIT 1) a ON true
    JOIN attendance.attendance_code c ON c.tenant_id=r.tenant_id AND c.attendance_code_id=COALESCE(a.replacement_attendance_code_id,r.attendance_code_id)
    JOIN student_lifecycle.student_profile sp ON sp.tenant_id=r.tenant_id AND sp.student_profile_id=r.student_profile_id LEFT JOIN people.person_name n ON n.tenant_id=sp.tenant_id AND n.person_id=sp.person_id AND n.usage='legal' AND n.effective_to IS NULL
    WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND s.section_id=section_value AND s.daily_policy_version_id IS NOT NULL AND s.session_state='finalized' AND s.local_date BETWEEN month_value AND day_value
    GROUP BY r.student_profile_id,n.given_name,n.family_name) q),'[]'));
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|daily-attendance|'||section_value::text||'|'||day_value::text,0));
 SELECT * INTO session_row FROM attendance.attendance_session s WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND s.section_id=section_value AND s.local_date=day_value AND s.daily_policy_version_id IS NOT NULL FOR UPDATE;
 IF session_row.session_id IS NULL THEN
  SELECT COALESCE(jsonb_agg(DISTINCT r.student_profile_id ORDER BY r.student_profile_id),'[]') INTO roster FROM academics.section_roster r JOIN student_lifecycle.enrollment e ON e.tenant_id=r.tenant_id AND e.enrollment_id=r.enrollment_id AND e.student_profile_id=r.student_profile_id
  WHERE r.tenant_id=ctx.tenant_id AND r.section_id=section_value AND r.joined_on<=day_value AND (r.left_on IS NULL OR r.left_on>=day_value) AND e.campus_id=ctx.campus_id AND e.effective_from<=day_value AND (e.effective_to IS NULL OR e.effective_to>=day_value);
  SELECT count(*),min(p.policy_version_id::text)::uuid INTO policy_count,policy_id FROM attendance.attendance_policy_version p WHERE p.tenant_id=ctx.tenant_id AND p.publication_state='published'
  AND NOT EXISTS(SELECT 1 FROM unnest(ARRAY['present','absent','excused']) m(meaning) WHERE (SELECT count(*) FROM attendance.attendance_code c WHERE c.tenant_id=p.tenant_id AND c.policy_version_id=p.policy_version_id AND c.meaning=m.meaning AND NOT c.requires_reason)<>1);
 ELSE roster:=session_row.roster_student_ids; policy_id:=session_row.daily_policy_version_id; policy_count:=1; END IF;
 IF p_action='register' THEN
   RETURN jsonb_build_object('ok',true,'date',day_value,'sectionId',section_value,'sessionId',session_row.session_id,'version',COALESCE(session_row.version,0),'state',COALESCE(session_row.session_state,'open'),'policyReady',policy_count=1,
    'students',COALESCE((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.roll NULLS LAST,q.name,q."studentId") FROM (
      SELECT
        sp.student_profile_id AS "studentId",
        concat_ws(' ',n.given_name,n.family_name) AS name,
        (SELECT r.roll_number FROM academics.section_roster r WHERE r.tenant_id=sp.tenant_id AND r.section_id=section_value AND r.student_profile_id=sp.student_profile_id AND r.joined_on<=day_value ORDER BY r.joined_on DESC LIMIT 1) AS roll,
        c.meaning AS mark,
        COALESCE(a.replacement_version,r.version,0) AS version,
        (
          SELECT to_char(min(gs.occurred_at) AT TIME ZONE 'Asia/Dhaka', 'HH24:MI')
          FROM attendance.basic_gate_scan gs
          WHERE gs.tenant_id = ctx.tenant_id
            AND gs.campus_id = ctx.campus_id
            AND gs.student_profile_id = sp.student_profile_id
            AND gs.scan_date = day_value
        ) AS "gateArrivalAt"
      FROM jsonb_array_elements_text(roster) j JOIN student_lifecycle.student_profile sp ON sp.tenant_id=ctx.tenant_id AND sp.student_profile_id=j.value::uuid
      LEFT JOIN people.person_name n ON n.tenant_id=sp.tenant_id AND n.person_id=sp.person_id AND n.usage='legal' AND n.effective_to IS NULL
      LEFT JOIN attendance.attendance_record r ON r.tenant_id=sp.tenant_id AND r.student_profile_id=sp.student_profile_id AND r.session_id=session_row.session_id
      LEFT JOIN LATERAL(SELECT a.replacement_attendance_code_id,a.replacement_version FROM attendance.attendance_amendment a WHERE a.tenant_id=r.tenant_id AND a.attendance_record_id=r.attendance_record_id ORDER BY a.replacement_version DESC LIMIT 1) a ON true
      LEFT JOIN attendance.attendance_code c ON c.tenant_id=sp.tenant_id AND c.attendance_code_id=COALESCE(a.replacement_attendance_code_id,r.attendance_code_id)) q),'[]'),
    'corrections',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',r.command_id,'studentId',r.response_body->>'studentId','mark',r.response_body->>'mark','reason',r.response_body->>'reasonText','own',r.actor_account_id=actor,'approved',EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt a WHERE a.tenant_id=r.tenant_id AND a.command_type='attendance.daily.correct.approve' AND a.response_body->>'requestId'=r.command_id::text))) FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=ctx.tenant_id AND r.campus_id=ctx.campus_id AND r.command_type='attendance.daily.correct.request' AND r.domain_evidence_id=session_row.session_id),'[]'));
 END IF;
 cmd:=CASE p_action WHEN 'save' THEN 'attendance.daily.save' WHEN 'submit' THEN 'attendance.daily.submit' WHEN 'correct-request' THEN 'attendance.daily.correct.request' WHEN 'correct-approve' THEN 'attendance.daily.correct.approve' END;
 IF cmd IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 IF (p_action='correct-approve' AND NOT is_approver) OR (p_action<>'correct-approve' AND NOT can_take) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 digest_value:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
 SELECT * INTO previous FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=ctx.tenant_id AND r.membership_id=ctx.membership_id AND r.campus_id=ctx.campus_id AND r.command_type=cmd AND r.idempotency_key=p_key;
 IF FOUND THEN IF previous.request_hash<>digest_value THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF; RETURN previous.response_body||jsonb_build_object('replayed',true); END IF;
 IF p_action IN('save','submit') THEN
   IF COALESCE(p_payload->>'version','') !~ '^[0-9]{1,12}$' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   rev:=(p_payload->>'version')::bigint;
   IF COALESCE(session_row.version,0)<>rev OR session_row.session_state='finalized' THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
   IF policy_count<>1 OR jsonb_array_length(roster) NOT BETWEEN 1 AND 500 THEN RETURN jsonb_build_object('ok',false,'reason','attendance-config-required'); END IF;
   lines:=p_payload->'lines';
   IF jsonb_typeof(lines) IS DISTINCT FROM 'array' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   IF jsonb_array_length(lines)>500 OR (p_action='submit' AND jsonb_array_length(lines)<>jsonb_array_length(roster)) THEN RETURN jsonb_build_object('ok',false,'reason','incomplete'); END IF;
   IF EXISTS(SELECT 1 FROM jsonb_array_elements(lines) l WHERE NOT COALESCE(roster ? (l->>'studentId'),false) OR COALESCE(l->>'mark','') NOT IN('present','absent','excused') OR (SELECT count(*) FROM attendance.attendance_code c WHERE c.tenant_id=ctx.tenant_id AND c.policy_version_id=policy_id AND c.meaning=l->>'mark' AND NOT c.requires_reason)<>1) OR (SELECT count(DISTINCT l->>'studentId') FROM jsonb_array_elements(lines) l)<>jsonb_array_length(lines) THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   IF session_row.session_id IS NULL THEN
     INSERT INTO attendance.attendance_session(tenant_id,section_id,campus_id,local_date,starts_at,ends_at,timezone,roster_student_ids,daily_policy_version_id)
     VALUES(ctx.tenant_id,section_value,ctx.campus_id,day_value,'00:00','23:59:59',zone,roster,policy_id) RETURNING * INTO session_row;
   END IF;
   DELETE FROM attendance.attendance_record r WHERE r.tenant_id=ctx.tenant_id AND r.session_id=session_row.session_id AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(lines) l WHERE l->>'studentId'=r.student_profile_id::text);
   FOR line_value IN SELECT value FROM jsonb_array_elements(lines) LOOP
     student_value:=(line_value->>'studentId')::uuid;
     SELECT c.attendance_code_id INTO code_id FROM attendance.attendance_code c WHERE c.tenant_id=ctx.tenant_id AND c.policy_version_id=policy_id AND c.meaning=line_value->>'mark';
     INSERT INTO attendance.attendance_record(tenant_id,client_record_id,session_id,student_profile_id,attendance_code_id,record_source,recorded_by)
     VALUES(ctx.tenant_id,'daily:'||session_row.session_id::text||':'||student_value::text,session_row.session_id,student_value,code_id,'teacher',staff_id_value)
     ON CONFLICT(tenant_id,session_id,student_profile_id) DO UPDATE SET attendance_code_id=EXCLUDED.attendance_code_id,recorded_by=EXCLUDED.recorded_by,recorded_at=clock_timestamp(),version=attendance.attendance_record.version+1;
   END LOOP;
   IF p_action='submit' THEN INSERT INTO attendance.attendance_finalization(tenant_id,session_id,finalized_by) VALUES(ctx.tenant_id,session_row.session_id,staff_id_value); END IF;
   UPDATE attendance.attendance_session SET version=version+1,session_state=CASE WHEN p_action='submit' THEN 'finalized' ELSE 'open' END WHERE tenant_id=ctx.tenant_id AND session_id=session_row.session_id RETURNING version INTO rev;
   evidence:=session_row.session_id;result:=jsonb_build_object('ok',true,'sessionId',evidence,'version',rev,'state',CASE WHEN p_action='submit' THEN 'finalized' ELSE 'open' END);
 ELSE
   IF session_row.session_state IS DISTINCT FROM 'finalized' THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
   IF p_action='correct-request' THEN
     student_value:=(p_payload->>'studentId')::uuid;mark_value:=p_payload->>'mark';reason_value:=trim(p_payload->>'reason');
     IF COALESCE(p_payload->>'version','') !~ '^[0-9]{1,12}$' OR reason_value IS NULL OR length(reason_value) NOT BETWEEN 3 AND 500 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
     rev:=(p_payload->>'version')::bigint;
   ELSE
     req_id:=(p_payload->>'requestId')::uuid;
     SELECT * INTO req FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=ctx.tenant_id AND r.campus_id=ctx.campus_id AND r.command_id=req_id AND r.command_type='attendance.daily.correct.request' AND r.domain_evidence_id=session_row.session_id;
     IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
     IF req.actor_account_id=actor THEN RETURN jsonb_build_object('ok',false,'reason','independent-approval-required'); END IF;
     IF EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=ctx.tenant_id AND r.command_type='attendance.daily.correct.approve' AND r.response_body->>'requestId'=req_id::text) THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
     student_value:=(req.response_body->>'studentId')::uuid;mark_value:=req.response_body->>'mark';reason_value:=req.response_body->>'reasonText';rev:=(req.response_body->>'version')::bigint;
   END IF;
   SELECT * INTO record_row FROM attendance.attendance_record r WHERE r.tenant_id=ctx.tenant_id AND r.session_id=session_row.session_id AND r.student_profile_id=student_value;
   IF NOT FOUND OR COALESCE(mark_value,'') NOT IN('present','absent','excused') THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   SELECT a.replacement_attendance_code_id,a.replacement_version INTO current_code,current_version FROM attendance.attendance_amendment a WHERE a.tenant_id=ctx.tenant_id AND a.attendance_record_id=record_row.attendance_record_id ORDER BY a.replacement_version DESC LIMIT 1;
   current_code:=COALESCE(current_code,record_row.attendance_code_id);current_version:=COALESCE(current_version,record_row.version);
   SELECT CASE WHEN count(*)=1 THEN min(c.attendance_code_id::text)::uuid END INTO code_id FROM attendance.attendance_code c WHERE c.tenant_id=ctx.tenant_id AND c.policy_version_id=policy_id AND c.meaning=mark_value;
   IF code_id IS NULL OR code_id=current_code OR current_version<>rev THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
   evidence:=session_row.session_id;
   IF p_action='correct-request' THEN
     result:=jsonb_build_object('ok',true,'id',command_id_value,'studentId',student_value,'mark',mark_value,'reasonText',reason_value,'version',rev,'state','pending');
   ELSE
     INSERT INTO attendance.attendance_amendment(tenant_id,attendance_record_id,previous_attendance_code_id,replacement_attendance_code_id,previous_version,replacement_version,reason,approved_by,amended_by)
     VALUES(ctx.tenant_id,record_row.attendance_record_id,current_code,code_id,current_version,current_version+1,reason_value,actor,req.actor_account_id);
     result:=jsonb_build_object('ok',true,'requestId',req_id,'version',current_version+1,'state','approved');
   END IF;
 END IF;
 result:=result||jsonb_build_object('replayed',false);
 INSERT INTO platform.operator_domain_command_receipt(command_id,tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id)
 VALUES(command_id_value,ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,actor,cmd,p_key,digest_value,evidence,result,corr);
 INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata)
 VALUES(ctx.tenant_id,actor,cmd,'attendance_session',evidence::text,corr::text,jsonb_build_object('campusId',ctx.campus_id,'sectionId',section_value,'date',day_value,'commandId',command_id_value));
 RETURN result;
 EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN jsonb_build_object('ok',false,'reason','invalid');
 WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
END $fn$;

-- 6. Enhance student cards list readback with HMAC-signed qrCodePayload
CREATE OR REPLACE FUNCTION platform.basic_student_cards(p_session uuid,p_action text,p_payload jsonb,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,platform,iam,tenancy,attendance,student_lifecycle,academics,people,integration_core,audit,public,pg_temp AS $fn$
DECLARE ctx record; school text; campus_name text; zone text; today date; section_value uuid; student_value uuid; photo_value uuid; expected uuid; photo_bytes bytea; photo_sha text; previous platform.operator_domain_command_receipt%ROWTYPE; digest_value text; doc_value uuid; corr uuid:=gen_random_uuid(); result jsonb; total integer; cards jsonb; secret_val text;
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 IF NOT COALESCE((iam.evaluate_browser_permission(p_session,'sis.office.register')->>'allowed')::boolean,false) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 SELECT t.display_name,c.name,c.time_zone INTO school,campus_name,zone FROM platform.tenant t JOIN tenancy.campus c USING(tenant_id) WHERE t.tenant_id=ctx.tenant_id AND c.campus_id=ctx.campus_id AND t.provisioning_status='active';
 IF school IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 today:=(clock_timestamp() AT TIME ZONE zone)::date;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 section_value:=NULLIF(p_payload->>'sectionId','')::uuid;
 student_value:=NULLIF(p_payload->>'studentId','')::uuid;
 IF section_value IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 IF NOT EXISTS(SELECT 1 FROM academics.class_section s WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND s.section_id=section_value AND s.publication_state='published') THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 IF p_action='list' THEN
   secret_val := attendance.basic_gate_ensure_campus_key(ctx.tenant_id, ctx.campus_id);
   SELECT count(*),COALESCE(jsonb_agg(to_jsonb(q) ORDER BY q.roll NULLS LAST,q."studentNumber",q."studentId"),'[]') INTO total,cards FROM (
    SELECT
      sp.student_profile_id AS "studentId",
      concat_ws(' ',n.given_name,n.family_name) AS name,
      i.identifier_value::text AS "studentNumber",
      r.roll_number AS roll,
      s.section_title AS section,
      y.year_name AS year,
      d.document_id AS "photoId",
      im.document_id IS NOT NULL AS "photoReady",
      attendance.basic_gate_qr_payload(secret_val, 's-' || replace(sp.student_profile_id::text, '-', '')) AS "qrCodePayload"
    FROM academics.section_roster r JOIN academics.class_section s USING(tenant_id,section_id) JOIN academics.academic_year y USING(tenant_id,academic_year_id)
    JOIN student_lifecycle.student_profile sp USING(tenant_id,student_profile_id)
    JOIN student_lifecycle.enrollment e ON e.tenant_id=r.tenant_id AND e.enrollment_id=r.enrollment_id AND e.student_profile_id=r.student_profile_id
    LEFT JOIN people.person_name n ON n.tenant_id=sp.tenant_id AND n.person_id=sp.person_id AND n.usage='legal' AND n.effective_to IS NULL
    LEFT JOIN LATERAL(SELECT pi.identifier_value FROM student_lifecycle.profile_identifier pi WHERE pi.tenant_id=sp.tenant_id AND pi.profile_kind='student' AND pi.profile_id=sp.student_profile_id AND (pi.campus_id IS NULL OR pi.campus_id=ctx.campus_id) AND pi.effective_to IS NULL ORDER BY (pi.identifier_type='school-student-number') DESC,pi.effective_from DESC,pi.profile_identifier_id LIMIT 1) i ON true
    LEFT JOIN student_lifecycle.profile_document d ON d.tenant_id=sp.tenant_id AND d.profile_kind='student' AND d.profile_id=sp.student_profile_id AND d.document_type='student-photo' AND d.valid_to IS NULL AND (d.valid_from IS NULL OR d.valid_from<=today)
    LEFT JOIN integration_core.basic_private_image im ON im.tenant_id=d.tenant_id AND im.document_id=d.document_id
    WHERE r.tenant_id=ctx.tenant_id AND r.section_id=section_value AND r.left_on IS NULL AND r.joined_on<=today AND e.campus_id=ctx.campus_id AND e.status='active' AND e.effective_to IS NULL AND e.effective_from<=today AND sp.status='active' AND (student_value IS NULL OR sp.student_profile_id=student_value)
    ORDER BY r.roll_number NULLS LAST,sp.student_profile_id LIMIT 501
   ) q;
   IF total>500 THEN RETURN jsonb_build_object('ok',false,'reason','card-batch-limit'); END IF;
   IF student_value IS NOT NULL AND total<>1 THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
   RETURN jsonb_build_object('ok',true,'school',school,'campus',campus_name,'cards',cards);
 END IF;
 IF student_value IS NULL OR p_action NOT IN('photo','upload') THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 IF NOT EXISTS(SELECT 1 FROM academics.section_roster r JOIN student_lifecycle.student_profile sp USING(tenant_id,student_profile_id) JOIN student_lifecycle.enrollment e ON e.tenant_id=r.tenant_id AND e.enrollment_id=r.enrollment_id AND e.student_profile_id=r.student_profile_id WHERE r.tenant_id=ctx.tenant_id AND r.section_id=section_value AND r.student_profile_id=student_value AND r.left_on IS NULL AND r.joined_on<=today AND sp.status='active' AND e.campus_id=ctx.campus_id AND e.status='active' AND e.effective_to IS NULL AND e.effective_from<=today) THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 IF p_action='photo' THEN
   SELECT im.jpeg_bytes,im.content_sha256 INTO photo_bytes,photo_sha FROM student_lifecycle.profile_document d JOIN integration_core.basic_private_image im USING(tenant_id,document_id)
   WHERE d.tenant_id=ctx.tenant_id AND d.profile_kind='student' AND d.profile_id=student_value AND d.document_type='student-photo' AND d.valid_to IS NULL AND (d.valid_from IS NULL OR d.valid_from<=today) AND d.document_id=(p_payload->>'photoId')::uuid;
   IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
   RETURN jsonb_build_object('ok',true,'jpeg',encode(photo_bytes,'base64'),'sha256',photo_sha);
 END IF;
 IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' OR NOT (p_payload ? 'expectedPhotoId') OR COALESCE(length(p_payload->>'jpeg'),0) NOT BETWEEN 24 AND 273068 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 photo_bytes:=decode(p_payload->>'jpeg','base64');
 IF octet_length(photo_bytes) NOT BETWEEN 16 AND 204800 OR substring(photo_bytes from 1 for 3)<>decode('ffd8ff','hex') OR substring(photo_bytes from octet_length(photo_bytes)-1 for 2)<>decode('ffd9','hex') THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 expected:=NULLIF(p_payload->>'expectedPhotoId','')::uuid;
 digest_value:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|student-photo|'||student_value::text,0));
 SELECT * INTO previous FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=ctx.tenant_id AND r.membership_id=ctx.membership_id AND r.campus_id=ctx.campus_id AND r.command_type='sis.office.student.photo' AND r.idempotency_key=p_key;
 IF FOUND THEN IF previous.request_hash<>digest_value THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF; RETURN previous.response_body||jsonb_build_object('replayed',true); END IF;
 SELECT d.document_id INTO photo_value FROM student_lifecycle.profile_document d WHERE d.tenant_id=ctx.tenant_id AND d.profile_kind='student' AND d.profile_id=student_value AND d.document_type='student-photo' AND d.valid_to IS NULL FOR UPDATE;
 IF photo_value IS DISTINCT FROM expected THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 IF photo_value IS NOT NULL AND NOT EXISTS(SELECT 1 FROM integration_core.basic_private_image im WHERE im.tenant_id=ctx.tenant_id AND im.document_id=photo_value) THEN RETURN jsonb_build_object('ok',false,'reason','existing-photo-review'); END IF;
 doc_value:=gen_random_uuid();photo_sha:=encode(public.digest(photo_bytes,'sha256'),'hex');
 INSERT INTO integration_core.document_object(tenant_id,document_id,object_key,content_type,scan_status)
 VALUES(ctx.tenant_id,doc_value,'postgres:basic-student-photo:'||doc_value::text,'image/jpeg','pending');
 INSERT INTO integration_core.basic_private_image(tenant_id,document_id,jpeg_bytes,content_sha256) VALUES(ctx.tenant_id,doc_value,photo_bytes,photo_sha);
 IF photo_value IS NOT NULL THEN
   UPDATE student_lifecycle.profile_document SET valid_to=today WHERE tenant_id=ctx.tenant_id AND profile_kind='student' AND profile_id=student_value AND document_id=photo_value AND document_type='student-photo' AND valid_to IS NULL;
   DELETE FROM integration_core.basic_private_image WHERE tenant_id=ctx.tenant_id AND document_id=photo_value;
 END IF;
 INSERT INTO student_lifecycle.profile_document(tenant_id,profile_kind,profile_id,document_id,document_type,visibility,valid_from)
 VALUES(ctx.tenant_id,'student',student_value,doc_value,'student-photo','restricted',today);
 result:=jsonb_build_object('ok',true,'photoId',doc_value,'replayed',false);
 INSERT INTO platform.operator_domain_command_receipt(tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id)
 VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,'sis.office.student.photo',p_key,digest_value,doc_value,result,corr);
 INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata)
 VALUES(ctx.tenant_id,ctx.account_id,'sis.office.student.photo','student_profile',student_value::text,corr::text,jsonb_build_object('campusId',ctx.campus_id,'documentId',doc_value,'replacedDocumentId',photo_value));
 RETURN result;
 EXCEPTION WHEN invalid_text_representation OR invalid_parameter_value OR numeric_value_out_of_range THEN RETURN jsonb_build_object('ok',false,'reason','invalid');
 WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
END $fn$;

INSERT INTO platform.schema_migration(migration_id, stream_id, description)
VALUES (
  '202612100001_BASIC-40_qr_gate_attendance',
  'BASIC-40',
  'Zero-hardware QR gate kiosks, immutable gate scans, HMAC-signed ID card QR payloads, and daily attendance arrival readback'
)
ON CONFLICT (migration_id) DO NOTHING;
