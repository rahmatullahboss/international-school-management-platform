\set ON_ERROR_STOP on
BEGIN;
SET ROLE app_production_runtime;
DO $test$
DECLARE digest text:=repeat('a',64); envelope text:=repeat('b',24)||':'||repeat('c',64)||':'||repeat('d',32);
 hash_value text:='scrypt:32768:8:3:'||repeat('e',32)||':'||repeat('f',64);
 counter_value bigint:=floor(extract(epoch from clock_timestamp())/30);
 credential record; membership record; session_value uuid:=gen_random_uuid();
BEGIN
 IF NOT iam.school_native_begin('native-owner@example.test','Native QA School','QA Owner',digest) THEN RAISE EXCEPTION 'signup start'; END IF;
 IF iam.school_native_begin('native-owner@example.test','Changed','Changed',repeat('2',64)) THEN RAISE EXCEPTION 'email throttle'; END IF;
 IF EXISTS(SELECT 1 FROM iam.school_native_lookup('native-owner@example.test')) THEN RAISE EXCEPTION 'premature credential'; END IF;
 IF iam.school_native_complete(digest,hash_value,envelope,counter_value) THEN RAISE EXCEPTION 'completion before enrollment'; END IF;
 IF NOT iam.school_native_enrollment_mfa(digest,envelope) OR iam.school_native_enrollment_mfa(digest,envelope) THEN RAISE EXCEPTION 'MFA compare-and-set'; END IF;
 IF NOT iam.school_native_complete(digest,hash_value,envelope,counter_value) THEN RAISE EXCEPTION 'complete owner'; END IF;
 IF iam.school_native_complete(digest,hash_value,envelope,counter_value) THEN RAISE EXCEPTION 'signup replay'; END IF;
 SELECT * INTO credential FROM iam.school_native_lookup('native-owner@example.test');
 IF credential.subject IS NULL OR credential.email_verified IS DISTINCT FROM true THEN RAISE EXCEPTION 'credential lookup'; END IF;
 SELECT * INTO membership FROM iam.resolve_oidc_memberships('urn:ozzyl:school:identity',credential.subject);
 IF membership.tenant_id IS NULL OR membership.campus_id IS NULL THEN RAISE EXCEPTION 'native owner membership'; END IF;
 IF iam.school_native_admit_session(credential.subject,hash_value,envelope,counter_value,session_value,membership.account_id,membership.tenant_id,membership.membership_id,membership.campus_id,membership.role_ids,clock_timestamp(),clock_timestamp()+interval '30 minutes') THEN RAISE EXCEPTION 'MFA replay'; END IF;
 IF NOT iam.school_native_admit_session(credential.subject,hash_value,envelope,counter_value+1,session_value,membership.account_id,membership.tenant_id,membership.membership_id,membership.campus_id,membership.role_ids,clock_timestamp(),clock_timestamp()+interval '30 minutes') THEN RAISE EXCEPTION 'native session registry'; END IF;
 IF iam.school_native_admit_session(credential.subject,hash_value,envelope,counter_value+1,gen_random_uuid(),membership.account_id,membership.tenant_id,membership.membership_id,membership.campus_id,membership.role_ids,clock_timestamp(),clock_timestamp()+interval '30 minutes') THEN RAISE EXCEPTION 'MFA admission replay'; END IF;
 IF NOT EXISTS(SELECT 1 FROM iam.resolve_browser_workspace(session_value) WHERE role_key='admin' AND 'school.basic.setup'=ANY(capabilities) AND NOT ('support.break-glass.request'=ANY(capabilities))) THEN RAISE EXCEPTION 'owner workspace'; END IF;
 IF NOT COALESCE((iam.evaluate_browser_permission(session_value,'school.basic.setup')->>'allowed')::boolean,false) THEN RAISE EXCEPTION 'owner setup permission'; END IF;
 IF has_table_privilege(current_user,'iam.school_native_credential','SELECT') THEN RAISE EXCEPTION 'direct credential access'; END IF;
END $test$;
RESET ROLE;
SELECT 'Native owner registration, replay rejection, durable session, restricted credential ACL and role permissions PASS' AS result;
ROLLBACK;
