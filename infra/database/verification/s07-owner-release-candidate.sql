-- S07 single-original-owner release policy. Forward extension of S07-07;
-- no rewrite of earlier reviewed sources, no ordinary staff delegation.
DO $guard$
BEGIN
 IF to_regclass('platform.s07_verified_review') IS NULL
 OR to_regclass('platform.s07_verified_owner_review') IS NOT NULL
 THEN RAISE EXCEPTION 'S07_OWNER_BASELINE_REQUIRED'; END IF;
END;
$guard$;

-- A genuine original native owner with current AAL2, not merely an Admin.
-- The ordinary password-only owner exception is intentionally unchanged.
CREATE FUNCTION platform.s07_original_owner_session(p_session uuid,p_tenant uuid,p_owner uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $owner$
DECLARE ctx record;
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF ctx.account_id IS DISTINCT FROM p_owner OR ctx.tenant_id IS DISTINCT FROM p_tenant
 OR ctx.assurance_level IS DISTINCT FROM 'aal2' OR ctx.campus_id IS NULL
 THEN RETURN false; END IF;
 IF NOT EXISTS (
 SELECT 1 FROM iam.browser_session_registry s
 JOIN iam.account a ON a.account_id=s.account_id
 JOIN iam.school_native_credential c ON c.account_id=a.account_id
 JOIN iam.school_native_event e ON e.account_id=a.account_id AND e.tenant_id=s.tenant_id AND e.event_key='school-owner-enrolled'
 JOIN iam.oidc_membership_binding b ON b.binding_id=s.binding_id AND b.account_id=s.account_id AND b.tenant_id=s.tenant_id AND b.membership_id=s.membership_id AND b.campus_id IS NOT DISTINCT FROM s.campus_id AND b.status='active'
 JOIN iam.oidc_membership_role_binding rb ON rb.binding_id=b.binding_id AND rb.tenant_id=b.tenant_id
 JOIN iam.role r ON r.tenant_id=rb.tenant_id AND r.role_id=rb.role_id AND r.role_key='admin'
 WHERE s.session_id=p_session AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
 AND a.disabled_at IS NULL AND a.provider='urn:ozzyl:school:identity'
 AND c.mfa_envelope IS NOT NULL AND rb.role_id=ANY(s.role_ids)
 AND iam.is_browser_session_active(p_session)
 ) THEN RETURN false; END IF;
 RETURN true;
END;
$owner$;
REVOKE ALL ON FUNCTION platform.s07_original_owner_session(uuid,uuid,uuid) FROM PUBLIC,app_runtime,app_production_runtime;

CREATE TABLE platform.s07_verified_owner_review (
 review_id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL REFERENCES platform.tenant(tenant_id),
 owner_account_id uuid NOT NULL REFERENCES iam.account(account_id),
 owner_session_id uuid NOT NULL REFERENCES iam.browser_session_registry(session_id),
 decision text NOT NULL CHECK(decision IN ('allow','deny')),
 release_commit text NOT NULL CHECK(release_commit ~ '^[0-9a-f]{40}$'),
 bundle_sha256 text NOT NULL CHECK(bundle_sha256 ~ '^[0-9a-f]{64}$'),
 trust_sha256 text NOT NULL CHECK(trust_sha256 ~ '^[0-9a-f]{64}$'),
 packet_sha256 text NOT NULL UNIQUE CHECK(packet_sha256 ~ '^[0-9a-f]{64}$'),
 previous_event_token text CHECK(previous_event_token ~ '^[a-zA-Z0-9_.:-]{12,128}$'),
 issued_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,
 consumed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(issued_at<=consumed_at AND consumed_at<expires_at AND expires_at-issued_at<=interval '15 minutes')
);
REVOKE ALL ON platform.s07_verified_owner_review FROM PUBLIC,app_runtime,app_production_runtime;
CREATE TRIGGER s07_verified_owner_review_immutable BEFORE UPDATE OR DELETE ON platform.s07_verified_owner_review
FOR EACH ROW EXECUTE FUNCTION platform.s07_tenant_release_no_mutation();

-- A NULL reviewer means explicit single-owner mode, never a fake second person.
ALTER TABLE platform.s07_tenant_release_event ALTER COLUMN reviewer_key DROP NOT NULL;
ALTER TABLE platform.s07_tenant_release_event DROP CONSTRAINT s07_decision_separation;
ALTER TABLE platform.s07_tenant_release_event ADD CONSTRAINT s07_decision_separation CHECK(
 (reviewer_key IS NOT NULL AND operator_key<>reviewer_key AND event_token NOT LIKE 's07-owner:%')
 OR (reviewer_key IS NULL AND event_token LIKE 's07-owner:%')
);
CREATE OR REPLACE FUNCTION platform.s07_allow_requires_verified_review()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $guard$
BEGIN
 IF NEW.reviewer_key IS NULL THEN
  IF NOT EXISTS(SELECT 1 FROM platform.s07_verified_owner_review v
  WHERE v.tenant_id=NEW.tenant_id AND NEW.event_token='s07-owner:'||v.review_id::text
  AND NEW.operator_key=v.owner_account_id::text AND NEW.decision=v.decision
  AND v.expires_at>clock_timestamp())
  THEN RAISE EXCEPTION 'S07_VERIFIED_OWNER_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
 ELSIF NEW.decision='allow' AND NOT EXISTS (
  SELECT 1 FROM platform.s07_verified_review v
  WHERE v.tenant_id=NEW.tenant_id AND NEW.event_token='s07-review:'||v.review_id::text
  AND NEW.operator_key=v.operator_account_id::text AND NEW.reviewer_key=v.reviewer_account_id::text
  AND v.expires_at>clock_timestamp()
 ) THEN RAISE EXCEPTION 'S07_VERIFIED_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$guard$;
CREATE OR REPLACE FUNCTION platform.s07_tenant_release_admitted(p_tenant uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $admit$
 SELECT COALESCE((
 SELECT e.decision='allow' AND (
 EXISTS(SELECT 1 FROM platform.s07_verified_review v
 WHERE v.tenant_id=e.tenant_id AND e.event_token='s07-review:'||v.review_id::text
 AND e.operator_key=v.operator_account_id::text AND e.reviewer_key=v.reviewer_account_id::text)
 OR EXISTS(SELECT 1 FROM platform.s07_verified_owner_review v
 WHERE v.tenant_id=e.tenant_id AND e.event_token='s07-owner:'||v.review_id::text
 AND e.operator_key=v.owner_account_id::text AND e.reviewer_key IS NULL AND v.decision='allow'))
 FROM platform.s07_tenant_release_event e WHERE e.tenant_id=p_tenant ORDER BY e.event_id DESC LIMIT 1
 ),false);
$admit$;

-- Trusted CLI verifies the single owner's exact Ed25519 packet first.
-- Private function independently enforces owner provenance and live sessions.
CREATE FUNCTION platform.s07_consume_owner_review(p_review uuid,p_tenant uuid,p_owner uuid,p_session uuid,
 p_decision text,p_commit text,p_bundle text,p_trust text,p_packet text,p_previous text,
 p_issued timestamptz,p_expires timestamptz)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $consume$
BEGIN
 IF p_review IS NULL OR p_tenant IS NULL OR p_owner IS NULL OR p_session IS NULL
 OR p_decision IS NULL OR p_decision NOT IN ('allow','deny')
 OR p_commit IS NULL OR p_commit !~ '^[0-9a-f]{40}$'
 OR p_bundle IS NULL OR p_bundle !~ '^[0-9a-f]{64}$'
 OR p_trust IS NULL OR p_trust !~ '^[0-9a-f]{64}$'
 OR p_packet IS NULL OR p_packet !~ '^[0-9a-f]{64}$'
 OR (p_previous IS NOT NULL AND p_previous !~ '^[a-zA-Z0-9_.:-]{12,128}$')
 OR p_issued IS NULL OR p_expires IS NULL OR NOT isfinite(p_issued) OR NOT isfinite(p_expires)
 OR p_issued>clock_timestamp() OR p_expires<=clock_timestamp() OR p_expires-p_issued>interval '15 minutes'
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid-review'); END IF;
 IF NOT platform.s07_original_owner_session(p_session,p_tenant,p_owner)
 THEN RETURN jsonb_build_object('ok',false,'reason','owner-required'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('school:s07:release:'||p_tenant::text,0));
 PERFORM 1 FROM platform.tenant WHERE tenant_id=p_tenant AND provisioning_status='active' FOR UPDATE;
 IF NOT FOUND OR (SELECT count(*) FROM tenancy.campus WHERE tenant_id=p_tenant)<>1
 OR NOT platform.s07_original_owner_session(p_session,p_tenant,p_owner)
 THEN RETURN jsonb_build_object('ok',false,'reason','owner-required'); END IF;
 IF p_expires<=clock_timestamp() THEN RETURN jsonb_build_object('ok',false,'reason','invalid-review'); END IF;
 IF NOT EXISTS(SELECT 1 FROM platform.schema_migration
 WHERE migration_id='202612140002_S07-08_single_owner_release' AND stream_id='S07-08'
 AND split_part(description,'; ',2)='bundle='||p_bundle
 AND split_part(description,'; ',3)='commit='||p_commit
 AND split_part(description,'; ',4)='owner='||p_owner::text
 AND split_part(description,'; ',7)='tenant='||p_tenant::text)
 THEN RETURN jsonb_build_object('ok',false,'reason','schema-receipt-required'); END IF;
 IF EXISTS(SELECT 1 FROM platform.s07_verified_owner_review WHERE review_id=p_review OR packet_sha256=p_packet)
 OR EXISTS(SELECT 1 FROM platform.s07_verified_review WHERE review_id=p_review OR packet_sha256=p_packet)
 THEN RETURN jsonb_build_object('ok',false,'reason','review-consumed'); END IF;
 IF (SELECT event_token FROM platform.s07_tenant_release_event WHERE tenant_id=p_tenant ORDER BY event_id DESC LIMIT 1)
 IS DISTINCT FROM p_previous
 OR EXISTS(SELECT 1 FROM platform.s07_tenant_release_event WHERE tenant_id=p_tenant AND created_at>=p_issued)
 THEN RETURN jsonb_build_object('ok',false,'reason','stale-review'); END IF;
 INSERT INTO platform.s07_verified_owner_review(review_id,tenant_id,owner_account_id,owner_session_id,
 decision,release_commit,bundle_sha256,trust_sha256,packet_sha256,previous_event_token,issued_at,expires_at)
 VALUES(p_review,p_tenant,p_owner,p_session,p_decision,p_commit,p_bundle,p_trust,p_packet,p_previous,p_issued,p_expires)
 ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','review-consumed'); END IF;
 INSERT INTO platform.s07_tenant_release_event(tenant_id,event_token,decision,proposal_sha256,operator_key,reviewer_key,reason)
 VALUES(p_tenant,'s07-owner:'||p_review::text,p_decision,
 '310495a90c8b5a9689539e222801e3a301e96af07de8428003fb6574c4114157',
 p_owner::text,NULL,'Verified original owner single approval');
 RETURN jsonb_build_object('ok',true,'reviewId',p_review,'decision',p_decision,'approvalMode','single-owner');
END;
$consume$;
REVOKE ALL ON FUNCTION platform.s07_consume_owner_review(uuid,uuid,uuid,uuid,text,text,text,text,text,text,timestamptz,timestamptz)
FROM PUBLIC,app_runtime,app_production_runtime;
