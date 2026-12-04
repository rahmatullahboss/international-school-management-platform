-- AUTH-18: individual permission snapshots use canonical single-member roles. No live inheritance; reassigning restores shared role policy.
ALTER TABLE platform.operator_domain_command_receipt DROP CONSTRAINT operator_domain_command_receipt_command_type_check;
ALTER TABLE platform.operator_domain_command_receipt ADD CONSTRAINT operator_domain_command_receipt_command_type_check CHECK(command_type IN (
 'admissions.application.review.record','admissions.application.offer.issue','admissions.application.offer.accept','admissions.application.applicant.convert',
 'finance.bank-line.reconcile','support.break-glass.request','sis.office.student.register','sis.office.student.correct',
 'finance.cash.collect','finance.cash.open','finance.cash.close','finance.cash.reverse.request','finance.cash.reverse.approve','finance.cash.reverse.settle',
 'finance.fee.item','finance.fee.schedule','finance.fee.generate','finance.fee.post','finance.fee.opening',
 'attendance.daily.save','attendance.daily.submit','attendance.daily.correct.request','attendance.daily.correct.approve','sis.office.student.photo',
 'academics.exam.create','academics.exam.subject','academics.exam.publish','academics.exam.question.save','academics.exam.question.finalize',
 'school.basic.profile','school.basic.year','school.basic.term','school.basic.curriculum','school.basic.program','school.basic.course','school.basic.section','school.basic.placement','school.basic.teacher','school.basic.policy','school.basic.policy.select','school.basic.permission','school.basic.branding','school.basic.finance.bootstrap','school.basic.staff.create','school.basic.staff.link','academics.marks.prepare','academics.marks.save','academics.marks.finalize','academics.timetable.publish','school.basic.staff.update','sis.office.lifecycle.move','sis.office.lifecycle.promote','sis.office.lifecycle.withdraw','finance.expense.account','finance.expense.request','finance.expense.review','finance.expense.pay','hr.basic.attendance.save','hr.basic.attendance.correct','finance.expense.cancel','finance.expense.reverse.request','finance.expense.reverse.approve','finance.expense.reverse.settle','academics.marks.correct.request','academics.marks.correct.decide','academics.timetable.replace','school.basic.finance.period','school.basic.staff.reactivate-login','school.basic.role.create','school.basic.staff.assign-role','school.basic.staff.personal-permission'
));
CREATE OR REPLACE FUNCTION iam.is_school_custom_staff_role(p_tenant uuid,p_role uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,iam AS $fn$
 SELECT EXISTS(SELECT 1 FROM iam.role r WHERE r.tenant_id=p_tenant AND r.role_id=p_role AND NOT r.system_role AND (r.role_key ~ '^custom-[a-z0-9][a-z0-9-]{0,31}
 AND NOT EXISTS(SELECT 1 FROM iam.role_permission rp WHERE rp.tenant_id=r.tenant_id AND rp.role_id=r.role_id AND NOT(rp.permission_key=ANY(ARRAY['sis.office.register','attendance.take','attendance.daily.approve','academics.exam.manage','academics.exam.approve','academics.exam.question.write','academics.marks.write','academics.marks.approve','hr.attendance.manage','hr.attendance.correct','hr.salary.write','hr.salary.approve','billing.expense.write','billing.expense.approve','billing.fee.write','billing.invoice.write','billing.invoice.post','billing.account.write','billing.opening-balance.write','billing.payment.verify','billing.allocation.write','cashier.session.open','cashier.session.close','billing.refund.request','billing.refund.approve','billing.refund.settle']::text[]))));
$fn$;
REVOKE ALL ON FUNCTION iam.is_school_custom_staff_role(uuid,uuid) FROM PUBLIC,app_runtime,app_production_runtime;
 OR r.role_key ~ '^personal-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}
 AND NOT EXISTS(SELECT 1 FROM iam.role_permission rp WHERE rp.tenant_id=r.tenant_id AND rp.role_id=r.role_id AND NOT(rp.permission_key=ANY(ARRAY['sis.office.register','attendance.take','attendance.daily.approve','academics.exam.manage','academics.exam.approve','academics.exam.question.write','academics.marks.write','academics.marks.approve','hr.attendance.manage','hr.attendance.correct','hr.salary.write','hr.salary.approve','billing.expense.write','billing.expense.approve','billing.fee.write','billing.invoice.write','billing.invoice.post','billing.account.write','billing.opening-balance.write','billing.payment.verify','billing.allocation.write','cashier.session.open','cashier.session.close','billing.refund.request','billing.refund.approve','billing.refund.settle']::text[]))));
$fn$;
REVOKE ALL ON FUNCTION iam.is_school_custom_staff_role(uuid,uuid) FROM PUBLIC,app_runtime,app_production_runtime;
)
 AND NOT EXISTS(SELECT 1 FROM iam.role_permission rp WHERE rp.tenant_id=r.tenant_id AND rp.role_id=r.role_id AND NOT(rp.permission_key=ANY(ARRAY['sis.office.register','attendance.take','attendance.daily.approve','academics.exam.manage','academics.exam.approve','academics.exam.question.write','academics.marks.write','academics.marks.approve','hr.attendance.manage','hr.attendance.correct','hr.salary.write','hr.salary.approve','billing.expense.write','billing.expense.approve','billing.fee.write','billing.invoice.write','billing.invoice.post','billing.account.write','billing.opening-balance.write','billing.payment.verify','billing.allocation.write','cashier.session.open','cashier.session.close','billing.refund.request','billing.refund.approve','billing.refund.settle']::text[]))));
