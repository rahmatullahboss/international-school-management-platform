\set ON_ERROR_STOP on
BEGIN;
SET ROLE app_production_runtime;
DO $test$
DECLARE d1 text:=repeat('1',64); d2 text:=repeat('2',64); token_value text:=repeat('3',64);
 envelope text:=repeat('b',24)||':'||repeat('c',64)||':'||repeat('d',32);
 hash_value text:='scrypt:32768:8:3:'||repeat('e',32)||':'||repeat('f',64);
 ctr bigint:=floor(extract(epoch from clock_timestamp())/30);
 o1 record; o2 record; worker record; m1 record; m2 record; mw record;
 s1 uuid:=gen_random_uuid(); s2 uuid:=gen_random_uuid(); sw uuid:=gen_random_uuid(); sn uuid:=gen_random_uuid();
 staff_id uuid; r jsonb; row_value jsonb; req jsonb;
BEGIN
 IF NOT iam.school_native_begin('reactivate-owner-one@example.test','Reactivation QA One','Owner One',d1)
 OR NOT iam.school_native_enrollment_mfa(d1,envelope) OR NOT iam.school_native_complete(d1,hash_value,envelope,ctr-1) THEN RAISE EXCEPTION 'owner one'; END IF;
 IF NOT iam.school_native_begin('reactivate-owner-two@example.test','Reactivation QA Two','Owner Two',d2)
 OR NOT iam.school_native_enrollment_mfa(d2,envelope) OR NOT iam.school_native_complete(d2,hash_value,envelope,ctr-1) THEN RAISE EXCEPTION 'owner two'; END IF;
 SELECT * INTO o1 FROM iam.school_native_lookup('reactivate-owner-one@example.test');
 SELECT * INTO o2 FROM iam.school_native_lookup('reactivate-owner-two@example.test');
 SELECT * INTO m1 FROM iam.resolve_oidc_memberships('urn:ozzyl:school:identity',o1.subject);
 SELECT * INTO m2 FROM iam.resolve_oidc_memberships('urn:ozzyl:school:identity',o2.subject);
 IF NOT iam.school_native_admit_session(o1.subject,hash_value,envelope,ctr,s1,m1.account_id,m1.tenant_id,m1.membership_id,m1.campus_id,m1.role_ids,clock_timestamp(),clock_timestamp()+interval '30 minutes') THEN RAISE EXCEPTION 'owner one session'; END IF;
 IF NOT iam.school_native_admit_session(o2.subject,hash_value,envelope,ctr,s2,m2.account_id,m2.tenant_id,m2.membership_id,m2.campus_id,m2.role_ids,clock_timestamp(),clock_timestamp()+interval '30 minutes') THEN RAISE EXCEPTION 'owner two session'; END IF;
 r:=platform.basic_staff(s1,'create',jsonb_build_object('number','T01','name','Reactivation Teacher','email','reactivate-teacher@example.test','joinedOn',current_date-1),'reactivate-staff-create');
 IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'staff %',r; END IF; staff_id:=(r->>'id')::uuid;
 IF iam.school_native_invitation_admin(s1,'issue',staff_id,'teacher',token_value,NULL,NULL)->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'invitation'; END IF;
 IF NOT iam.school_native_invitation_accept(token_value,hash_value,NULL,NULL) THEN RAISE EXCEPTION 'accept'; END IF;
 SELECT * INTO worker FROM iam.school_native_lookup('reactivate-teacher@example.test');
 SELECT * INTO mw FROM iam.resolve_oidc_memberships('urn:ozzyl:school:identity',worker.subject);
 IF NOT iam.school_native_admit_session(worker.subject,hash_value,NULL,NULL,sw,mw.account_id,mw.tenant_id,mw.membership_id,mw.campus_id,mw.role_ids,clock_timestamp(),clock_timestamp()+interval '30 minutes') THEN RAISE EXCEPTION 'staff login'; END IF;
 r:=platform.basic_staff(s1,'list','{}',NULL);
 SELECT x INTO row_value FROM jsonb_array_elements(r->'staff') x WHERE x->>'id'=staff_id::text;
 req:=jsonb_build_object('staffId',staff_id,'version',(row_value->>'version')::bigint,'name',row_value->>'name','email',row_value->>'email','status','suspended','reason','QA suspension');
 r:=platform.basic_staff(s1,'update',req,'reactivate-suspend');
 IF r->>'ok' IS DISTINCT FROM 'true' OR iam.is_browser_session_active(sw) THEN RAISE EXCEPTION 'suspend %',r; END IF;
 r:=platform.basic_staff(s1,'list','{}',NULL);
 SELECT x INTO row_value FROM jsonb_array_elements(r->'staff') x WHERE x->>'id'=staff_id::text;
 IF row_value->>'loginStatus' IS DISTINCT FROM 'suspended' THEN RAISE EXCEPTION 'suspended login readback %',row_value; END IF;
 req:=jsonb_build_object('staffId',staff_id,'version',(row_value->>'version')::bigint,'reason','QA explicit restoration');
 r:=platform.basic_staff(s1,'reactivate-login',req,'reactivate-inactive');
 IF r->>'reason' IS DISTINCT FROM 'revision-conflict' THEN RAISE EXCEPTION 'inactive profile %',r; END IF;
 r:=platform.basic_staff(s1,'update',req||jsonb_build_object('name',row_value->>'name','email',row_value->>'email','status','active'),'reactivate-profile');
 IF r->>'ok' IS DISTINCT FROM 'true' OR EXISTS(SELECT 1 FROM iam.resolve_oidc_memberships('urn:ozzyl:school:identity',worker.subject)) THEN RAISE EXCEPTION 'profile regrant %',r; END IF;
 r:=platform.basic_staff(s1,'list','{}',NULL);
 SELECT x INTO row_value FROM jsonb_array_elements(r->'staff') x WHERE x->>'id'=staff_id::text;
 req:=jsonb_build_object('staffId',staff_id,'version',(row_value->>'version')::bigint,'reason','QA explicit restoration');
 r:=platform.basic_staff(s2,'reactivate-login',req,'reactivate-cross-school');
 IF r->>'reason' IS DISTINCT FROM 'scope-not-found' THEN RAISE EXCEPTION 'cross school %',r; END IF;
 r:=platform.basic_staff(s1,'reactivate-login',req,'reactivate-login-success');
 IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'restore %',r; END IF;
 r:=platform.basic_staff(s1,'reactivate-login',req,'reactivate-login-success');
 IF r->>'replayed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'replay %',r; END IF;
 r:=platform.basic_staff(s1,'reactivate-login',req||jsonb_build_object('reason','Different request'),'reactivate-login-success');
 IF r->>'reason' IS DISTINCT FROM 'conflict' THEN RAISE EXCEPTION 'changed payload replay %',r; END IF;
 r:=platform.basic_staff(s1,'list','{}',NULL);
 SELECT x INTO row_value FROM jsonb_array_elements(r->'staff') x WHERE x->>'id'=staff_id::text;
 IF row_value->>'loginStatus' IS DISTINCT FROM 'active' OR (row_value->>'version')::bigint IS DISTINCT FROM (req->>'version')::bigint+1 THEN RAISE EXCEPTION 'reactivation readback %',row_value; END IF;
 IF iam.is_browser_session_active(sw) THEN RAISE EXCEPTION 'old session revived'; END IF;
 SELECT * INTO mw FROM iam.resolve_oidc_memberships('urn:ozzyl:school:identity',worker.subject);
 IF NOT iam.school_native_admit_session(worker.subject,hash_value,NULL,NULL,sn,mw.account_id,mw.tenant_id,mw.membership_id,mw.campus_id,mw.role_ids,clock_timestamp(),clock_timestamp()+interval '30 minutes') THEN RAISE EXCEPTION 'new staff login'; END IF;
 IF NOT EXISTS(SELECT 1 FROM iam.resolve_browser_workspace(sn) WHERE role_key='teacher' AND 'attendance.take'=ANY(capabilities) AND NOT ('school.basic.setup'=ANY(capabilities))) THEN RAISE EXCEPTION 'role parity'; END IF;
 r:=platform.basic_staff(sn,'reactivate-login',req,'reactivate-login-success');
 IF r->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'staff replay denied %',r; END IF;
 r:=platform.basic_staff(sw,'reactivate-login',req,'reactivate-login-success');
 IF r->>'reason' IS DISTINCT FROM 'session-inactive' THEN RAISE EXCEPTION 'revoked session replay denied %',r; END IF;
 r:=platform.basic_staff(s1,'reactivate-login',req,'reactivate-stale-version');
 IF r->>'reason' IS DISTINCT FROM 'revision-conflict' THEN RAISE EXCEPTION 'stale %',r; END IF;
 -- Pass only transaction-local synthetic fixture references to the privileged test setup.
 PERFORM set_config('school_test.reactivation_session',s1::text,true);
 PERFORM set_config('school_test.reactivation_tenant',m1.tenant_id::text,true);
 PERFORM set_config('school_test.reactivation_request',req::text,true);
