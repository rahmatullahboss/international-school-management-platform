-- BASIC-39: Bangladesh-First Universal School & Madrasa V1 Modules
-- Adds:
-- 1. Student residency_status, room_bed_label, fee_category columns on student_lifecycle.student_profile (idempotent)
-- 2. billing.institution_donations (Lillah, Zakat, Sadaqah, Fitrah, Qurbani Skin, General, Development)
-- 3. academics.hifz_progress_logs (Sabaq, Sat-Sabaq, Amukhta, Completed Para 1-30, Ustaz remarks)
-- 4. tenancy.boarding_allocations (no bed overbooking) & tenancy.boarding_khuruj_logs (leave check-out/return)
-- 5. comms.institution_notices & comms.sms_delivery_logs (Notice Center & BD SMS Gateway audit)
-- Strict tenant isolation: ENABLE + FORCE ROW LEVEL SECURITY + REVOKE direct runtime writes on all new tables.

-- 1. Extend student_lifecycle.student_profile with residency & fee concession attributes
ALTER TABLE student_lifecycle.student_profile
  ADD COLUMN IF NOT EXISTS residency_status text NOT NULL DEFAULT 'day_scholar'
    CHECK (residency_status IN ('day_scholar', 'boarding')),
  ADD COLUMN IF NOT EXISTS room_bed_label text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS fee_category text NOT NULL DEFAULT 'regular'
    CHECK (fee_category IN ('regular', 'half_free', 'full_free', 'lillah_orphan'));

-- 2. Donations, Lillah, Zakat & Sadaqah Fund Ledger (separate from tuition revenue)
CREATE TABLE IF NOT EXISTS billing.institution_donations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  campus_id uuid NOT NULL,
  receipt_number text NOT NULL,
  donor_name text NOT NULL CHECK (char_length(btrim(donor_name)) BETWEEN 1 AND 160),
  donor_phone text NOT NULL DEFAULT '',
  fund_type text NOT NULL CHECK (
    fund_type IN (
      'general_fund',
      'lillah_boarding',
      'zakat',
      'sadaqah',
      'fitrah',
      'qurbani_skin',
      'development'
    )
  ),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  payment_mode text NOT NULL CHECK (payment_mode IN ('cash', 'bkash_manual', 'nagad_manual', 'bank_manual')),
  payment_reference text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  received_on date NOT NULL DEFAULT CURRENT_DATE,
  recorded_by_user_id uuid NOT NULL,
  idempotency_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, campus_id, receipt_number),
  UNIQUE (tenant_id, campus_id, idempotency_key),
  FOREIGN KEY (tenant_id, campus_id) REFERENCES tenancy.campus(tenant_id, campus_id) ON DELETE RESTRICT
);

ALTER TABLE billing.institution_donations ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.institution_donations FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS institution_donations_tenant_isolation ON billing.institution_donations;
CREATE POLICY institution_donations_tenant_isolation ON billing.institution_donations
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

REVOKE ALL ON billing.institution_donations FROM PUBLIC, app_runtime, app_production_runtime;

-- 3. Hifz & Nazera Daily/Weekly Progress Ledger
CREATE TABLE IF NOT EXISTS academics.hifz_progress_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  campus_id uuid NOT NULL,
  student_profile_id uuid NOT NULL,
  log_date date NOT NULL DEFAULT CURRENT_DATE,
  sabaq text NOT NULL DEFAULT '',
  sat_sabaq text NOT NULL DEFAULT '',
  amukhta text NOT NULL DEFAULT '',
  completed_para smallint NOT NULL DEFAULT 0 CHECK (completed_para BETWEEN 0 AND 30),
  ustaz_remarks text NOT NULL DEFAULT '',
  recorded_by_user_id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1,
  idempotency_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, campus_id, idempotency_key),
  FOREIGN KEY (tenant_id, campus_id) REFERENCES tenancy.campus(tenant_id, campus_id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, student_profile_id) REFERENCES student_lifecycle.student_profile(tenant_id, student_profile_id) ON DELETE RESTRICT
);

ALTER TABLE academics.hifz_progress_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE academics.hifz_progress_logs FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS hifz_progress_logs_tenant_isolation ON academics.hifz_progress_logs;
CREATE POLICY hifz_progress_logs_tenant_isolation ON academics.hifz_progress_logs
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

REVOKE ALL ON academics.hifz_progress_logs FROM PUBLIC, app_runtime, app_production_runtime;

-- 4. Residential Boarding Room/Bed Allocations & Leave (Khuruj) Tracker
CREATE TABLE IF NOT EXISTS tenancy.boarding_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  campus_id uuid NOT NULL,
  student_profile_id uuid NOT NULL,
  room_code text NOT NULL CHECK (char_length(btrim(room_code)) BETWEEN 1 AND 40),
  bed_code text NOT NULL CHECK (char_length(btrim(bed_code)) BETWEEN 1 AND 40),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'vacated')),
  allocated_on date NOT NULL DEFAULT CURRENT_DATE,
  vacated_on date,
  recorded_by_user_id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, campus_id) REFERENCES tenancy.campus(tenant_id, campus_id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, student_profile_id) REFERENCES student_lifecycle.student_profile(tenant_id, student_profile_id) ON DELETE RESTRICT
);