$fn$;
REVOKE ALL ON FUNCTION iam.is_school_custom_staff_role(uuid,uuid) FROM PUBLIC,app_runtime,app_production_runtime;
CREATE OR REPLACE FUNCTION platform.basic_staff(p_session uuid,p_action text,p_payload jsonb,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,platform,iam,tenancy,people,hr,billing,audit,pg_temp AS $fn$
DECLARE ctx record; entity uuid; today date; staff hr.staff_profile%ROWTYPE; sid uuid; aid uuid; person_value uuid; name_value text; number_value text; email_value text; join_day date; cmd text; digest_value text; prior platform.operator_domain_command_receipt%ROWTYPE; result jsonb; status_value text; old_status text; reason_value text; linked_count integer; membership_value uuid; binding_value uuid; role_value uuid; next_role uuid; personal_key text; permission_value text; enabled_value boolean; before_value boolean; current_key text; name_row people.person_name%ROWTYPE; corr uuid:=gen_random_uuid();
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 IF (ctx.assurance_level<>'aal2' AND NOT (p_action IN('list','create') AND iam.is_native_school_owner_session(p_session))) OR NOT COALESCE((iam.evaluate_browser_permission(p_session,'school.basic.setup')->>'allowed')::boolean,false) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 SELECT c.legal_entity_id,(clock_timestamp() AT TIME ZONE c.time_zone)::date INTO entity,today FROM tenancy.campus c WHERE c.tenant_id=ctx.tenant_id AND c.campus_id=ctx.campus_id;
 IF entity IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 IF p_action='list' THEN
 RETURN jsonb_build_object('ok',true,'date',today,'staff',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',h.staff_id,'name',h.display_name,'number',h.staff_number,'email',h.work_email,'status',h.employment_status,'joinedOn',h.joined_on,'version',h.version,'linked',EXISTS(SELECT 1 FROM iam.person_link l WHERE l.tenant_id=h.tenant_id AND l.person_id::text=h.person_ref), 'roleId',(SELECT CASE WHEN count(*)=1 THEN min(r.role_id::text) END FROM iam.person_link l JOIN iam.membership m ON m.tenant_id=l.tenant_id AND m.account_id=l.account_id JOIN iam.membership_role mr ON mr.tenant_id=m.tenant_id AND mr.membership_id=m.membership_id JOIN iam.oidc_membership_binding b ON b.tenant_id=m.tenant_id AND b.membership_id=m.membership_id AND b.account_id=m.account_id AND b.campus_id=m.campus_id JOIN iam.oidc_membership_role_binding rb ON rb.tenant_id=b.tenant_id AND rb.binding_id=b.binding_id AND rb.role_id=mr.role_id JOIN iam.role r ON r.tenant_id=mr.tenant_id AND r.role_id=mr.role_id WHERE l.tenant_id=h.tenant_id AND l.person_id::text=h.person_ref AND m.campus_id=h.campus_id AND m.status='active' AND b.status='active'), 'loginStatus',CASE WHEN NOT EXISTS(SELECT 1 FROM iam.person_link l WHERE l.tenant_id=h.tenant_id AND l.person_id::text=h.person_ref) THEN 'unlinked' WHEN EXISTS(SELECT 1 FROM iam.person_link l JOIN iam.account a ON a.account_id=l.account_id JOIN iam.membership m ON m.account_id=a.account_id AND m.tenant_id=l.tenant_id JOIN iam.oidc_membership_binding b ON b.tenant_id=m.tenant_id AND b.membership_id=m.membership_id AND b.account_id=a.account_id AND b.campus_id=m.campus_id WHERE l.tenant_id=h.tenant_id AND l.person_id::text=h.person_ref AND m.campus_id=h.campus_id AND m.status='active' AND b.status='active' AND a.disabled_at IS NULL) THEN 'active' WHEN EXISTS(SELECT 1 FROM iam.person_link l JOIN iam.account a ON a.account_id=l.account_id JOIN iam.membership m ON m.account_id=a.account_id AND m.tenant_id=l.tenant_id JOIN iam.oidc_membership_binding b ON b.tenant_id=m.tenant_id AND b.membership_id=m.membership_id AND b.account_id=a.account_id AND b.campus_id=m.campus_id WHERE l.tenant_id=h.tenant_id AND l.person_id::text=h.person_ref AND m.campus_id=h.campus_id AND m.status='suspended' AND b.status='suspended' AND a.disabled_at IS NULL) THEN 'suspended' ELSE 'review-required' END) ORDER BY h.display_name) FROM hr.staff_profile h WHERE h.tenant_id=ctx.tenant_id AND h.campus_id=ctx.campus_id),'[]'),'identities',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',a.account_id,'email',a.email,'role',r.role_key) ORDER BY a.email) FROM iam.account a JOIN iam.membership m ON m.account_id=a.account_id JOIN iam.oidc_membership_binding b ON b.tenant_id=m.tenant_id AND b.membership_id=m.membership_id AND b.account_id=a.account_id AND b.campus_id=m.campus_id JOIN iam.oidc_membership_role_binding rb ON rb.tenant_id=b.tenant_id AND rb.binding_id=b.binding_id JOIN iam.role r ON r.tenant_id=rb.tenant_id AND r.role_id=rb.role_id WHERE m.tenant_id=ctx.tenant_id AND m.campus_id=ctx.campus_id AND m.status='active' AND b.status='active' AND a.disabled_at IS NULL AND a.email IS NOT NULL AND (r.role_key IN('teacher','admissions','finance','cashier') OR iam.is_school_custom_staff_role(r.tenant_id,r.role_id)) AND (SELECT count(*) FROM iam.oidc_membership_role_binding x WHERE x.binding_id=b.binding_id)=1 AND NOT EXISTS(SELECT 1 FROM iam.person_link l WHERE l.tenant_id=ctx.tenant_id AND l.account_id=a.account_id)),'[]'));
 END IF;
 cmd:=CASE p_action WHEN 'create' THEN 'school.basic.staff.create' WHEN 'link' THEN 'school.basic.staff.link' WHEN 'update' THEN 'school.basic.staff.update' WHEN 'reactivate-login' THEN 'school.basic.staff.reactivate-login' WHEN 'assign-role' THEN 'school.basic.staff.assign-role' WHEN 'personal-permission' THEN 'school.basic.staff.personal-permission' END;
 IF cmd IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 -- Recheck dedicated role-management authority before returning any command receipt.
 IF p_action IN('reactivate-login','assign-role','personal-permission') AND NOT COALESCE((iam.evaluate_browser_permission(p_session,'school.basic.roles.manage')->>'allowed')::boolean,false) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 IF p_action IN('assign-role','personal-permission') THEN
  IF (SELECT count(*) FROM tenancy.campus c WHERE c.tenant_id=ctx.tenant_id)<>1 THEN RETURN jsonb_build_object('ok',false,'reason','tenant-admin-required'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|school-basic-setup',0));
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|basic-staff',0));
 digest_value:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
 SELECT * INTO prior FROM platform.operator_domain_command_receipt WHERE tenant_id=ctx.tenant_id AND membership_id=ctx.membership_id AND campus_id=ctx.campus_id AND command_type=cmd AND idempotency_key=p_key;
 IF FOUND THEN IF prior.request_hash<>digest_value THEN RETURN jsonb_build_object('ok',false,'reason','conflict');END IF;RETURN prior.response_body||jsonb_build_object('replayed',true);END IF;
 IF p_action='create' THEN
 IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>4 OR NOT(p_payload ?& ARRAY['number','name','email','joinedOn']) THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 number_value:=upper(btrim(p_payload->>'number'));name_value:=btrim(p_payload->>'name');email_value:=lower(btrim(p_payload->>'email'));join_day:=(p_payload->>'joinedOn')::date;
 IF COALESCE(number_value,'') !~ '^[A-Z0-9][A-Z0-9._-]{0,39}$' OR COALESCE(length(name_value),0) NOT BETWEEN 1 AND 180 OR COALESCE(length(email_value),0) NOT BETWEEN 3 AND 254 OR email_value !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' OR join_day IS NULL OR join_day>today THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 IF EXISTS(SELECT 1 FROM hr.staff_profile h WHERE h.tenant_id=ctx.tenant_id AND (h.staff_number=number_value OR h.work_email=email_value)) THEN RETURN jsonb_build_object('ok',false,'reason','conflict');END IF;
 INSERT INTO people.person(tenant_id,status) VALUES(ctx.tenant_id,'active') RETURNING person_id INTO person_value;
 INSERT INTO people.person_name(tenant_id,person_id,usage,given_name,family_name,effective_from) VALUES(ctx.tenant_id,person_value,'legal',name_value,'',join_day);
 INSERT INTO hr.staff_profile(tenant_id,legal_entity_id,campus_id,person_ref,staff_number,display_name,work_email,employment_status,joined_on) VALUES(ctx.tenant_id,entity,ctx.campus_id,person_value::text,number_value,name_value,email_value,'active',join_day) RETURNING staff_id INTO sid;
 ELSIF p_action IN('assign-role','personal-permission') THEN
 IF p_action='assign-role' THEN
  IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>5 OR NOT(p_payload ?& ARRAY['staffId','version','expectedRoleId','roleId','reason']) THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
  next_role:=(p_payload->>'roleId')::uuid;
  IF next_role IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 ELSE
  IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>7 OR NOT(p_payload ?& ARRAY['staffId','version','expectedRoleId','permission','enabled','expectedEnabled','reason']) OR jsonb_typeof(p_payload->'enabled') IS DISTINCT FROM 'boolean' OR jsonb_typeof(p_payload->'expectedEnabled') IS DISTINCT FROM 'boolean' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
  permission_value:=p_payload->>'permission'; enabled_value:=(p_payload->>'enabled')::boolean; before_value:=(p_payload->>'expectedEnabled')::boolean;
  IF permission_value IS NULL OR permission_value NOT IN('sis.office.register','attendance.take','attendance.daily.approve','academics.exam.manage','academics.exam.approve','academics.exam.question.write','academics.marks.write','academics.marks.approve','billing.fee.write','billing.invoice.write','billing.invoice.post','billing.account.write','billing.opening-balance.write','billing.payment.verify','billing.allocation.write','cashier.session.open','cashier.session.close','billing.refund.request','billing.refund.approve','billing.refund.settle','billing.expense.write','billing.expense.approve','hr.attendance.manage','hr.attendance.correct','hr.salary.write','hr.salary.approve') OR NOT EXISTS(SELECT 1 FROM iam.permission p WHERE p.permission_key=permission_value) THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 END IF;
 sid:=(p_payload->>'staffId')::uuid; reason_value:=btrim(p_payload->>'reason');
 IF COALESCE(length(reason_value),0) NOT BETWEEN 3 AND 500 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 SELECT * INTO staff FROM hr.staff_profile h WHERE h.tenant_id=ctx.tenant_id AND h.campus_id=ctx.campus_id AND h.staff_id=sid FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 IF (p_payload->>'version')::bigint IS DISTINCT FROM staff.version OR staff.employment_status<>'active' THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 SELECT count(*),min(l.account_id::text)::uuid INTO linked_count,aid FROM iam.person_link l WHERE l.tenant_id=ctx.tenant_id AND l.person_id=staff.person_ref::uuid;
 IF linked_count<>1 OR aid=ctx.account_id THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 PERFORM 1 FROM iam.account a WHERE a.account_id=aid AND a.disabled_at IS NULL AND lower(a.email::text)=lower(staff.work_email::text) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 IF (SELECT count(*) FROM iam.membership m WHERE m.tenant_id=ctx.tenant_id AND m.account_id=aid)<>1 OR (SELECT count(*) FROM iam.oidc_membership_binding b WHERE b.tenant_id=ctx.tenant_id AND b.account_id=aid)<>1 THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 SELECT m.membership_id INTO membership_value FROM iam.membership m WHERE m.tenant_id=ctx.tenant_id AND m.account_id=aid AND m.campus_id=ctx.campus_id AND m.status='active' FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 SELECT b.binding_id INTO binding_value FROM iam.oidc_membership_binding b WHERE b.tenant_id=ctx.tenant_id AND b.account_id=aid AND b.campus_id=ctx.campus_id AND b.membership_id=membership_value AND b.status='active' AND b.provider_issuer='urn:ozzyl:school:identity' FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 IF (SELECT count(*) FROM iam.membership_role mr WHERE mr.tenant_id=ctx.tenant_id AND mr.membership_id=membership_value)<>1 OR (SELECT count(*) FROM iam.oidc_membership_role_binding rb WHERE rb.tenant_id=ctx.tenant_id AND rb.binding_id=binding_value)<>1 THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 SELECT r.role_id INTO role_value FROM iam.membership_role mr JOIN iam.role r USING(tenant_id,role_id) JOIN iam.oidc_membership_role_binding rb ON rb.tenant_id=r.tenant_id AND rb.role_id=r.role_id AND rb.binding_id=binding_value WHERE mr.tenant_id=ctx.tenant_id AND mr.membership_id=membership_value AND (r.role_key IN('teacher','admissions','finance','cashier') OR iam.is_school_custom_staff_role(r.tenant_id,r.role_id)) AND NOT EXISTS(SELECT 1 FROM iam.role_permission rp WHERE rp.tenant_id=r.tenant_id AND rp.role_id=r.role_id AND (rp.permission_key LIKE 'school.basic.%' OR rp.permission_key LIKE 'support.%'));
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 SELECT r.role_key INTO current_key FROM iam.role r WHERE r.tenant_id=ctx.tenant_id AND r.role_id=role_value;
 personal_key:='personal-'||membership_value::text;
 IF current_key LIKE 'personal-%' AND current_key<>personal_key THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 IF (p_payload->>'expectedRoleId')::uuid IS DISTINCT FROM role_value THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 IF EXISTS(SELECT 1 FROM billing.cashier_session c WHERE c.tenant_id=ctx.tenant_id AND c.legal_entity_id=entity AND c.cashier_id=aid::text AND c.status='open') THEN RETURN jsonb_build_object('ok',false,'reason','cashier-close-required'); END IF;
 IF p_action='assign-role' THEN
  IF next_role=role_value THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 IF NOT EXISTS(SELECT 1 FROM iam.role r WHERE r.tenant_id=ctx.tenant_id AND r.role_id=next_role AND r.role_key NOT LIKE 'personal-%' AND (r.role_key IN('teacher','admissions','finance','cashier') OR iam.is_school_custom_staff_role(r.tenant_id,r.role_id)) AND NOT EXISTS(SELECT 1 FROM iam.role_permission rp WHERE rp.tenant_id=r.tenant_id AND rp.role_id=r.role_id AND rp.permission_key NOT IN('sis.office.register','attendance.take','attendance.daily.approve','academics.exam.manage','academics.exam.approve','academics.exam.question.write','academics.marks.write','academics.marks.approve','billing.fee.write','billing.invoice.write','billing.invoice.post','billing.account.write','billing.opening-balance.write','billing.payment.verify','billing.allocation.write','cashier.session.open','cashier.session.close','billing.refund.request','billing.refund.approve','billing.refund.settle','billing.expense.write','billing.expense.approve','hr.attendance.manage','hr.attendance.correct','hr.salary.write','hr.salary.approve'))) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 ELSE
  IF EXISTS(SELECT 1 FROM iam.role_permission rp WHERE rp.tenant_id=ctx.tenant_id AND rp.role_id=role_value AND rp.permission_key NOT IN('sis.office.register','attendance.take','attendance.daily.approve','academics.exam.manage','academics.exam.approve','academics.exam.question.write','academics.marks.write','academics.marks.approve','billing.fee.write','billing.invoice.write','billing.invoice.post','billing.account.write','billing.opening-balance.write','billing.payment.verify','billing.allocation.write','cashier.session.open','cashier.session.close','billing.refund.request','billing.refund.approve','billing.refund.settle','billing.expense.write','billing.expense.approve','hr.attendance.manage','hr.attendance.correct','hr.salary.write','hr.salary.approve')) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
  IF EXISTS(SELECT 1 FROM iam.role_permission rp WHERE rp.tenant_id=ctx.tenant_id AND rp.role_id=role_value AND rp.permission_key=permission_value) IS DISTINCT FROM before_value OR enabled_value=before_value THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
  -- Individual permissions use a private canonical role snapshot, not a second authorization evaluator.
  IF current_key=personal_key THEN next_role:=role_value;
  ELSE
   INSERT INTO iam.role(tenant_id,role_key,display_name,system_role) VALUES(ctx.tenant_id,personal_key,'Personal access: '||staff.staff_number,false)
   ON CONFLICT(tenant_id,role_key) DO NOTHING RETURNING role_id INTO next_role;
   IF next_role IS NULL THEN
    SELECT r.role_id INTO next_role FROM iam.role r WHERE r.tenant_id=ctx.tenant_id AND r.role_key=personal_key AND NOT r.system_role;
    IF next_role IS NULL OR EXISTS(SELECT 1 FROM iam.membership_role mr WHERE mr.tenant_id=ctx.tenant_id AND mr.role_id=next_role) OR EXISTS(SELECT 1 FROM iam.oidc_membership_role_binding rb WHERE rb.tenant_id=ctx.tenant_id AND rb.role_id=next_role) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
    DELETE FROM iam.role_permission WHERE tenant_id=ctx.tenant_id AND role_id=next_role;
   END IF;
   INSERT INTO iam.role_permission(tenant_id,role_id,permission_key) SELECT ctx.tenant_id,next_role,rp.permission_key FROM iam.role_permission rp WHERE rp.tenant_id=ctx.tenant_id AND rp.role_id=role_value;
  END IF;
  IF enabled_value THEN INSERT INTO iam.role_permission(tenant_id,role_id,permission_key) VALUES(ctx.tenant_id,next_role,permission_value);
  ELSE DELETE FROM iam.role_permission WHERE tenant_id=ctx.tenant_id AND role_id=next_role AND permission_key=permission_value; END IF;
 END IF;
 UPDATE iam.browser_session_registry SET revoked_at=clock_timestamp(),revoke_reason='school-staff-role-change' WHERE tenant_id=ctx.tenant_id AND account_id=aid AND campus_id=ctx.campus_id AND revoked_at IS NULL;
 DELETE FROM iam.membership_role WHERE tenant_id=ctx.tenant_id AND membership_id=membership_value;
 INSERT INTO iam.membership_role(tenant_id,membership_id,role_id) VALUES(ctx.tenant_id,membership_value,next_role);
 DELETE FROM iam.oidc_membership_role_binding WHERE tenant_id=ctx.tenant_id AND binding_id=binding_value;
 INSERT INTO iam.oidc_membership_role_binding(tenant_id,binding_id,role_id) VALUES(ctx.tenant_id,binding_value,next_role);
 UPDATE hr.staff_profile SET version=version+1,updated_at=clock_timestamp() WHERE tenant_id=ctx.tenant_id AND staff_id=sid;
 ELSIF p_action='reactivate-login' THEN
 IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>3 OR NOT(p_payload ?& ARRAY['staffId','version','reason']) THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 sid:=(p_payload->>'staffId')::uuid; reason_value:=btrim(p_payload->>'reason');
 IF COALESCE(length(reason_value),0) NOT BETWEEN 3 AND 500 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 SELECT * INTO staff FROM hr.staff_profile h WHERE h.tenant_id=ctx.tenant_id AND h.campus_id=ctx.campus_id AND h.staff_id=sid FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 IF (p_payload->>'version')::bigint IS DISTINCT FROM staff.version OR staff.employment_status<>'active' THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 person_value:=staff.person_ref::uuid;
 SELECT count(*),min(l.account_id::text)::uuid INTO linked_count,aid FROM iam.person_link l WHERE l.tenant_id=ctx.tenant_id AND l.person_id=person_value;
 IF linked_count<>1 OR aid=ctx.account_id THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 PERFORM 1 FROM iam.account a WHERE a.account_id=aid AND a.disabled_at IS NULL AND lower(a.email::text)=lower(staff.work_email::text) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 -- Restore only an unambiguous previously suspended ordinary membership, never revoked or globally disabled accounts.
 IF (SELECT count(*) FROM iam.membership m WHERE m.tenant_id=ctx.tenant_id AND m.account_id=aid)<>1 THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 SELECT m.membership_id INTO membership_value FROM iam.membership m WHERE m.tenant_id=ctx.tenant_id AND m.account_id=aid AND m.campus_id=ctx.campus_id AND m.status='suspended' FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 IF (SELECT count(*) FROM iam.oidc_membership_binding b WHERE b.tenant_id=ctx.tenant_id AND b.account_id=aid)<>1 THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 SELECT b.binding_id INTO binding_value FROM iam.oidc_membership_binding b WHERE b.tenant_id=ctx.tenant_id AND b.account_id=aid AND b.campus_id=ctx.campus_id AND b.membership_id=membership_value AND b.status='suspended' FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 IF (SELECT count(*) FROM iam.membership_role mr WHERE mr.tenant_id=ctx.tenant_id AND mr.membership_id=membership_value)<>1 OR (SELECT count(*) FROM iam.oidc_membership_role_binding rb WHERE rb.tenant_id=ctx.tenant_id AND rb.binding_id=binding_value)<>1 THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 SELECT r.role_id INTO role_value FROM iam.membership_role mr JOIN iam.role r USING(tenant_id,role_id) JOIN iam.oidc_membership_role_binding rb ON rb.tenant_id=r.tenant_id AND rb.role_id=r.role_id AND rb.binding_id=binding_value WHERE mr.tenant_id=ctx.tenant_id AND mr.membership_id=membership_value AND (r.role_key IN('teacher','admissions','finance','cashier') OR iam.is_school_custom_staff_role(r.tenant_id,r.role_id)) AND NOT EXISTS(SELECT 1 FROM iam.role_permission rp WHERE rp.tenant_id=r.tenant_id AND rp.role_id=r.role_id AND (rp.permission_key LIKE 'school.basic.%' OR rp.permission_key LIKE 'support.%'));
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 UPDATE iam.membership SET status='active' WHERE tenant_id=ctx.tenant_id AND membership_id=membership_value;
 UPDATE iam.oidc_membership_binding SET status='active',updated_at=clock_timestamp() WHERE tenant_id=ctx.tenant_id AND binding_id=binding_value;
 UPDATE hr.staff_profile SET version=version+1,updated_at=clock_timestamp() WHERE tenant_id=ctx.tenant_id AND staff_id=sid;
 old_status:='login-suspended'; status_value:='login-active';
 ELSIF p_action='update' THEN
 IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>6 OR NOT(p_payload ?& ARRAY['staffId','version','name','email','status','reason']) THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 sid:=(p_payload->>'staffId')::uuid;name_value:=btrim(p_payload->>'name');email_value:=lower(btrim(p_payload->>'email'));status_value:=p_payload->>'status';reason_value:=btrim(p_payload->>'reason');
 IF COALESCE(length(name_value),0) NOT BETWEEN 1 AND 180 OR COALESCE(length(email_value),0) NOT BETWEEN 3 AND 254 OR email_value !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' OR COALESCE(status_value,'') NOT IN('active','on-leave','suspended','ended') OR COALESCE(length(reason_value),0) NOT BETWEEN 3 AND 500 THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 SELECT * INTO staff FROM hr.staff_profile h WHERE h.tenant_id=ctx.tenant_id AND h.campus_id=ctx.campus_id AND h.staff_id=sid FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 IF (p_payload->>'version')::bigint IS DISTINCT FROM staff.version OR staff.employment_status='ended' THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict');END IF;
 person_value:=staff.person_ref::uuid;old_status:=staff.employment_status;
 SELECT count(*),min(l.account_id::text)::uuid INTO linked_count,aid FROM iam.person_link l WHERE l.tenant_id=ctx.tenant_id AND l.person_id=person_value;
 IF linked_count>1 OR aid=ctx.account_id THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied');END IF;
 IF aid IS NOT NULL AND lower(staff.work_email::text)<>email_value THEN RETURN jsonb_build_object('ok',false,'reason','linked-email-review');END IF;
 IF EXISTS(SELECT 1 FROM hr.staff_profile h WHERE h.tenant_id=ctx.tenant_id AND h.staff_id<>sid AND h.work_email=email_value) THEN RETURN jsonb_build_object('ok',false,'reason','conflict');END IF;
 -- Ordinary staff access only. Never change a privileged or cross-scope identity.
 IF aid IS NOT NULL AND status_value IS DISTINCT FROM old_status THEN
 IF EXISTS(SELECT 1 FROM iam.membership m WHERE m.tenant_id=ctx.tenant_id AND m.account_id=aid AND m.status='active' AND m.campus_id IS DISTINCT FROM ctx.campus_id) OR EXISTS(SELECT 1 FROM iam.oidc_membership_binding b JOIN iam.oidc_membership_role_binding rb ON rb.tenant_id=b.tenant_id AND rb.binding_id=b.binding_id JOIN iam.role r ON r.tenant_id=rb.tenant_id AND r.role_id=rb.role_id WHERE b.tenant_id=ctx.tenant_id AND b.account_id=aid AND b.campus_id=ctx.campus_id AND (NOT (r.role_key IN('teacher','admissions','finance','cashier') OR iam.is_school_custom_staff_role(r.tenant_id,r.role_id)) OR EXISTS(SELECT 1 FROM iam.role_permission rp WHERE rp.tenant_id=r.tenant_id AND rp.role_id=r.role_id AND (rp.permission_key LIKE 'school.basic.%' OR rp.permission_key LIKE 'support.%')))) OR EXISTS(SELECT 1 FROM iam.membership m JOIN iam.membership_role mr USING(tenant_id,membership_id) JOIN iam.role r USING(tenant_id,role_id) WHERE m.tenant_id=ctx.tenant_id AND m.account_id=aid AND m.campus_id=ctx.campus_id AND (NOT (r.role_key IN('teacher','admissions','finance','cashier') OR iam.is_school_custom_staff_role(r.tenant_id,r.role_id)) OR EXISTS(SELECT 1 FROM iam.role_permission rp WHERE rp.tenant_id=r.tenant_id AND rp.role_id=r.role_id AND (rp.permission_key LIKE 'school.basic.%' OR rp.permission_key LIKE 'support.%')))) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied');END IF;
 IF status_value IN('suspended','ended') THEN
 IF EXISTS(SELECT 1 FROM billing.cashier_session c WHERE c.tenant_id=ctx.tenant_id AND c.legal_entity_id=entity AND c.cashier_id=aid::text AND c.status='open') THEN RETURN jsonb_build_object('ok',false,'reason','cashier-close-required');END IF;
 UPDATE iam.membership SET status=CASE WHEN status_value='ended' THEN 'revoked' ELSE 'suspended' END WHERE tenant_id=ctx.tenant_id AND account_id=aid AND campus_id=ctx.campus_id AND status IN('active','suspended');
 UPDATE iam.oidc_membership_binding SET status=CASE WHEN status_value='ended' THEN 'revoked' ELSE 'suspended' END,updated_at=clock_timestamp() WHERE tenant_id=ctx.tenant_id AND account_id=aid AND campus_id=ctx.campus_id AND status IN('active','suspended');
 UPDATE iam.browser_session_registry SET revoked_at=clock_timestamp(),revoke_reason='school-staff-'||status_value WHERE tenant_id=ctx.tenant_id AND account_id=aid AND campus_id=ctx.campus_id AND revoked_at IS NULL;
 END IF;
 -- Reactivation of a profile never restores a suspended/revoked identity grant.
 END IF;
 IF name_value IS DISTINCT FROM staff.display_name THEN
 SELECT * INTO name_row FROM people.person_name n WHERE n.tenant_id=ctx.tenant_id AND n.person_id=person_value AND n.usage='legal' AND n.effective_to IS NULL FOR UPDATE;
 IF FOUND AND name_row.effective_from>=today THEN
 UPDATE people.person_name SET given_name=name_value,middle_names='[]',family_name='' WHERE tenant_id=ctx.tenant_id AND person_name_id=name_row.person_name_id;
 ELSE
 IF FOUND THEN UPDATE people.person_name SET effective_to=today-1 WHERE tenant_id=ctx.tenant_id AND person_name_id=name_row.person_name_id;END IF;
 INSERT INTO people.person_name(tenant_id,person_id,usage,given_name,family_name,effective_from) VALUES(ctx.tenant_id,person_value,'legal',name_value,'',today);
 END IF;
 END IF;
 UPDATE hr.staff_profile SET display_name=name_value,work_email=email_value,employment_status=status_value,version=version+1,updated_at=clock_timestamp() WHERE tenant_id=ctx.tenant_id AND staff_id=sid;
 ELSE
 IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>2 OR NOT(p_payload ?& ARRAY['staffId','accountId']) THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 sid:=(p_payload->>'staffId')::uuid;aid:=(p_payload->>'accountId')::uuid;
 SELECT * INTO staff FROM hr.staff_profile h WHERE h.tenant_id=ctx.tenant_id AND h.campus_id=ctx.campus_id AND h.staff_id=sid AND h.employment_status='active' FOR UPDATE;
 IF NOT FOUND OR aid=ctx.account_id THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 person_value:=staff.person_ref::uuid;
 IF NOT EXISTS(SELECT 1 FROM people.person p WHERE p.tenant_id=ctx.tenant_id AND p.person_id=person_value AND p.status='active') OR EXISTS(SELECT 1 FROM iam.person_link l WHERE l.tenant_id=ctx.tenant_id AND (l.account_id=aid OR l.person_id=person_value)) THEN RETURN jsonb_build_object('ok',false,'reason','conflict');END IF;
 IF NOT EXISTS(SELECT 1 FROM iam.account a JOIN iam.membership m ON m.account_id=a.account_id JOIN iam.oidc_membership_binding b ON b.tenant_id=m.tenant_id AND b.membership_id=m.membership_id AND b.account_id=a.account_id AND b.campus_id=m.campus_id JOIN iam.oidc_membership_role_binding rb ON rb.tenant_id=b.tenant_id AND rb.binding_id=b.binding_id JOIN iam.role r ON r.tenant_id=rb.tenant_id AND r.role_id=rb.role_id WHERE a.account_id=aid AND lower(a.email::text)=lower(staff.work_email::text) AND a.disabled_at IS NULL AND m.tenant_id=ctx.tenant_id AND m.campus_id=ctx.campus_id AND m.status='active' AND b.status='active' AND (r.role_key IN('teacher','admissions','finance','cashier') OR iam.is_school_custom_staff_role(r.tenant_id,r.role_id)) AND (SELECT count(*) FROM iam.oidc_membership_role_binding x WHERE x.binding_id=b.binding_id)=1) THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 INSERT INTO iam.person_link(tenant_id,account_id,person_id) VALUES(ctx.tenant_id,aid,person_value);
 UPDATE hr.staff_profile SET version=version+1,updated_at=clock_timestamp() WHERE tenant_id=ctx.tenant_id AND staff_id=sid;
 END IF;
 result:=jsonb_build_object('ok',true,'id',sid,'replayed',false);
 INSERT INTO platform.operator_domain_command_receipt(tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id) VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,cmd,p_key,digest_value,sid,result,corr);
 INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata) VALUES(ctx.tenant_id,ctx.account_id,cmd,'staff',sid::text,corr::text,jsonb_build_object('campusId',ctx.campus_id,'accountId',aid,'previousStatus',old_status,'status',status_value,'reason',reason_value,'previousRoleId',CASE WHEN p_action IN('assign-role','personal-permission') THEN role_value END,'roleId',next_role,'permission',permission_value,'previousEnabled',before_value,'enabled',enabled_value));
 RETURN result;
 EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
 WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow THEN RETURN jsonb_build_object('ok',false,'reason','invalid');
