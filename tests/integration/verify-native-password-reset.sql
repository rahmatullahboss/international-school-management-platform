\set ON_ERROR_STOP on
BEGIN;
SET ROLE app_production_runtime;
DO $test$
DECLARE signup_digest text:=repeat('1',64); reset_digest text:=repeat('2',64);
 envelope text:=repeat('b',24)||':'||repeat('c',64)||':'||repeat('d',32);
 old_hash text:='scrypt:32768:8:3:'||repeat('e',32)||':'||repeat('f',64);
 new_hash text:='scrypt:32768:8:3:'||repeat('a',32)||':'||repeat('b',64);
 counter_value bigint:=floor(extract(epoch from clock_timestamp())/30);
 credential record; membership record; ss uuid:=gen_random_uuid();
BEGIN
 IF NOT iam.school_native_begin('reset-owner@example.test','Reset QA','Reset Owner',signup_digest)
 OR NOT iam.school_native_enrollment_mfa(signup_digest,envelope)
 OR NOT iam.school_native_complete(signup_digest,old_hash,envelope,counter_value-1) THEN RAISE EXCEPTION 'signup'; END IF;
 SELECT * INTO credential FROM iam.school_native_lookup('reset-owner@example.test');
 SELECT * INTO membership FROM iam.resolve_oidc_memberships('urn:ozzyl:school:identity',credential.subject);
 IF NOT iam.register_browser_session(ss,membership.account_id,membership.tenant_id,membership.membership_id,membership.campus_id,NULL,membership.role_ids,'aal2',clock_timestamp(),clock_timestamp()+interval '30 minutes') THEN RAISE EXCEPTION 'session'; END IF;
 IF iam.school_native_reset_begin('unknown@example.test',reset_digest) THEN RAISE EXCEPTION 'unknown reset'; END IF;
 IF NOT iam.school_native_reset_begin('reset-owner@example.test',reset_digest) THEN RAISE EXCEPTION 'reset request'; END IF;
 IF NOT EXISTS(SELECT 1 FROM iam.school_native_reset_read(reset_digest)) THEN RAISE EXCEPTION 'reset lookup'; END IF;
 IF iam.school_native_reset_complete(reset_digest,new_hash,envelope,counter_value-1) THEN RAISE EXCEPTION 'MFA replay'; END IF;
 IF NOT iam.school_native_reset_complete(reset_digest,new_hash,envelope,counter_value) THEN RAISE EXCEPTION 'reset completion'; END IF;
 IF iam.school_native_reset_complete(reset_digest,old_hash,envelope,counter_value+1) THEN RAISE EXCEPTION 'reset token replay'; END IF;
 IF iam.is_browser_session_active(ss) THEN RAISE EXCEPTION 'old session still active'; END IF;
 SELECT * INTO credential FROM iam.school_native_lookup('reset-owner@example.test');
 IF credential.password_hash IS DISTINCT FROM new_hash THEN RAISE EXCEPTION 'password did not change'; END IF;
END $test$;
RESET ROLE;
SELECT 'Mailbox + MFA password reset, password update, replay rejection and old session revocation PASS' AS result;
ROLLBACK;
