\set ON_ERROR_STOP on
-- One preapproved existing identity without person link. No real accounts.
INSERT INTO iam.account(account_id,provider,provider_subject,email) VALUES('99500000-0000-4000-8000-000000000004','https://identity.school.test','staff-fixture','staff-fixture@example.test');
INSERT INTO iam.membership(tenant_id,membership_id,account_id,campus_id) VALUES('99300000-0000-4000-8000-000000000001','99500000-0000-4000-8000-000000000006','99500000-0000-4000-8000-000000000004','99300000-0000-4000-8000-000000000003');
INSERT INTO iam.oidc_membership_binding(binding_id,provider_issuer,provider_subject,account_id,tenant_id,membership_id,campus_id) VALUES('99500000-0000-4000-8000-000000000007','https://identity.school.test','staff-fixture','99500000-0000-4000-8000-000000000004','99300000-0000-4000-8000-000000000001','99500000-0000-4000-8000-000000000006','99300000-0000-4000-8000-000000000003');
INSERT INTO iam.oidc_membership_role_binding(tenant_id,binding_id,role_id) VALUES('99300000-0000-4000-8000-000000000001','99500000-0000-4000-8000-000000000007','99300000-0000-4000-8000-000000000015');
SET ROLE app_production_runtime;
DO $test$
DECLARE a uuid:='99300000-0000-4000-8000-000000000008'; low uuid:='99300000-0000-4000-8000-000000000009'; teacher uuid:='99300000-0000-4000-8000-000000000020'; req jsonb; res jsonb; sid text;
BEGIN
 req:=jsonb_build_object('number','NEW-STAFF','name','নতুন শিক্ষক','email','staff-fixture@example.test','joinedOn',(clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date);
 res:=platform.basic_staff(low,'create',req,'staff-low-001');IF res->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'low %',res;END IF;
 res:=platform.basic_staff(teacher,'list','{}','');IF res->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'teacher %',res;END IF;
 res:=platform.basic_staff(a,'create',req,'staff-create-001');IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'create %',res;END IF;sid:=res->>'id';
 res:=platform.basic_staff(a,'create',req,'staff-create-001');IF res->>'replayed' IS DISTINCT FROM 'true' OR res->>'id'<>sid THEN RAISE EXCEPTION 'replay';END IF;
 res:=platform.basic_staff(a,'create',req,'staff-duplicate-001');IF res->>'reason' IS DISTINCT FROM 'conflict' THEN RAISE EXCEPTION 'duplicate %',res;END IF;
 res:=platform.basic_staff(a,'link',jsonb_build_object('staffId',sid,'accountId','95100000-0000-4000-8000-000000000004'),'staff-other-tenant');IF res->>'reason' IS DISTINCT FROM 'scope-not-found' THEN RAISE EXCEPTION 'scope %',res;END IF;
 res:=platform.basic_staff(a,'link',jsonb_build_object('staffId',sid,'accountId','99300000-0000-4000-8000-000000000004'),'staff-self-link');IF res->>'reason' IS DISTINCT FROM 'scope-not-found' THEN RAISE EXCEPTION 'self %',res;END IF;
 res:=platform.basic_staff(a,'list','{}','');IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(res->'identities') x WHERE x->>'id'='99500000-0000-4000-8000-000000000004') THEN RAISE EXCEPTION 'approved identity not listed';END IF;
 req:=jsonb_build_object('staffId',sid,'accountId','99500000-0000-4000-8000-000000000004');
 res:=platform.basic_staff(a,'link',req,'staff-link-001');IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'link %',res;END IF;
 res:=platform.basic_staff(a,'link',req,'staff-link-001');IF res->>'replayed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'link replay';END IF;
 res:=platform.basic_staff(a,'list','{}','');IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(res->'staff') x WHERE x->>'id'=sid AND x->>'linked'='true') THEN RAISE EXCEPTION 'linked readback';END IF;
 res:=platform.basic_school_setup(a,'list','{}','');IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(res->'staff') x WHERE x->>'id'=sid AND x->>'loginLinked'='true') THEN RAISE EXCEPTION 'assignment setup readback';END IF;
END $test$;
RESET ROLE;
SELECT 'Staff registration and preapproved identity linkage, role and tenant denial, replay PASS' AS result;
