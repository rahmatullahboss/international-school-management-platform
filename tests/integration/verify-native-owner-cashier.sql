\set ON_ERROR_STOP on
BEGIN;
SET ROLE app_production_runtime;
DO $test$
DECLARE a text:=repeat('7',64); b text:=repeat('8',64); tok text:=repeat('9',64);
 hash_value text:='scrypt:32768:8:3:'||repeat('e',32)||':'||repeat('f',64);
 owner1 record; owner2 record; cashier record; m1 record; m2 record; mc record;
 s1 uuid:=gen_random_uuid(); s2 uuid:=gen_random_uuid(); sc uuid:=gen_random_uuid(); staff_id uuid; result jsonb; caps text[];
BEGIN
 IF NOT iam.school_native_begin('cashier-owner-one@example.test','Cashier QA One','Owner One',a) OR NOT iam.school_native_complete(a,hash_value,NULL,NULL) THEN RAISE EXCEPTION 'owner one'; END IF;
 IF NOT iam.school_native_begin('cashier-owner-two@example.test','Cashier QA Two','Owner Two',b) OR NOT iam.school_native_complete(b,hash_value,NULL,NULL) THEN RAISE EXCEPTION 'owner two'; END IF;
 SELECT * INTO owner1 FROM iam.school_native_lookup('cashier-owner-one@example.test');
 SELECT * INTO owner2 FROM iam.school_native_lookup('cashier-owner-two@example.test');
 SELECT * INTO m1 FROM iam.resolve_oidc_memberships('urn:ozzyl:school:identity',owner1.subject);
 SELECT * INTO m2 FROM iam.resolve_oidc_memberships('urn:ozzyl:school:identity',owner2.subject);
 IF NOT iam.school_native_admit_session(owner1.subject,hash_value,NULL,NULL,s1,m1.account_id,m1.tenant_id,m1.membership_id,m1.campus_id,m1.role_ids,clock_timestamp(),clock_timestamp()+interval '30 minutes') THEN RAISE EXCEPTION 'owner one AAL1'; END IF;
 IF NOT iam.school_native_admit_session(owner2.subject,hash_value,NULL,NULL,s2,m2.account_id,m2.tenant_id,m2.membership_id,m2.campus_id,m2.role_ids,clock_timestamp(),clock_timestamp()+interval '30 minutes') THEN RAISE EXCEPTION 'owner two AAL1'; END IF;
 IF platform.basic_school_setup(s1,'list','{}',NULL)->>'ok'<>'true' THEN RAISE EXCEPTION 'owner setup'; END IF;
 IF platform.basic_school_setup(s1,'list','{}',NULL)->>'canRoles'<>'false' THEN RAISE EXCEPTION 'privileged role change must still require MFA'; END IF;
 IF platform.basic_finance_setup(s1,'list','{}',NULL)->>'empty'<>'true' THEN RAISE EXCEPTION 'finance onboarding'; END IF;
 IF COALESCE((iam.evaluate_browser_permission(s1,'billing.refund.approve')->>'allowed')::boolean,false) THEN RAISE EXCEPTION 'approval bypass'; END IF;
 result:=platform.basic_staff(s1,'create',jsonb_build_object('number','CASH01','name','Cashier QA','email','cashier-qa@example.test','joinedOn',current_date-1),'native-cashier-create');
 IF result->>'ok'<>'true' THEN RAISE EXCEPTION 'staff create %',result; END IF; staff_id:=(result->>'id')::uuid;
 IF iam.school_native_invitation_admin(s2,'issue',staff_id,'cashier',tok,NULL,NULL)->>'ok'<>'false' THEN RAISE EXCEPTION 'cross school invitation'; END IF;
 IF iam.school_native_invitation_admin(s1,'issue',staff_id,'admin',tok,NULL,NULL)->>'ok'<>'false' THEN RAISE EXCEPTION 'admin escalation'; END IF;
 IF iam.school_native_invitation_admin(s1,'issue',staff_id,'cashier',tok,NULL,NULL)->>'ok'<>'true' THEN RAISE EXCEPTION 'cashier invite'; END IF;
 IF NOT iam.school_native_invitation_accept(tok,hash_value,NULL,NULL) THEN RAISE EXCEPTION 'cashier accept'; END IF;
 IF iam.school_native_invitation_accept(tok,hash_value,NULL,NULL) THEN RAISE EXCEPTION 'invite replay'; END IF;
 SELECT * INTO cashier FROM iam.school_native_lookup('cashier-qa@example.test');
 SELECT * INTO mc FROM iam.resolve_oidc_memberships('urn:ozzyl:school:identity',cashier.subject);
 IF NOT iam.school_native_admit_session(cashier.subject,hash_value,NULL,NULL,sc,mc.account_id,mc.tenant_id,mc.membership_id,mc.campus_id,mc.role_ids,clock_timestamp(),clock_timestamp()+interval '30 minutes') THEN RAISE EXCEPTION 'cashier login'; END IF;
 SELECT capabilities INTO caps FROM iam.resolve_browser_workspace(sc) WHERE role_key='finance';
 IF caps IS NULL OR cardinality(caps)<>4 OR NOT caps @> ARRAY['billing.payment.verify','billing.allocation.write','cashier.session.open','cashier.session.close'] THEN RAISE EXCEPTION 'cashier capabilities %',caps; END IF;
 IF NOT COALESCE((iam.evaluate_browser_permission(sc,'billing.payment.verify')->>'allowed')::boolean,false) OR COALESCE((iam.evaluate_browser_permission(sc,'hr.salary.write')->>'allowed')::boolean,false) OR COALESCE((iam.evaluate_browser_permission(sc,'billing.refund.approve')->>'allowed')::boolean,false) THEN RAISE EXCEPTION 'cashier permission boundary'; END IF;
 IF platform.basic_staff(sc,'list','{}',NULL)->>'ok'<>'false' OR platform.basic_finance_setup(sc,'list','{}',NULL)->>'ok'<>'false' OR iam.school_native_invitation_admin(sc,'list',NULL,NULL,NULL,NULL,NULL)->>'ok'<>'false' THEN RAISE EXCEPTION 'cashier unauthorized access'; END IF;
END $test$;
RESET ROLE;
SELECT 'Native owner AAL1 onboarding and isolated cashier invitation, login, scope and permission boundaries PASS' AS result;
ROLLBACK;
