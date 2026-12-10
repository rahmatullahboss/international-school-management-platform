\set ON_ERROR_STOP on
BEGIN;
SET ROLE app_production_runtime;
DO $test$
DECLARE a text:=repeat('7',64); b text:=repeat('8',64); tok text:=repeat('9',64); teacher_tok text:=repeat('a',64);
 hash_value text:='scrypt:32768:8:3:'||repeat('e',32)||':'||repeat('f',64);
 owner1 record; owner2 record; cashier record; teacher record; m1 record; m2 record; mc record; mt record;
 s1 uuid:=gen_random_uuid(); s2 uuid:=gen_random_uuid(); sc uuid:=gen_random_uuid(); st uuid:=gen_random_uuid(); staff_id uuid; teacher_staff uuid; result jsonb; caps text[]; cash_id uuid; today date:=(clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date;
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
 result:=platform.basic_finance_setup(s1,'bootstrap',jsonb_build_object('startsOn',date_trunc('year',today)::date,'endsOn',(date_trunc('year',today)+interval '1 year - 1 day')::date,'openingCutover',date_trunc('month',today)::date,'invoicePrefix','INV-','receiptPrefix','RC-','refundPrefix','RF-'),'native-cashier-bootstrap');
 IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'native finance bootstrap %',result; END IF;
 IF platform.basic_finance_setup(s1,'list','{}',NULL)->>'ready' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'native finance not ready'; END IF;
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
 result:=platform.basic_cash_counter(sc,'open','{"amountMinor":"0"}','native-cashier-open');
 IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'cashier open %',result; END IF;
 cash_id:=(result->>'cashierSessionId')::uuid;
 result:=platform.basic_cash_counter(s2,'close',jsonb_build_object('cashierSessionId',cash_id,'amountMinor','0'),'native-cashier-cross-close');
 IF result->>'ok' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'cross school cash close %',result; END IF;
 result:=platform.basic_cash_counter(sc,'close',jsonb_build_object('cashierSessionId',cash_id,'amountMinor','0'),'native-cashier-close');
 IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'cashier close %',result; END IF;

  -- The same original native Owner must be able to invite an independent
  -- Teacher without enrolling MFA. Teacher login stays AAL1 and cannot grant
  -- marks approval, publish exams, invite staff or cross school boundaries.
  result:=platform.basic_staff(s1,'create',
    jsonb_build_object('number','TCHR01','name','Teacher QA','email','teacher-aal1-qa@example.test','joinedOn',current_date-1),
    'native-teacher-aal1-create');
  IF result->>'ok' IS DISTINCT FROM 'true'
  THEN RAISE EXCEPTION 'teacher profile creation: %',result; END IF;
  teacher_staff:=(result->>'id')::uuid;
  IF iam.school_native_invitation_admin(s2,'issue',teacher_staff,'teacher',teacher_tok,NULL,NULL)->>'ok' IS DISTINCT FROM 'false'
  THEN RAISE EXCEPTION 'other school attempted Teacher invite'; END IF;
  IF iam.school_native_invitation_admin(s1,'issue',teacher_staff,'admin',teacher_tok,NULL,NULL)->>'ok' IS DISTINCT FROM 'false'
  THEN RAISE EXCEPTION 'Owner used invitation to escalate Teacher to Admin'; END IF;
  result:=iam.school_native_invitation_admin(s1,'issue',teacher_staff,'teacher',teacher_tok,NULL,NULL);
  IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'original Owner AAL1 Teacher invite: %',result; END IF;
  IF NOT iam.school_native_invitation_accept(teacher_tok,hash_value,NULL,NULL)
  THEN RAISE EXCEPTION 'Teacher password-only invitation acceptance'; END IF;
  IF iam.school_native_invitation_accept(teacher_tok,hash_value,NULL,NULL)
  THEN RAISE EXCEPTION 'Teacher invitation replay'; END IF;
  SELECT * INTO teacher FROM iam.school_native_lookup('teacher-aal1-qa@example.test');
  SELECT * INTO mt FROM iam.resolve_oidc_memberships('urn:ozzyl:school:identity',teacher.subject);
  IF mt.tenant_id IS DISTINCT FROM m1.tenant_id OR mt.campus_id IS DISTINCT FROM m1.campus_id
  THEN RAISE EXCEPTION 'invited Teacher crossed Owner school scope'; END IF;
  IF NOT iam.school_native_admit_session(teacher.subject,hash_value,NULL,NULL,
     st,mt.account_id,mt.tenant_id,mt.membership_id,mt.campus_id,mt.role_ids,
     clock_timestamp(),clock_timestamp()+interval '30 minutes')
  THEN RAISE EXCEPTION 'invited Teacher native AAL1 login'; END IF;
  IF NOT COALESCE((iam.evaluate_browser_permission(st,'academics.marks.write')->>'allowed')::boolean,false)
   OR COALESCE((iam.evaluate_browser_permission(st,'academics.marks.approve')->>'allowed')::boolean,false)
   OR COALESCE((iam.evaluate_browser_permission(st,'academics.exam.approve')->>'allowed')::boolean,false)
   OR COALESCE((iam.evaluate_browser_permission(st,'billing.refund.approve')->>'allowed')::boolean,false)
  THEN RAISE EXCEPTION 'Teacher role grants or privileged AAL2 separation invalid'; END IF;
  IF iam.school_native_invitation_admin(st,'list',NULL,NULL,NULL,NULL,NULL)->>'ok' IS DISTINCT FROM 'false'
     OR platform.basic_staff(st,'list','{}',NULL)->>'ok' IS DISTINCT FROM 'false'
  THEN RAISE EXCEPTION 'Teacher acquired staff administration access'; END IF;
END $test$;
RESET ROLE;
SELECT 'Native Owner AAL1 cashier and Teacher invitation, password-only Teacher login, cross-school denial and separate approval permissions PASS' AS result;
ROLLBACK;
