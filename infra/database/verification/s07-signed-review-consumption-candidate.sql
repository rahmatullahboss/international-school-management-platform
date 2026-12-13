-- S07-07 disposable QA candidate. Not a Production migration.
-- Trusted controller must independently verify the S07-06 signatures and
-- exact packet BEFORE invoking this private function. SQL cannot certify
-- external signing-key custody or protect against a malicious database owner.
DO $guard$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM platform.schema_migration
   WHERE migration_id='202612110001_S07-05_authoritative_academic_term'
     AND stream_id='S07-05')
 OR to_regclass('platform.s07_verified_review') IS NOT NULL
 THEN RAISE EXCEPTION 'S07_07_REVIEWED_BASELINE_REQUIRED'; END IF;
END;
$guard$;

INSERT INTO iam.permission(permission_key,description,required_assurance)
VALUES ('school.s07.release.operate','Operate reviewed S07 release','aal2'),
       ('school.s07.release.review','Independently review S07 release','aal2');
-- No role grants: the independent fixture below supplies synthetic grants only.
CREATE TABLE platform.s07_verified_review (
 review_id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL REFERENCES platform.tenant(tenant_id),
 operator_account_id uuid NOT NULL REFERENCES iam.account(account_id),
 reviewer_account_id uuid NOT NULL REFERENCES iam.account(account_id),
 operator_session_id uuid NOT NULL REFERENCES iam.browser_session_registry(session_id),
 reviewer_session_id uuid NOT NULL REFERENCES iam.browser_session_registry(session_id),
 release_commit text NOT NULL CHECK (release_commit ~ '^[0-9a-f]{40}$'),
 proposal_sha256 text NOT NULL CHECK (
   proposal_sha256='f75de80eac686dc923140bba2abbf75eae419d839a7bfbfb3268dbcdc30e4968'),
 evidence_sha256 text NOT NULL CHECK (evidence_sha256 ~ '^[0-9a-f]{64}$'),
 trust_sha256 text NOT NULL CHECK (trust_sha256 ~ '^[0-9a-f]{64}$'),
 packet_sha256 text NOT NULL UNIQUE CHECK (packet_sha256 ~ '^[0-9a-f]{64}$'),
 issued_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,
 consumed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK (operator_account_id<>reviewer_account_id),
 CHECK (operator_session_id<>reviewer_session_id),
 CHECK (issued_at<=consumed_at AND consumed_at<expires_at
   AND expires_at-issued_at<=interval '24 hours')
);
REVOKE ALL ON platform.s07_verified_review FROM PUBLIC,app_runtime,app_production_runtime;
CREATE TRIGGER s07_verified_review_immutable
 BEFORE UPDATE OR DELETE ON platform.s07_verified_review
 FOR EACH ROW EXECUTE FUNCTION platform.s07_tenant_release_no_mutation();

-- Record the effective event time under the same tenant lock used for
-- ordering; the caller cannot supply a backdated revocation timestamp.
CREATE OR REPLACE FUNCTION platform.s07_event_lock_and_order()
RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog AS $lock$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('school:s07:release:'||NEW.tenant_id::text,0));
 NEW.event_id:=nextval('platform.s07_tenant_release_event_event_id_seq'::regclass);
 NEW.created_at:=clock_timestamp();
 RETURN NEW;
END;
$lock$;
REVOKE ALL ON FUNCTION platform.s07_event_lock_and_order()
 FROM PUBLIC,app_runtime,app_production_runtime;

-- Existing ledger has a globally unique event_token. Allow must reference
-- a newly consumed review; denial remains available for emergency revocation.
CREATE FUNCTION platform.s07_allow_requires_verified_review()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $guard$
BEGIN
 IF NEW.decision='allow' AND NOT EXISTS (
   SELECT 1 FROM platform.s07_verified_review v
   WHERE v.tenant_id=NEW.tenant_id
     AND NEW.event_token='s07-review:'||v.review_id::text
     AND NEW.operator_key=v.operator_account_id::text
     AND NEW.reviewer_key=v.reviewer_account_id::text
     AND v.expires_at>clock_timestamp()
 ) THEN RAISE EXCEPTION 'S07_VERIFIED_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$guard$;
REVOKE ALL ON FUNCTION platform.s07_allow_requires_verified_review()
 FROM PUBLIC,app_runtime,app_production_runtime;
CREATE TRIGGER s07_allow_requires_verified_review
 BEFORE INSERT ON platform.s07_tenant_release_event
 FOR EACH ROW EXECUTE FUNCTION platform.s07_allow_requires_verified_review();