END $fn$;
CREATE OR REPLACE FUNCTION platform.basic_school_setup(p_session uuid,p_action text,p_payload jsonb,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,platform,iam,tenancy,academics,student_lifecycle,attendance,hr,ledger,billing,audit,pg_temp AS $fn$
DECLARE ctx record; can_setup boolean; can_roles boolean; campus_count integer; zone text; entity uuid; today date; school_name text; campus_name text; current_config jsonb;
 allowed_permissions text[]:=ARRAY['sis.office.register','attendance.take','attendance.daily.approve','academics.exam.manage','academics.exam.approve','academics.exam.question.write','academics.marks.write','academics.marks.approve','hr.attendance.manage','hr.attendance.correct','hr.salary.write','hr.salary.approve','billing.expense.write','billing.expense.approve','billing.fee.write','billing.invoice.write','billing.invoice.post','billing.account.write','billing.opening-balance.write','billing.payment.verify','billing.allocation.write','cashier.session.open','cashier.session.close','billing.refund.request','billing.refund.approve','billing.refund.settle'];
 cmd text; previous platform.operator_domain_command_receipt%ROWTYPE; digest_value text; corr uuid:=gen_random_uuid(); evidence uuid; result jsonb;
 id_value uuid; parent_value uuid; other_value uuid; grade_value uuid; policy_value uuid; code_value text; name_value text; start_value date; end_value date; capacity_value integer; seq_value integer; grade_list jsonb; permission_value text; enabled_value boolean; before_value boolean; selected_role uuid; is_single boolean; preset_value text; preset_permissions text[];
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 IF ctx.assurance_level<>'aal2' AND NOT iam.is_native_school_owner_session(p_session) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 can_setup:=COALESCE((iam.evaluate_browser_permission(p_session,'school.basic.setup')->>'allowed')::boolean,false);
 can_roles:=ctx.assurance_level='aal2' AND COALESCE((iam.evaluate_browser_permission(p_session,'school.basic.roles.manage')->>'allowed')::boolean,false);
 IF NOT(can_setup OR can_roles) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 SELECT t.display_name,c.name,c.time_zone,c.legal_entity_id INTO school_name,campus_name,zone,entity FROM platform.tenant t JOIN tenancy.campus c USING(tenant_id) WHERE t.tenant_id=ctx.tenant_id AND c.campus_id=ctx.campus_id AND t.provisioning_status='active';
 IF zone IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 today:=(clock_timestamp() AT TIME ZONE zone)::date;
 SELECT count(*) INTO campus_count FROM tenancy.campus c WHERE c.tenant_id=ctx.tenant_id;
 is_single:=campus_count=1;
 -- Shared masters and role permissions are tenant-wide. For multi-campus schools,
 -- require separate governed tenant-wide administration, never a campus shortcut.
 SELECT cfg.configuration INTO current_config FROM tenancy.entitlement cfg WHERE cfg.tenant_id=ctx.tenant_id AND cfg.entitlement_key='basic-v1:'||ctx.campus_id::text AND cfg.enabled;
 IF p_action='list' THEN
  RETURN jsonb_build_object('ok',true,'school',school_name,'campus',campus_name,'date',today,'timezone',zone,'singleCampus',is_single,'canSetup',can_setup,'canRoles',can_roles AND is_single,
  'years',CASE WHEN can_setup THEN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',y.academic_year_id,'name',y.year_name,'code',y.year_code,'startsOn',y.starts_on,'endsOn',y.ends_on) ORDER BY y.starts_on DESC) FROM academics.academic_year y WHERE y.tenant_id=ctx.tenant_id AND y.publication_state='published'),'[]') ELSE '[]' END,
  'terms',CASE WHEN can_setup THEN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',t.term_id,'yearId',t.academic_year_id,'name',t.term_name,'startsOn',t.starts_on,'endsOn',t.ends_on,'sequence',t.sequence_no) ORDER BY t.starts_on DESC) FROM academics.academic_term t WHERE t.tenant_id=ctx.tenant_id),'[]') ELSE '[]' END,
  'curricula',CASE WHEN can_setup THEN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',c.curriculum_version_id,'name',c.curriculum_name) ORDER BY c.curriculum_name) FROM academics.curriculum_version c WHERE c.tenant_id=ctx.tenant_id AND c.publication_state='published'),'[]') ELSE '[]' END,
  'programs',CASE WHEN can_setup THEN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',p.program_version_id,'name',p.program_name,'curriculumId',p.curriculum_version_id,'grades',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',g.grade_level_id,'name',g.grade_level) ORDER BY g.grade_level) FROM academics.program_grade_level_identity g WHERE g.tenant_id=p.tenant_id AND g.program_version_id=p.program_version_id),'[]')) ORDER BY p.program_name) FROM academics.program_version p WHERE p.tenant_id=ctx.tenant_id AND p.publication_state='published'),'[]') ELSE '[]' END,
  'courses',CASE WHEN can_setup THEN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',c.course_version_id,'name',c.course_title,'curriculumId',c.curriculum_version_id) ORDER BY c.course_title) FROM academics.course_version c WHERE c.tenant_id=ctx.tenant_id AND c.publication_state='published'),'[]') ELSE '[]' END,
  'sections',CASE WHEN can_setup THEN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',s.section_id,'name',s.section_title,'yearId',s.academic_year_id,'termId',s.term_id,'courseId',s.course_version_id,'programId',m.program_version_id,'gradeId',m.grade_level_id,'capacity',s.capacity) ORDER BY s.section_title) FROM academics.class_section s LEFT JOIN student_lifecycle.basic_section_placement m USING(tenant_id,section_id) WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND s.publication_state='published'),'[]') ELSE '[]' END,
  'staff',CASE WHEN can_setup THEN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',h.staff_id,'name',h.display_name,'number',h.staff_number,'loginLinked',EXISTS(SELECT 1 FROM iam.person_link l JOIN iam.membership m ON m.tenant_id=l.tenant_id AND m.account_id=l.account_id JOIN iam.oidc_membership_binding b ON b.tenant_id=m.tenant_id AND b.membership_id=m.membership_id AND b.account_id=m.account_id AND b.campus_id=m.campus_id AND b.status='active' JOIN iam.account ac ON ac.account_id=b.account_id AND ac.disabled_at IS NULL WHERE l.tenant_id=h.tenant_id AND l.person_id::text=h.person_ref AND m.campus_id=ctx.campus_id AND m.status='active')) ORDER BY h.display_name) FROM hr.staff_profile h WHERE h.tenant_id=ctx.tenant_id AND h.campus_id=ctx.campus_id AND h.employment_status='active'),'[]') ELSE '[]' END,
  'assignments',CASE WHEN can_setup THEN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',a.assignment_id,'sectionId',a.section_id,'staffId',a.staff_profile_id,'role',a.assignment_role,'from',a.effective_from,'to',a.effective_to)) FROM academics.staff_assignment a JOIN academics.class_section s USING(tenant_id,section_id) WHERE a.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND (a.effective_to IS NULL OR a.effective_to>=today)),'[]') ELSE '[]' END,
  'policies',CASE WHEN can_setup THEN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',p.policy_version_id,'name',p.policy_key||' / '||p.version_label) ORDER BY p.created_at DESC) FROM attendance.attendance_policy_version p WHERE p.tenant_id=ctx.tenant_id AND p.publication_state='published' AND NOT EXISTS(SELECT 1 FROM unnest(ARRAY['present','absent','excused']) m(meaning) WHERE (SELECT count(*) FROM attendance.attendance_code c WHERE c.tenant_id=p.tenant_id AND c.policy_version_id=p.policy_version_id AND c.meaning=m.meaning AND NOT c.requires_reason)<>1)),'[]') ELSE '[]' END,
  'dailyPolicyId',current_config->>'dailyPolicyId',
  'permissions',CASE WHEN can_roles AND is_single THEN COALESCE((SELECT jsonb_agg(jsonb_build_object('key',p.permission_key,'description',p.description,'assurance',p.required_assurance) ORDER BY p.permission_key) FROM iam.permission p WHERE p.permission_key=ANY(allowed_permissions)),'[]') ELSE '[]' END,
  'roles',CASE WHEN can_roles AND is_single THEN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',r.role_id,'name',r.display_name,'key',r.role_key,'personal',r.role_key LIKE 'personal-%','editable',r.role_key NOT LIKE 'personal-%' AND NOT EXISTS(SELECT 1 FROM iam.oidc_membership_role_binding rb JOIN iam.oidc_membership_binding b USING(tenant_id,binding_id) WHERE rb.tenant_id=r.tenant_id AND rb.role_id=r.role_id AND (b.account_id=ctx.account_id OR b.campus_id IS DISTINCT FROM ctx.campus_id)) AND NOT EXISTS(SELECT 1 FROM iam.membership_role mr JOIN iam.membership m USING(tenant_id,membership_id) WHERE mr.tenant_id=r.tenant_id AND mr.role_id=r.role_id AND (m.account_id=ctx.account_id OR m.campus_id IS DISTINCT FROM ctx.campus_id)) AND NOT EXISTS(SELECT 1 FROM iam.role_permission rp WHERE rp.tenant_id=r.tenant_id AND rp.role_id=r.role_id AND rp.permission_key IN('school.basic.setup','school.basic.roles.manage')),'permissions',COALESCE((SELECT jsonb_agg(rp.permission_key ORDER BY rp.permission_key) FROM iam.role_permission rp WHERE rp.tenant_id=r.tenant_id AND rp.role_id=r.role_id AND rp.permission_key=ANY(allowed_permissions)),'[]')) ORDER BY r.display_name) FROM iam.role r WHERE r.tenant_id=ctx.tenant_id),'[]') ELSE '[]' END,
  'financeReady',CASE WHEN can_setup THEN ((SELECT count(*) FROM ledger.posting_rule_version r WHERE r.tenant_id=ctx.tenant_id AND r.legal_entity_id=entity AND r.trigger_name='basic.cash-counter' AND r.active AND r.effective_from<=clock_timestamp() AND (r.effective_to IS NULL OR r.effective_to>clock_timestamp()))=1 AND (SELECT count(*) FROM billing.document_sequence d WHERE d.tenant_id=ctx.tenant_id AND d.legal_entity_id=entity AND d.document_type IN('invoice','receipt','refund'))=3) ELSE false END);
 END IF;
 cmd:=CASE p_action WHEN 'profile' THEN 'school.basic.profile' WHEN 'year' THEN 'school.basic.year' WHEN 'term' THEN 'school.basic.term' WHEN 'curriculum' THEN 'school.basic.curriculum' WHEN 'program' THEN 'school.basic.program' WHEN 'course' THEN 'school.basic.course' WHEN 'section' THEN 'school.basic.section' WHEN 'placement' THEN 'school.basic.placement' WHEN 'teacher' THEN 'school.basic.teacher' WHEN 'policy' THEN 'school.basic.policy' WHEN 'policy-select' THEN 'school.basic.policy.select' WHEN 'permission' THEN 'school.basic.permission' WHEN 'role-create' THEN 'school.basic.role.create' END;
 IF cmd IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 IF (p_action IN('permission','role-create') AND NOT can_roles) OR (p_action NOT IN('permission','role-create') AND NOT can_setup) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 IF p_action IN('profile','year','term','curriculum','program','course','policy','permission','role-create') AND NOT is_single THEN RETURN jsonb_build_object('ok',false,'reason','tenant-admin-required'); END IF;
 digest_value:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|school-basic-setup',0));
 SELECT * INTO previous FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=ctx.tenant_id AND r.membership_id=ctx.membership_id AND r.campus_id=ctx.campus_id AND r.command_type=cmd AND r.idempotency_key=p_key;
 IF FOUND THEN IF previous.request_hash<>digest_value THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;RETURN previous.response_body||jsonb_build_object('replayed',true); END IF;
 code_value:=btrim(p_payload->>'code');name_value:=btrim(p_payload->>'name');
 IF p_action IN('year','term','curriculum','program','course','section','policy') AND (code_value IS NULL OR code_value !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$' OR name_value IS NULL OR length(name_value) NOT BETWEEN 1 AND 160) THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 IF p_action='profile' THEN
   IF name_value IS NULL OR length(name_value) NOT BETWEEN 1 AND 160 OR length(btrim(COALESCE(p_payload->>'campusName',''))) NOT BETWEEN 1 AND 160 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   IF NOT EXISTS(SELECT 1 FROM platform.tenant t JOIN tenancy.campus c USING(tenant_id) WHERE t.tenant_id=ctx.tenant_id AND c.campus_id=ctx.campus_id AND t.display_name=p_payload->>'expectedSchool' AND c.name=p_payload->>'expectedCampus') THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
   UPDATE platform.tenant SET display_name=name_value,updated_at=clock_timestamp() WHERE tenant_id=ctx.tenant_id;
   UPDATE tenancy.campus SET name=btrim(p_payload->>'campusName'),updated_at=clock_timestamp() WHERE tenant_id=ctx.tenant_id AND campus_id=ctx.campus_id;
   evidence:=ctx.campus_id;
 ELSIF p_action='year' THEN
   start_value:=(p_payload->>'startsOn')::date;end_value:=(p_payload->>'endsOn')::date;
   IF start_value IS NULL OR end_value IS NULL OR end_value<start_value OR end_value-start_value>730 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   IF EXISTS(SELECT 1 FROM academics.academic_year y WHERE y.tenant_id=ctx.tenant_id AND y.publication_state='published' AND y.starts_on<=end_value AND y.ends_on>=start_value) THEN RETURN jsonb_build_object('ok',false,'reason','schedule-conflict'); END IF;
   INSERT INTO academics.academic_year(tenant_id,year_code,year_name,starts_on,ends_on,publication_state) VALUES(ctx.tenant_id,code_value,name_value,start_value,end_value,'published') RETURNING academic_year_id INTO evidence;
 ELSIF p_action='term' THEN
   parent_value:=(p_payload->>'yearId')::uuid;start_value:=(p_payload->>'startsOn')::date;end_value:=(p_payload->>'endsOn')::date;seq_value:=(p_payload->>'sequence')::integer;
   IF start_value IS NULL OR end_value IS NULL OR end_value<start_value OR seq_value IS NULL OR seq_value NOT BETWEEN 1 AND 12 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   IF NOT EXISTS(SELECT 1 FROM academics.academic_year y WHERE y.tenant_id=ctx.tenant_id AND y.academic_year_id=parent_value AND y.publication_state='published' AND start_value>=y.starts_on AND end_value<=y.ends_on) THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
   IF EXISTS(SELECT 1 FROM academics.academic_term t WHERE t.tenant_id=ctx.tenant_id AND t.academic_year_id=parent_value AND t.starts_on<=end_value AND t.ends_on>=start_value) THEN RETURN jsonb_build_object('ok',false,'reason','schedule-conflict'); END IF;
   INSERT INTO academics.academic_term(tenant_id,academic_year_id,term_code,term_name,starts_on,ends_on,sequence_no) VALUES(ctx.tenant_id,parent_value,code_value,name_value,start_value,end_value,seq_value) RETURNING term_id INTO evidence;
 ELSIF p_action='curriculum' THEN
   start_value:=(p_payload->>'startsOn')::date;IF start_value IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   INSERT INTO academics.curriculum_version(tenant_id,curriculum_key,version_label,curriculum_name,effective_from,publication_state) VALUES(ctx.tenant_id,code_value,'1',name_value,start_value,'published') RETURNING curriculum_version_id INTO evidence;
 ELSIF p_action IN('program','course') THEN
   parent_value:=(p_payload->>'curriculumId')::uuid;
   IF NOT EXISTS(SELECT 1 FROM academics.curriculum_version c WHERE c.tenant_id=ctx.tenant_id AND c.curriculum_version_id=parent_value AND c.publication_state='published') THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
   IF p_action='program' THEN
     grade_list:=p_payload->'grades';IF jsonb_typeof(grade_list) IS DISTINCT FROM 'array' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
     IF jsonb_array_length(grade_list) NOT BETWEEN 1 AND 20 OR EXISTS(SELECT 1 FROM jsonb_array_elements(grade_list) x WHERE jsonb_typeof(x)<>'string' OR length(btrim(x#>>'{}')) NOT BETWEEN 1 AND 40) OR (SELECT count(DISTINCT btrim(value)) FROM jsonb_array_elements_text(grade_list))<>jsonb_array_length(grade_list) THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
     INSERT INTO academics.program_version(tenant_id,program_key,version_label,curriculum_version_id,program_name,grade_levels,publication_state) VALUES(ctx.tenant_id,code_value,'1',parent_value,name_value,grade_list,'published') RETURNING program_version_id INTO evidence;
   ELSE
     INSERT INTO academics.course_version(tenant_id,course_key,version_label,curriculum_version_id,course_code,course_title,publication_state) VALUES(ctx.tenant_id,code_value,'1',parent_value,code_value,name_value,'published') RETURNING course_version_id INTO evidence;
   END IF;
 ELSIF p_action IN('section','placement') THEN
   parent_value:=(p_payload->>'programId')::uuid;grade_value:=(p_payload->>'gradeId')::uuid;
   IF p_action='section' THEN
     id_value:=(p_payload->>'courseId')::uuid;other_value:=(p_payload->>'termId')::uuid;capacity_value:=(p_payload->>'capacity')::integer;
     IF capacity_value IS NULL OR capacity_value NOT BETWEEN 1 AND 500 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
     IF NOT EXISTS(SELECT 1 FROM academics.academic_term t JOIN academics.academic_year y USING(tenant_id,academic_year_id) WHERE t.tenant_id=ctx.tenant_id AND t.term_id=other_value AND y.publication_state='published') THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
   ELSE
     evidence:=(p_payload->>'sectionId')::uuid;
     SELECT s.course_version_id INTO id_value FROM academics.class_section s WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND s.section_id=evidence AND s.publication_state='published';
     IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
     IF EXISTS(SELECT 1 FROM student_lifecycle.basic_section_placement m WHERE m.tenant_id=ctx.tenant_id AND m.section_id=evidence) THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
   END IF;
   IF NOT EXISTS(SELECT 1 FROM academics.program_version p JOIN academics.program_grade_level_identity g USING(tenant_id,program_version_id) JOIN academics.course_version c USING(tenant_id,curriculum_version_id) WHERE p.tenant_id=ctx.tenant_id AND p.program_version_id=parent_value AND g.grade_level_id=grade_value AND c.course_version_id=id_value AND p.publication_state='published' AND c.publication_state='published') THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
   IF p_action='section' THEN
     INSERT INTO academics.class_section(tenant_id,course_version_id,academic_year_id,term_id,campus_id,section_code,section_title,capacity,publication_state) SELECT ctx.tenant_id,id_value,t.academic_year_id,t.term_id,ctx.campus_id,code_value,name_value,capacity_value,'published' FROM academics.academic_term t WHERE t.tenant_id=ctx.tenant_id AND t.term_id=other_value RETURNING section_id INTO evidence;
   END IF;
   INSERT INTO student_lifecycle.basic_section_placement(tenant_id,section_id,program_version_id,grade_level_id) VALUES(ctx.tenant_id,evidence,parent_value,grade_value);
 ELSIF p_action='teacher' THEN
   id_value:=(p_payload->>'sectionId')::uuid;parent_value:=(p_payload->>'staffId')::uuid;start_value:=(p_payload->>'startsOn')::date;code_value:=p_payload->>'role';
   IF code_value IS NULL OR code_value NOT IN('teacher','co-teacher') OR start_value IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   IF NOT EXISTS(SELECT 1 FROM academics.class_section s JOIN academics.academic_term t USING(tenant_id,term_id) WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND s.section_id=id_value AND s.publication_state='published' AND start_value BETWEEN t.starts_on AND t.ends_on) OR NOT EXISTS(SELECT 1 FROM hr.staff_profile h WHERE h.tenant_id=ctx.tenant_id AND h.campus_id=ctx.campus_id AND h.staff_id=parent_value AND h.employment_status='active' AND start_value>=h.joined_on) THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
   INSERT INTO academics.staff_assignment(tenant_id,section_id,staff_profile_id,assignment_role,effective_from) VALUES(ctx.tenant_id,id_value,parent_value,code_value,start_value) RETURNING assignment_id INTO evidence;
 ELSIF p_action IN('policy','policy-select') THEN
   IF p_action='policy' THEN
     INSERT INTO attendance.attendance_policy_version(tenant_id,policy_key,version_label,late_after_minutes,chronic_absence_threshold_percent,publication_state) VALUES(ctx.tenant_id,code_value,name_value,0,10,'published') RETURNING policy_version_id INTO policy_value;
     INSERT INTO attendance.attendance_code(tenant_id,policy_version_id,code,label,meaning,counts_as_present) VALUES(ctx.tenant_id,policy_value,'P','উপস্থিত','present',true),(ctx.tenant_id,policy_value,'A','অনুপস্থিত','absent',false),(ctx.tenant_id,policy_value,'E','ছুটি','excused',false);
   ELSE
     policy_value:=(p_payload->>'policyId')::uuid;
     IF NOT EXISTS(SELECT 1 FROM attendance.attendance_policy_version p WHERE p.tenant_id=ctx.tenant_id AND p.policy_version_id=policy_value AND p.publication_state='published' AND NOT EXISTS(SELECT 1 FROM unnest(ARRAY['present','absent','excused']) m(meaning) WHERE (SELECT count(*) FROM attendance.attendance_code c WHERE c.tenant_id=p.tenant_id AND c.policy_version_id=p.policy_version_id AND c.meaning=m.meaning AND NOT c.requires_reason)<>1)) THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
   END IF;
   INSERT INTO tenancy.entitlement(tenant_id,entitlement_key,enabled,configuration) VALUES(ctx.tenant_id,'basic-v1:'||ctx.campus_id::text,true,jsonb_build_object('dailyPolicyId',policy_value))
   ON CONFLICT(tenant_id,entitlement_key) DO UPDATE SET enabled=true,configuration=tenancy.entitlement.configuration||EXCLUDED.configuration,updated_at=clock_timestamp();
   evidence:=policy_value;
 ELSIF p_action='role-create' THEN
   IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>3 OR NOT(p_payload ?& ARRAY['code','name','preset']) OR jsonb_typeof(p_payload->'code') IS DISTINCT FROM 'string' OR jsonb_typeof(p_payload->'name') IS DISTINCT FROM 'string' OR jsonb_typeof(p_payload->'preset') IS DISTINCT FROM 'string' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   preset_value:=p_payload->>'preset';
   IF COALESCE(code_value,'') !~ '^custom-[a-z0-9][a-z0-9-]{0,31}$' OR COALESCE(length(name_value),0) NOT BETWEEN 1 AND 160 OR preset_value NOT IN('blank','principal','manager','hr') THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   preset_permissions:=CASE preset_value
     WHEN 'principal' THEN ARRAY['attendance.daily.approve','academics.exam.manage','academics.exam.approve','academics.marks.approve']
     WHEN 'manager' THEN ARRAY['sis.office.register','hr.attendance.manage']
     WHEN 'hr' THEN ARRAY['hr.attendance.manage','hr.salary.write']
     ELSE ARRAY[]::text[] END;
   IF EXISTS(SELECT 1 FROM unnest(preset_permissions) x(permission_key) WHERE NOT(x.permission_key=ANY(allowed_permissions)) OR NOT EXISTS(SELECT 1 FROM iam.permission p WHERE p.permission_key=x.permission_key)) THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   INSERT INTO iam.role(tenant_id,role_key,display_name,system_role) VALUES(ctx.tenant_id,code_value,name_value,false) RETURNING role_id INTO evidence;
   INSERT INTO iam.role_permission(tenant_id,role_id,permission_key) SELECT ctx.tenant_id,evidence,x FROM unnest(preset_permissions) x;
 ELSE
   selected_role:=(p_payload->>'roleId')::uuid;permission_value:=p_payload->>'permission';
   IF permission_value IS NULL OR NOT(permission_value=ANY(allowed_permissions)) OR jsonb_typeof(p_payload->'enabled') IS DISTINCT FROM 'boolean' OR jsonb_typeof(p_payload->'expectedEnabled') IS DISTINCT FROM 'boolean' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   enabled_value:=(p_payload->>'enabled')::boolean;before_value:=(p_payload->>'expectedEnabled')::boolean;
   IF NOT EXISTS(SELECT 1 FROM iam.role r WHERE r.tenant_id=ctx.tenant_id AND r.role_id=selected_role) THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
   IF EXISTS(SELECT 1 FROM iam.role r WHERE r.tenant_id=ctx.tenant_id AND r.role_id=selected_role AND r.role_key LIKE 'personal-%') THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
   IF EXISTS(SELECT 1 FROM iam.oidc_membership_role_binding rb JOIN iam.oidc_membership_binding b USING(tenant_id,binding_id) WHERE rb.tenant_id=ctx.tenant_id AND rb.role_id=selected_role AND (b.account_id=ctx.account_id OR b.campus_id IS DISTINCT FROM ctx.campus_id)) OR EXISTS(SELECT 1 FROM iam.membership_role mr JOIN iam.membership m USING(tenant_id,membership_id) WHERE mr.tenant_id=ctx.tenant_id AND mr.role_id=selected_role AND (m.account_id=ctx.account_id OR m.campus_id IS DISTINCT FROM ctx.campus_id)) OR EXISTS(SELECT 1 FROM iam.role_permission rp WHERE rp.tenant_id=ctx.tenant_id AND rp.role_id=selected_role AND rp.permission_key IN('school.basic.setup','school.basic.roles.manage')) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
   IF EXISTS(SELECT 1 FROM iam.role_permission rp WHERE rp.tenant_id=ctx.tenant_id AND rp.role_id=selected_role AND rp.permission_key=permission_value) IS DISTINCT FROM before_value THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
   IF enabled_value THEN INSERT INTO iam.role_permission(tenant_id,role_id,permission_key) VALUES(ctx.tenant_id,selected_role,permission_value) ON CONFLICT DO NOTHING;
   ELSE DELETE FROM iam.role_permission rp WHERE rp.tenant_id=ctx.tenant_id AND rp.role_id=selected_role AND rp.permission_key=permission_value; END IF;
   evidence:=selected_role;
 END IF;
 result:=jsonb_build_object('ok',true,'id',evidence,'replayed',false);
 INSERT INTO platform.operator_domain_command_receipt(tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id)
 VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,cmd,p_key,digest_value,evidence,result,corr);
 INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata)
 VALUES(ctx.tenant_id,ctx.account_id,cmd,'school_setup',evidence::text,corr::text,jsonb_build_object('campusId',ctx.campus_id,'change',CASE WHEN p_action='permission' THEN jsonb_build_object('permission',permission_value,'previous',before_value,'enabled',enabled_value) WHEN p_action='role-create' THEN jsonb_build_object('action',p_action,'roleKey',code_value,'name',name_value,'preset',preset_value,'permissions',preset_permissions) ELSE jsonb_build_object('action',p_action) END));
 RETURN result;
 EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range THEN RETURN jsonb_build_object('ok',false,'reason','invalid');
 WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
END $fn$;
INSERT INTO platform.schema_migration(migration_id,stream_id,description) VALUES('202612030010_AUTH-18_personal_staff_permissions','AUTH-18','Governed individual staff permission snapshots') ON CONFLICT(migration_id) DO NOTHING;