-- Prevent bed overbooking and duplicate active student allocations
CREATE UNIQUE INDEX IF NOT EXISTS boarding_allocations_active_bed_uniq
  ON tenancy.boarding_allocations (tenant_id, campus_id, room_code, bed_code)
  WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS boarding_allocations_active_student_uniq
  ON tenancy.boarding_allocations (tenant_id, campus_id, student_profile_id)
  WHERE status = 'active';

ALTER TABLE tenancy.boarding_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenancy.boarding_allocations FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS boarding_allocations_tenant_isolation ON tenancy.boarding_allocations;
CREATE POLICY boarding_allocations_tenant_isolation ON tenancy.boarding_allocations
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

REVOKE ALL ON tenancy.boarding_allocations FROM PUBLIC, app_runtime, app_production_runtime;

CREATE TABLE IF NOT EXISTS tenancy.boarding_khuruj_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  campus_id uuid NOT NULL,
  student_profile_id uuid NOT NULL,
  guardian_name text NOT NULL CHECK (char_length(btrim(guardian_name)) BETWEEN 1 AND 120),
  guardian_phone text NOT NULL CHECK (char_length(btrim(guardian_phone)) BETWEEN 6 AND 30),
  reason text NOT NULL DEFAULT '',
  checked_out_at timestamptz NOT NULL DEFAULT now(),
  expected_return_at timestamptz,
  returned_at timestamptz,
  recorded_by_user_id uuid NOT NULL,
  returned_by_user_id uuid,
  version integer NOT NULL DEFAULT 1,
  idempotency_key text NOT NULL,
  UNIQUE (tenant_id, campus_id, idempotency_key),
  FOREIGN KEY (tenant_id, campus_id) REFERENCES tenancy.campus(tenant_id, campus_id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, student_profile_id) REFERENCES student_lifecycle.student_profile(tenant_id, student_profile_id) ON DELETE RESTRICT
);

ALTER TABLE tenancy.boarding_khuruj_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenancy.boarding_khuruj_logs FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS boarding_khuruj_logs_tenant_isolation ON tenancy.boarding_khuruj_logs;
CREATE POLICY boarding_khuruj_logs_tenant_isolation ON tenancy.boarding_khuruj_logs
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

REVOKE ALL ON tenancy.boarding_khuruj_logs FROM PUBLIC, app_runtime, app_production_runtime;

-- 5. Notice Center & Bangladesh SMS Delivery Log (SMS remains inactive until provider secrets are configured)
CREATE SCHEMA IF NOT EXISTS comms;

CREATE TABLE IF NOT EXISTS comms.institution_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  campus_id uuid NOT NULL,
  audience text NOT NULL CHECK (
    audience IN ('all', 'class_section', 'boarding', 'due_list', 'absent_today')
  ),
  audience_filter text NOT NULL DEFAULT '',
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 160),
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 1000),
  channel text NOT NULL CHECK (channel IN ('whatsapp_copy', 'sms_gateway')),
  recipient_count integer NOT NULL DEFAULT 0 CHECK (recipient_count >= 0),
  created_by_user_id uuid NOT NULL,
  idempotency_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, campus_id, idempotency_key),
  FOREIGN KEY (tenant_id, campus_id) REFERENCES tenancy.campus(tenant_id, campus_id) ON DELETE RESTRICT
);

ALTER TABLE comms.institution_notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE comms.institution_notices FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS institution_notices_tenant_isolation ON comms.institution_notices;
CREATE POLICY institution_notices_tenant_isolation ON comms.institution_notices
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

REVOKE ALL ON comms.institution_notices FROM PUBLIC, app_runtime, app_production_runtime;

CREATE TABLE IF NOT EXISTS comms.sms_delivery_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  campus_id uuid NOT NULL,
  notice_id uuid REFERENCES comms.institution_notices(id) ON DELETE SET NULL,
  provider text NOT NULL CHECK (provider IN ('bulksmsbd', 'alphasms', 'sslwireless', 'unconfigured')),
  recipient_phone text NOT NULL,
  status text NOT NULL CHECK (status IN ('queued', 'sent', 'failed', 'unconfigured')),
  provider_response_code text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, campus_id) REFERENCES tenancy.campus(tenant_id, campus_id) ON DELETE RESTRICT
);

ALTER TABLE comms.sms_delivery_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE comms.sms_delivery_logs FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sms_delivery_logs_tenant_isolation ON comms.sms_delivery_logs;
CREATE POLICY sms_delivery_logs_tenant_isolation ON comms.sms_delivery_logs
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

REVOKE ALL ON comms.sms_delivery_logs FROM PUBLIC, app_runtime, app_production_runtime;

INSERT INTO platform.schema_migration(migration_id, stream_id, description)
VALUES (
  '202612090002_BASIC-39_madrasa_v1_modules',
  'BASIC-39',
  'Universal school & madrasa V1 tables: student residency/concession, donations/lillah ledger, hifz progress, boarding/khuruj, and notice/SMS audit'
)
ON CONFLICT (migration_id) DO NOTHING;
