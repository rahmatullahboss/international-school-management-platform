\set ON_ERROR_STOP on
BEGIN;
SET ROLE app_production_runtime;
DO $test$
DECLARE d1 text:=repeat('1',64); d2 text:=repeat('2',64); oldtoken text:=repeat('3',64); newtoken text:=repeat('4',64); existingtoken text:=repeat('5',64);
 envelope text:=repeat('b',24)||':'||repeat('c',64)||':'||repeat('d',32);
 hash_value text:='scrypt:32768:8:3:'||repeat('e',32)||':'||repeat('f',64);
 counter_value bigint:=floor(extract(epoch from clock_timestamp())/30);
 owner1 record; owner2 record; teacher record; m1 record; m2 record; ss1 uuid:=gen_random_uuid(); ss2 uuid:=gen_random_uuid();
 st1 uuid; st2 uuid; inv1 uuid; result jsonb;
BEGIN
 IF NOT iam.school_native_begin('invite-owner-one@example.test','Invite School One','Owner One',d1)
 OR NOT iam.school_native_enrollment_mfa(d1,envelope) OR NOT iam.school_native_complete(d1,hash_value,envelope,counter_value-1) THEN RAISE EXCEPTION 'owner one'; END IF;
 IF NOT iam.school_native_begin('invite-owner-two@example.test','Invite School Two','Owner Two',d2)
 OR NOT iam.school_native_enrollment_mfa(d2,envelope) OR NOT iam.school_native_complete(d2,hash_value,envelope,counter_value-1) THEN RAISE EXCEPTION 'owner two'; END IF;
 SELECT * INTO owner1 FROM iam.school_native_lookup('invite-owner-one@example.test');
 SELECT * INTO owner2 FROM iam.school_native_lookup('invite-owner-two@example.test');
 SELECT * INTO m1 FROM iam.resolve_oidc_memberships('urn:ozzyl:school:identity',owner1.subject);
 SELECT * INTO m2 FROM iam.resolve_oidc_memberships('urn:ozzyl:school:identity',owner2.subject);
 IF NOT iam.register_browser_session(ss1,m1.account_id,m1.tenant_id,m1.membership_id,m1.campus_id,NULL,m1.role_ids,'aal2',clock_timestamp(),clock_timestamp()+interval '30 minutes') THEN RAISE EXCEPTION 'session one'; END IF;
 IF NOT iam.register_browser_session(ss2,m2.account_id,m2.tenant_id,m2.membership_id,m2.campus_id,NULL,m2.role_ids,'aal2',clock_timestamp(),clock_timestamp()+interval '30 minutes') THEN RAISE EXCEPTION 'session two'; END IF;
 result:=platform.basic_staff(ss1,'create',jsonb_build_object('number','T01','name','Teacher One','email','native-teacher@example.test','joinedOn',current_date-1),'native-invite-staff-one');
 IF result->>'ok'<>'true' THEN RAISE EXCEPTION 'staff one %',result; END IF; st1:=(result->>'id')::uuid;
 IF iam.school_native_invitation_admin(ss2,'issue',st1,'teacher',oldtoken,NULL,NULL)->>'ok'<>'false' THEN RAISE EXCEPTION 'cross tenant issue'; END IF;
 IF iam.school_native_invitation_admin(ss1,'issue',st1,'admin',oldtoken,NULL,NULL)->>'ok'<>'false' THEN RAISE EXCEPTION 'admin escalation'; END IF;
 result:=iam.school_native_invitation_admin(ss1,'issue',st1,'teacher',oldtoken,NULL,NULL);
 IF result->>'ok'<>'true' THEN RAISE EXCEPTION 'issue %',result; END IF;inv1:=(result->>'id')::uuid;
 IF iam.school_native_invitation_admin(ss2,'revoke',NULL,NULL,NULL,inv1,NULL)->>'ok'<>'false' THEN RAISE EXCEPTION 'cross tenant revoke'; END IF;
 IF iam.school_native_invitation_admin(ss1,'delivery',NULL,NULL,NULL,inv1,'sent')->>'ok'<>'true' THEN RAISE EXCEPTION 'delivery receipt'; END IF;
 IF iam.school_native_invitation_admin(ss1,'revoke',NULL,NULL,NULL,inv1,NULL)->>'ok'<>'true' THEN RAISE EXCEPTION 'revoke'; END IF;
 IF EXISTS(SELECT 1 FROM iam.school_native_invitation_read(oldtoken)) THEN RAISE EXCEPTION 'revoked token'; END IF;
 IF iam.school_native_invitation_admin(ss1,'issue',st1,'teacher',newtoken,NULL,NULL)->>'ok'<>'true' THEN RAISE EXCEPTION 'resend'; END IF;
 IF NOT iam.school_native_invitation_mfa(newtoken,envelope) OR NOT iam.school_native_invitation_accept(newtoken,hash_value,envelope,counter_value-1) THEN RAISE EXCEPTION 'accept new'; END IF;
 IF iam.school_native_invitation_accept(newtoken,hash_value,envelope,counter_value-1) THEN RAISE EXCEPTION 'accept replay'; END IF;
 SELECT * INTO teacher FROM iam.school_native_lookup('native-teacher@example.test');
 IF jsonb_array_length(teacher.schools)<>1 THEN RAISE EXCEPTION 'teacher workspace count'; END IF;
 result:=platform.basic_staff(ss2,'create',jsonb_build_object('number','T02','name','Teacher Two','email','native-teacher@example.test','joinedOn',current_date-1),'native-invite-staff-two');
 IF result->>'ok'<>'true' THEN RAISE EXCEPTION 'staff two %',result; END IF;st2:=(result->>'id')::uuid;
 IF iam.school_native_invitation_admin(ss2,'issue',st2,'teacher',existingtoken,NULL,NULL)->>'ok'<>'true' THEN RAISE EXCEPTION 'existing issue'; END IF;
 IF NOT EXISTS(SELECT 1 FROM iam.school_native_invitation_read(existingtoken) WHERE existing_account) THEN RAISE EXCEPTION 'existing account detection'; END IF;
 IF iam.school_native_invitation_accept(existingtoken,hash_value,envelope,counter_value-1) THEN RAISE EXCEPTION 'existing MFA replay'; END IF;
 IF NOT iam.school_native_invitation_accept(existingtoken,hash_value,envelope,counter_value) THEN RAISE EXCEPTION 'existing acceptance'; END IF;
 SELECT * INTO teacher FROM iam.school_native_lookup('native-teacher@example.test');
 IF jsonb_array_length(teacher.schools)<>2 THEN RAISE EXCEPTION 'existing account two schools'; END IF;
 IF has_table_privilege(current_user,'iam.school_native_invitation','SELECT') THEN RAISE EXCEPTION 'direct invitation access'; END IF;
END $test$;
RESET ROLE;
SELECT 'Staff invitation issuance, scoped roles, cross-tenant denial, revoke/resend, replay, new and existing identity acceptance PASS' AS result;
ROLLBACK;
