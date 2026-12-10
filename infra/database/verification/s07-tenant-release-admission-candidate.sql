-- S07-02: ISOLATED QA RELEASE ADMISSION CANDIDATE ONLY.
-- Not in Production manifest. Do not apply outside network-disabled disposable PG.
-- This is NOT a user-facing feature toggle or authorization to bill.
DO $guard$
BEGIN
 IF NOT EXISTS (
  SELECT 1 FROM platform.schema_migration
  WHERE migration_id='202612080001_S07-01_recurring_fee' AND stream_id='S07-01'
 ) OR EXISTS (
  SELECT 1 FROM platform.schema_migration WHERE stream_id='S07-02'
    OR migration_id='202612100001_S07-02_tenant_release_admission'
 ) OR to_regclass('platform.s07_tenant_release_event') IS NOT NULL
 THEN RAISE EXCEPTION 'S07_02_REVIEWED_BASELINE_REQUIRED';
 END IF;
END;
$guard$;

CREATE TABLE platform.s07_tenant_release_event (
 tenant_id uuid NOT NULL,
 event_id bigint GENERATED ALWAYS AS IDENTITY,
 event_token text NOT NULL UNIQUE CHECK(event_token ~ '^[a-zA-Z0-9_.:-]{12,128}$'),
 decision text NOT NULL CHECK(decision IN ('allow','deny')),
 proposal_sha256 text NOT NULL CHECK (
  proposal_sha256='310495a90c8b5a9689539e222801e3a301e96af07de8428003fb6574c4114157'
 ),
 operator_key text NOT NULL CHECK (length(trim(operator_key)) BETWEEN 8 AND 120),
 reviewer_key text NOT NULL CHECK (length(trim(reviewer_key)) BETWEEN 8 AND 120),
 reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 12 AND 300),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CONSTRAINT s07_decision_separation CHECK(operator_key<>reviewer_key),
 PRIMARY KEY (tenant_id,event_id)
);
REVOKE ALL ON TABLE platform.s07_tenant_release_event
 FROM PUBLIC,app_runtime,app_production_runtime;
REVOKE ALL ON SEQUENCE platform.s07_tenant_release_event_event_id_seq
 FROM PUBLIC,app_runtime,app_production_runtime;

CREATE FUNCTION platform.s07_tenant_release_no_mutation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $s07$
BEGIN
 RAISE EXCEPTION 'S07_RELEASE_EVENT_APPEND_ONLY' USING ERRCODE='55000';
END;
$s07$;
REVOKE ALL ON FUNCTION platform.s07_tenant_release_no_mutation()
 FROM PUBLIC,app_runtime,app_production_runtime;
CREATE TRIGGER s07_tenant_release_event_immutable
BEFORE UPDATE OR DELETE ON platform.s07_tenant_release_event
FOR EACH ROW EXECUTE FUNCTION platform.s07_tenant_release_no_mutation();

CREATE FUNCTION platform.s07_tenant_release_admitted(p_tenant uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog AS $s07$
 SELECT COALESCE((
  SELECT e.decision='allow' AND
    e.proposal_sha256='310495a90c8b5a9689539e222801e3a301e96af07de8428003fb6574c4114157'
  FROM platform.s07_tenant_release_event e
  WHERE e.tenant_id=p_tenant
  ORDER BY e.event_id DESC LIMIT 1
 ),false);
$s07$;
-- Do not expand the fixed Production runtime EXECUTE allowlist in a QA candidate.
-- An actual HTTP admission release must first pass independent runtime/ACL review.
REVOKE ALL ON FUNCTION platform.s07_tenant_release_admitted(uuid)
 FROM PUBLIC,app_runtime,app_production_runtime;
INSERT INTO platform.schema_migration (migration_id,stream_id,description)
VALUES (
 '202612100001_S07-02_tenant_release_admission','S07-02',
 'QA candidate: independent per-tenant S07 admission decisions and immutable review log'
);