END $test$;
RESET ROLE;
-- The disposable PostgreSQL harness runs as postgres. Simulate a policy change
-- while retaining the original owner's session and school.setup permission.
DO $fixture$
DECLARE affected integer;
BEGIN
 DELETE FROM iam.role_permission rp
 USING iam.role r
 WHERE rp.tenant_id=r.tenant_id AND rp.role_id=r.role_id
   AND r.tenant_id=current_setting('school_test.reactivation_tenant')::uuid
   AND r.role_key='admin' AND rp.permission_key='school.basic.roles.manage';
 GET DIAGNOSTICS affected = ROW_COUNT;
 IF affected<>1 THEN RAISE EXCEPTION 'expected one synthetic role grant to revoke, found %',affected; END IF;
END $fixture$;
SET ROLE app_production_runtime;
DO $replay$
DECLARE s uuid:=current_setting('school_test.reactivation_session')::uuid;
 req jsonb:=current_setting('school_test.reactivation_request')::jsonb;
 r jsonb;
BEGIN
 IF iam.evaluate_browser_permission(s,'school.basic.setup')->>'allowed' IS DISTINCT FROM 'true'
 OR iam.evaluate_browser_permission(s,'school.basic.roles.manage')->>'allowed' IS DISTINCT FROM 'false' THEN
   RAISE EXCEPTION 'fixture must retain setup but lose roles.manage';
 END IF;
 r:=platform.basic_staff(s,'reactivate-login',req,'reactivate-login-success');
 IF r->>'reason' IS DISTINCT FROM 'permission-denied' THEN
   RAISE EXCEPTION 'same actor replay after permission removal %',r;
 END IF;
END $replay$;
RESET ROLE;
SELECT 'Explicit staff login reactivation, profile separation, cross-tenant rejection, new session, old-session revocation and permission-revoked replay denial PASS' AS result;
ROLLBACK;