-- Explicitly fail closed for every historical unbound allow. Never search
-- backwards for an older allow after a newer deny. Session/expiry checks
-- concern consumption, not the duration of an already authorized release.
CREATE OR REPLACE FUNCTION platform.s07_tenant_release_admitted(p_tenant uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $admit$
 SELECT COALESCE((
  SELECT e.decision='allow' AND EXISTS (
    SELECT 1 FROM platform.s07_verified_review v
    WHERE v.tenant_id=e.tenant_id AND e.event_token='s07-review:'||v.review_id::text
      AND e.operator_key=v.operator_account_id::text AND e.reviewer_key=v.reviewer_account_id::text
  )
  FROM platform.s07_tenant_release_event e WHERE e.tenant_id=p_tenant
  ORDER BY e.event_id DESC LIMIT 1
 ),false);
$admit$;
REVOKE ALL ON FUNCTION platform.s07_tenant_release_admitted(uuid)
 FROM PUBLIC,app_runtime,app_production_runtime;

CREATE FUNCTION platform.s07_consume_verified_review(
 p_review uuid,p_tenant uuid,p_operator uuid,p_reviewer uuid,
 p_operator_session uuid,p_reviewer_session uuid,p_commit text,p_proposal text,
 p_evidence text,p_trust text,p_packet text,p_issued timestamptz,p_expires timestamptz
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $consume$
DECLARE op record; rev record;
BEGIN
 IF p_review IS NULL OR p_tenant IS NULL OR p_operator IS NULL OR p_reviewer IS NULL
 OR p_operator_session IS NULL OR p_reviewer_session IS NULL
 OR p_operator=p_reviewer OR p_operator_session=p_reviewer_session
 OR p_commit IS NULL OR p_commit !~ '^[0-9a-f]{40}$'
 OR p_proposal IS DISTINCT FROM 'f75de80eac686dc923140bba2abbf75eae419d839a7bfbfb3268dbcdc30e4968'
 OR p_evidence IS NULL OR p_evidence !~ '^[0-9a-f]{64}$'
 OR p_trust IS NULL OR p_trust !~ '^[0-9a-f]{64}$'
 OR p_packet IS NULL OR p_packet !~ '^[0-9a-f]{64}$'
 OR p_issued IS NULL OR p_expires IS NULL OR NOT isfinite(p_issued) OR NOT isfinite(p_expires)
 OR p_issued>clock_timestamp() OR p_expires<=clock_timestamp()
 OR p_expires-p_issued>interval '24 hours'
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid-review'); END IF;

 -- Canonical resolver locks current session, binding, membership and account.
 -- Acquire the two sessions in deterministic order; take tenant lock afterwards
 -- to match the signed finance writer's session -> tenant lock order.
 IF p_operator_session<p_reviewer_session THEN
   SELECT * INTO op FROM platform.resolve_operator_domain_command_session(p_operator_session);
   SELECT * INTO rev FROM platform.resolve_operator_domain_command_session(p_reviewer_session);
 ELSE
   SELECT * INTO rev FROM platform.resolve_operator_domain_command_session(p_reviewer_session);
   SELECT * INTO op FROM platform.resolve_operator_domain_command_session(p_operator_session);
 END IF;
 IF op.account_id IS DISTINCT FROM p_operator OR rev.account_id IS DISTINCT FROM p_reviewer
 OR op.tenant_id IS DISTINCT FROM p_tenant OR rev.tenant_id IS DISTINCT FROM p_tenant
 OR op.assurance_level IS DISTINCT FROM 'aal2' OR rev.assurance_level IS DISTINCT FROM 'aal2'
 THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('school:s07:release:'||p_tenant::text,0));
 -- Tenant-wide release: campus-only approval must not span a multi-campus school.
 IF (SELECT count(*) FROM tenancy.campus WHERE tenant_id=p_tenant)<>1
 OR op.campus_id IS DISTINCT FROM rev.campus_id
 OR op.campus_id IS NULL
 OR NOT EXISTS(SELECT 1 FROM platform.tenant WHERE tenant_id=p_tenant AND provisioning_status='active')
 OR iam.evaluate_browser_permission(p_operator_session,'school.s07.release.operate')->>'allowed' IS DISTINCT FROM 'true'
 OR iam.evaluate_browser_permission(p_reviewer_session,'school.s07.release.review')->>'allowed' IS DISTINCT FROM 'true'
 THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 IF p_expires<=clock_timestamp() THEN
  RETURN jsonb_build_object('ok',false,'reason','invalid-review');
 END IF;
 -- Never consume a review issued before the last revocation, even if it
 -- has never been used and still has valid signatures. Tenant lock orders
 -- this comparison against concurrent release-event inserts.
 IF EXISTS(SELECT 1 FROM platform.s07_tenant_release_event e
   WHERE e.tenant_id=p_tenant AND e.decision='deny' AND e.created_at>=p_issued)
 THEN RETURN jsonb_build_object('ok',false,'reason','review-revoked'); END IF;
 INSERT INTO platform.s07_verified_review(review_id,tenant_id,operator_account_id,reviewer_account_id,
 operator_session_id,reviewer_session_id,release_commit,proposal_sha256,evidence_sha256,trust_sha256,
 packet_sha256,issued_at,expires_at)
 VALUES(p_review,p_tenant,p_operator,p_reviewer,p_operator_session,p_reviewer_session,
 p_commit,p_proposal,p_evidence,p_trust,p_packet,p_issued,p_expires)
 ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','review-consumed'); END IF;
 INSERT INTO platform.s07_tenant_release_event(tenant_id,event_token,decision,proposal_sha256,
 operator_key,reviewer_key,reason)
 VALUES(p_tenant,'s07-review:'||p_review::text,'allow',
 '310495a90c8b5a9689539e222801e3a301e96af07de8428003fb6574c4114157',
 p_operator::text,p_reviewer::text,'Independently verified release review consumed');
 RETURN jsonb_build_object('ok',true,'reviewId',p_review);
END;
$consume$;
REVOKE ALL ON FUNCTION platform.s07_consume_verified_review(uuid,uuid,uuid,uuid,uuid,uuid,text,text,text,text,text,timestamptz,timestamptz)
 FROM PUBLIC,app_runtime,app_production_runtime;
