\set ON_ERROR_STOP on
BEGIN;
SET ROLE app_production_runtime;
DO $test$
DECLARE d text:=repeat('1',64); reset_digest text:=repeat('2',64);
 envelope text:=repeat('b',24)||':'||repeat('c',64)||':'||repeat('d',32);
 h text:='scrypt:32768:8:3:'||repeat('e',32)||':'||repeat('f',64);
 h2 text:='scrypt:32768:8:3:'||repeat('a',32)||':'||repeat('b',64);
 ctr bigint:=floor(extract(epoch from clock_timestamp())/30);
 cred record; m record; s1 uuid:=gen_random_uuid(); s2 uuid:=gen_random_uuid(); s3 uuid:=gen_random_uuid();
BEGIN
 IF NOT iam.school_native_begin('optional-mfa@example.test','Optional MFA School','Owner',d) THEN RAISE EXCEPTION 'begin'; END IF;
 IF NOT iam.school_native_enrollment_mfa(d,envelope) THEN RAISE EXCEPTION 'legacy pending'; END IF;
 IF NOT iam.school_native_complete(d,h,NULL,NULL) THEN RAISE EXCEPTION 'password only signup'; END IF;
 IF iam.school_native_complete(d,h,NULL,NULL) THEN RAISE EXCEPTION 'signup replay'; END IF;
 SELECT * INTO cred FROM iam.school_native_lookup('optional-mfa@example.test');
 IF cred.subject IS NULL OR cred.mfa_envelope IS NOT NULL OR cred.last_mfa_counter IS NOT NULL THEN RAISE EXCEPTION 'unexpected MFA'; END IF;
 SELECT * INTO m FROM iam.resolve_oidc_memberships('urn:ozzyl:school:identity',cred.subject);
 IF NOT iam.school_native_admit_session(cred.subject,h,NULL,NULL,s1,m.account_id,m.tenant_id,m.membership_id,m.campus_id,m.role_ids,clock_timestamp(),clock_timestamp()+interval '30 minutes') THEN RAISE EXCEPTION 'password only login'; END IF;
 IF NOT EXISTS(SELECT 1 FROM iam.resolve_browser_workspace(s1) WHERE role_key='admin') THEN RAISE EXCEPTION 'owner workspace'; END IF;
 IF NOT EXISTS(SELECT 1 FROM iam.school_native_security_credential(s1) WHERE email='optional-mfa@example.test' AND mfa_envelope IS NULL) THEN RAISE EXCEPTION 'account security'; END IF;
 IF EXISTS(SELECT 1 FROM iam.school_native_security_credential(gen_random_uuid())) THEN RAISE EXCEPTION 'unknown session'; END IF;
 IF NOT iam.school_native_reset_begin('optional-mfa@example.test',reset_digest) OR NOT iam.school_native_reset_complete(reset_digest,h2,NULL,NULL) THEN RAISE EXCEPTION 'password only reset'; END IF;
 IF iam.is_browser_session_active(s1) THEN RAISE EXCEPTION 'reset session revoke'; END IF;
 IF NOT iam.school_native_admit_session(cred.subject,h2,NULL,NULL,s2,m.account_id,m.tenant_id,m.membership_id,m.campus_id,m.role_ids,clock_timestamp(),clock_timestamp()+interval '30 minutes') THEN RAISE EXCEPTION 'new password login'; END IF;
 IF iam.school_native_enable_mfa(s2,h,envelope,ctr-1) THEN RAISE EXCEPTION 'wrong password revision'; END IF;
 IF NOT iam.school_native_enable_mfa(s2,h2,envelope,ctr-1) THEN RAISE EXCEPTION 'optional enrollment'; END IF;
 IF iam.is_browser_session_active(s2) THEN RAISE EXCEPTION 'MFA enable session revoke'; END IF;
 IF iam.school_native_admit_session(cred.subject,h2,NULL,NULL,gen_random_uuid(),m.account_id,m.tenant_id,m.membership_id,m.campus_id,m.role_ids,clock_timestamp(),clock_timestamp()+interval '30 minutes') THEN RAISE EXCEPTION 'MFA bypass'; END IF;
 IF NOT iam.school_native_admit_session(cred.subject,h2,envelope,ctr,s3,m.account_id,m.tenant_id,m.membership_id,m.campus_id,m.role_ids,clock_timestamp(),clock_timestamp()+interval '30 minutes') THEN RAISE EXCEPTION 'MFA login'; END IF;
 IF iam.school_native_admit_session(cred.subject,h2,envelope,ctr,gen_random_uuid(),m.account_id,m.tenant_id,m.membership_id,m.campus_id,m.role_ids,clock_timestamp(),clock_timestamp()+interval '30 minutes') THEN RAISE EXCEPTION 'MFA replay'; END IF;
END $test$;
RESET ROLE;
SELECT 'Optional MFA signup, password-only login/reset, security enrollment, revocation and MFA bypass rejection PASS' AS result;
ROLLBACK;
