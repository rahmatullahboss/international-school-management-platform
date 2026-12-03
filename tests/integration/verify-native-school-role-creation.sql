\set ON_ERROR_STOP on
BEGIN;
SET ROLE app_production_runtime;
DO $test$
DECLARE d1 text:=repeat('7',64); d2 text:=repeat('8',64);
 envelope text:=repeat('b',24)||':'||repeat('c',64)||':'||repeat('d',32);
 hash_value text:='scrypt:32768:8:3:'||repeat('e',32)||':'||repeat('f',64);
 ctr bigint:=floor(extract(epoch from clock_timestamp())/30);
 o1 record; o2 record; m1 record; m2 record;
 s1 uuid:=gen_random_uuid(); s2 uuid:=gen_random_uuid();
 r jsonb; req jsonb; rid text; row_value jsonb; p text;
BEGIN
 IF NOT iam.school_native_begin('role-qa-one@example.test','Role QA One','Owner One',d1)
 OR NOT iam.school_native_enrollment_mfa(d1,envelope) OR NOT iam.school_native_complete(d1,hash_value,envelope,ctr-1) THEN RAISE EXCEPTION 'owner one'; END IF;
 IF NOT iam.school_native_begin('role-qa-two@example.test','Role QA Two','Owner Two',d2)
 OR NOT iam.school_native_complete(d2,hash_value,NULL,NULL) THEN RAISE EXCEPTION 'owner two'; END IF;
 SELECT * INTO o1 FROM iam.school_native_lookup('role-qa-one@example.test');
 SELECT * INTO o2 FROM iam.school_native_lookup('role-qa-two@example.test');
 SELECT * INTO m1 FROM iam.resolve_oidc_memberships('urn:ozzyl:school:identity',o1.subject);
 SELECT * INTO m2 FROM iam.resolve_oidc_memberships('urn:ozzyl:school:identity',o2.subject);
 IF NOT iam.school_native_admit_session(o1.subject,hash_value,envelope,ctr,s1,m1.account_id,m1.tenant_id,m1.membership_id,m1.campus_id,m1.role_ids,clock_timestamp(),clock_timestamp()+interval '30 minutes') THEN RAISE EXCEPTION 'owner one session'; END IF;
 IF NOT iam.school_native_admit_session(o2.subject,hash_value,NULL,NULL,s2,m2.account_id,m2.tenant_id,m2.membership_id,m2.campus_id,m2.role_ids,clock_timestamp(),clock_timestamp()+interval '30 minutes') THEN RAISE EXCEPTION 'owner two session'; END IF;
 req:='{"code":"custom-principal","name":"Principal","preset":"principal"}';
 r:=platform.basic_school_setup(s2,'role-create',req,'role-create-low');
 IF r->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'AAL1 denial %',r; END IF;
 r:=platform.basic_school_setup(s1,'role-create',req||'{"code":"admin"}','role-create-reserved');
 IF r->>'reason' IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'reserved key %',r; END IF;
 r:=platform.basic_school_setup(s1,'role-create',req||'{"preset":"admin"}','role-create-escalate');
 IF r->>'reason' IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'bad preset %',r; END IF;
 r:=platform.basic_school_setup(s1,'role-create',req,'role-create-principal');
 IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'principal %',r; END IF; rid:=r->>'id';
 r:=platform.basic_school_setup(s1,'role-create',req,'role-create-principal');
 IF r->>'replayed' IS DISTINCT FROM 'true' OR r->>'id' IS DISTINCT FROM rid THEN RAISE EXCEPTION 'replay %',r; END IF;
 r:=platform.basic_school_setup(s1,'role-create',req||'{"name":"Changed"}','role-create-principal');
 IF r->>'reason' IS DISTINCT FROM 'conflict' THEN RAISE EXCEPTION 'changed replay %',r; END IF;
 r:=platform.basic_school_setup(s1,'role-create',req,'role-create-duplicate');
 IF r->>'reason' IS DISTINCT FROM 'conflict' THEN RAISE EXCEPTION 'duplicate %',r; END IF;
 r:=platform.basic_school_setup(s1,'list','{}',NULL);
 SELECT x INTO row_value FROM jsonb_array_elements(r->'roles') x WHERE x->>'id'=rid;
 IF row_value->>'editable' IS DISTINCT FROM 'true' OR NOT (row_value->'permissions' @> '["attendance.daily.approve","academics.exam.manage","academics.exam.approve","academics.marks.approve"]'::jsonb) OR jsonb_array_length(row_value->'permissions')<>4 THEN RAISE EXCEPTION 'principal readback %',row_value; END IF;
 FOREACH p IN ARRAY ARRAY['manager','hr','blank'] LOOP
  r:=platform.basic_school_setup(s1,'role-create',jsonb_build_object('code','custom-'||p,'name',p,'preset',p),'role-create-'||p);
  IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'preset %: %',p,r; END IF;
 END LOOP;
 r:=platform.basic_school_setup(s1,'permission',jsonb_build_object('roleId',rid,'permission','attendance.daily.approve','enabled',false,'expectedEnabled',true),'role-edit-preset');
 IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'preset edit %',r; END IF;
 r:=platform.basic_school_setup(s1,'permission',jsonb_build_object('roleId',rid,'permission','school.basic.roles.manage','enabled',true,'expectedEnabled',false),'role-edit-denied');
 IF r->>'reason' IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'privileged grant %',r; END IF;
 PERFORM set_config('school_test.role_tenant',m1.tenant_id::text,true);
END $test$;
RESET ROLE;
DO $verify$
DECLARE tenant uuid:=current_setting('school_test.role_tenant')::uuid;
BEGIN
 IF (SELECT count(*) FROM iam.role r WHERE r.tenant_id=tenant AND r.role_key LIKE 'custom-%' AND NOT r.system_role)<>4 THEN RAISE EXCEPTION 'custom role count'; END IF;
 IF EXISTS(SELECT 1 FROM iam.membership_role mr JOIN iam.role r USING(tenant_id,role_id) WHERE r.tenant_id=tenant AND r.role_key LIKE 'custom-%') OR EXISTS(SELECT 1 FROM iam.oidc_membership_role_binding rb JOIN iam.role r USING(tenant_id,role_id) WHERE r.tenant_id=tenant AND r.role_key LIKE 'custom-%') THEN RAISE EXCEPTION 'unexpected role assignment'; END IF;
 IF (SELECT count(*) FROM audit.audit_event a WHERE a.tenant_id=tenant AND a.action='school.basic.role.create')<>4 THEN RAISE EXCEPTION 'role audit count'; END IF;
END $verify$;
SELECT 'Canonical custom role creation, editable presets, AAL2, reserved keys, replay and no implicit assignments PASS' AS result;
ROLLBACK;
