-- AUTH-16: scoped ordinary native staff role reassignment; custom roles require workspace admission separately.
ALTER TABLE platform.operator_domain_command_receipt DROP CONSTRAINT operator_domain_command_receipt_command_type_check;
ALTER TABLE platform.operator_domain_command_receipt ADD CONSTRAINT operator_domain_command_receipt_command_type_check CHECK(command_type IN (
 'admissions.application.review.record','admissions.application.offer.issue','admissions.application.offer.accept','admissions.application.applicant.convert',
 'finance.bank-line.reconcile','support.break-glass.request','sis.office.student.register','sis.office.student.correct',
 'finance.cash.collect','finance.cash.open','finance.cash.close','finance.cash.reverse.request','finance.cash.reverse.approve','finance.cash.reverse.settle',
 'finance.fee.item','finance.fee.schedule','finance.fee.generate','finance.fee.post','finance.fee.opening',
 'attendance.daily.save','attendance.daily.submit','attendance.daily.correct.request','attendance.daily.correct.approve','sis.office.student.photo',
 'academics.exam.create','academics.exam.subject','academics.exam.publish','academics.exam.question.save','academics.exam.question.finalize',
 'school.basic.profile','school.basic.year','school.basic.term','school.basic.curriculum','school.basic.program','school.basic.course','school.basic.section','school.basic.placement','school.basic.teacher','school.basic.policy','school.basic.policy.select','school.basic.permission','school.basic.branding','school.basic.finance.bootstrap','school.basic.staff.create','school.basic.staff.link','academics.marks.prepare','academics.marks.save','academics.marks.finalize','academics.timetable.publish','school.basic.staff.update','sis.office.lifecycle.move','sis.office.lifecycle.promote','sis.office.lifecycle.withdraw','finance.expense.account','finance.expense.request','finance.expense.review','finance.expense.pay','hr.basic.attendance.save','hr.basic.attendance.correct','finance.expense.cancel','finance.expense.reverse.request','finance.expense.reverse.approve','finance.expense.reverse.settle','academics.marks.correct.request','academics.marks.correct.decide','academics.timetable.replace','school.basic.finance.period','school.basic.staff.reactivate-login','school.basic.role.create','school.basic.staff.assign-role'
));
CREATE OR REPLACE FUNCTION platform.basic_staff(p_session uuid,p_action text,p_payload jsonb,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,platform,iam,tenancy,people,hr,billing,audit,pg_temp AS $fn$
DECLARE ctx record; entity uuid; today date; staff hr.staff_profile%ROWTYPE; sid uuid; aid uuid; person_value uuid; name_value text; number_value text; email_value text; join_day date; cmd text; digest_value text; prior platform.operator_domain_command_receipt%ROWTYPE; result jsonb; status_value text; old_status text; reason_value text; linked_count integer; membership_value uuid; binding_value uuid; role_value uuid; next_role uuid; name_row people.person_name%ROWTYPE; corr uuid:=gen_random_uuid();
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 IF (ctx.assurance_level<>'aal2' AND NOT (p_action IN('list','create') AND iam.is_native_school_owner_session(p_session))) OR NOT COALESCE((iam.evaluate_browser_permission(p_session,'school.basic.setup')->>'allowed')::boolean,false) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 SELECT c.legal_entity_id,(clock_timestamp() AT TIME ZONE c.time_zone)::date INTO entity,today FROM tenancy.campus c WHERE c.tenant_id=ctx.tenant_id AND c.campus_id=ctx.campus_id;
 IF entity IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 IF p_action='list' THEN
 RETURN jsonb_build_object('ok',true,'date',today,'staff',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',h.staff_id,'name',h.display_name,'number',h.staff_number,'email',h.work_email,'status',h.employment_status,'joinedOn',h.joined_on,'version',h.version,'linked',EXISTS(SELECT 1 FROM iam.person_link l WHERE l.tenant_id=h.tenant_id AND l.person_id::text=h.person_ref), 'roleId',(SELECT CASE WHEN count(*)=1 THEN min(r.role_id::text) END FROM iam.person_link l JOIN iam.membership m ON m.tenant_id=l.tenant_id AND m.account_id=l.account_id JOIN iam.membership_role mr ON mr.tenant_id=m.tenant_id AND mr.membership_id=m.membership_id JOIN iam.oidc_membership_binding b ON b.tenant_id=m.tenant_id AND b.membership_id=m.membership_id AND b.account_id=m.account_id AND b.campus_id=m.campus_id JOIN iam.oidc_membership_role_binding rb ON rb.tenant_id=b.tenant_id AND rb.binding_id=b.binding_id AND rb.role_id=mr.role_id JOIN iam.role r ON r.tenant_id=mr.tenant_id AND r.role_id=mr.role_id WHERE l.tenant_id=h.tenant_id AND l.person_id::text=h.person_ref AND m.campus_id=h.campus_id AND m.status='active' AND b.status='active'), 'loginStatus',CASE WHEN NOT EXISTS(SELECT 1 FROM iam.person_link l WHERE l.tenant_id=h.tenant_id AND l.person_id::text=h.person_ref) THEN 'unlinked' WHEN EXISTS(SELECT 1 FROM iam.person_link l JOIN iam.account a ON a.account_id=l.account_id JOIN iam.membership m ON m.account_id=a.account_id AND m.tenant_id=l.tenant_id JOIN iam.oidc_membership_binding b ON b.tenant_id=m.tenant_id AND b.membership_id=m.membership_id AND b.account_id=a.account_id AND b.campus_id=m.campus_id WHERE l.tenant_id=h.tenant_id AND l.person_id::text=h.person_ref AND m.campus_id=h.campus_id AND m.status='active' AND b.status='active' AND a.disabled_at IS NULL) THEN 'active' WHEN EXISTS(SELECT 1 FROM iam.person_link l JOIN iam.account a ON a.account_id=l.account_id JOIN iam.membership m ON m.account_id=a.account_id AND m.tenant_id=l.tenant_id JOIN iam.oidc_membership_binding b ON b.tenant_id=m.tenant_id AND b.membership_id=m.membership_id AND b.account_id=a.account_id AND b.campus_id=m.campus_id WHERE l.tenant_id=h.tenant_id AND l.person_id::text=h.person_ref AND m.campus_id=h.campus_id AND m.status='suspended' AND b.status='suspended' AND a.disabled_at IS NULL) THEN 'suspended' ELSE 'review-required' END) ORDER BY h.display_name) FROM hr.staff_profile h WHERE h.tenant_id=ctx.tenant_id AND h.campus_id=ctx.campus_id),'[]'),'identities',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',a.account_id,'email',a.email,'role',r.role_key) ORDER BY a.email) FROM iam.account a JOIN iam.membership m ON m.account_id=a.account_id JOIN iam.oidc_membership_binding b ON b.tenant_id=m.tenant_id AND b.membership_id=m.membership_id AND b.account_id=a.account_id AND b.campus_id=m.campus_id JOIN iam.oidc_membership_role_binding rb ON rb.tenant_id=b.tenant_id AND rb.binding_id=b.binding_id JOIN iam.role r ON r.tenant_id=rb.tenant_id AND r.role_id=rb.role_id WHERE m.tenant_id=ctx.tenant_id AND m.campus_id=ctx.campus_id AND m.status='active' AND b.status='active' AND a.disabled_at IS NULL AND a.email IS NOT NULL AND r.role_key IN('teacher','admissions','finance','cashier') AND (SELECT count(*) FROM iam.oidc_membership_role_binding x WHERE x.binding_id=b.binding_id)=1 AND NOT EXISTS(SELECT 1 FROM iam.person_link l WHERE l.tenant_id=ctx.tenant_id AND l.account_id=a.account_id)),'[]'));
 END IF;
 cmd:=CASE p_action WHEN 'create' THEN 'school.basic.staff.create' WHEN 'link' THEN 'school.basic.staff.link' WHEN 'update' THEN 'school.basic.staff.update' WHEN 'reactivate-login' THEN 'school.basic.staff.reactivate-login' WHEN 'assign-role' THEN 'school.basic.staff.assign-role' END;
 IF cmd IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 -- Recheck dedicated role-management authority before returning any command receipt.
 IF p_action IN('reactivate-login','assign-role') AND NOT COALESCE((iam.evaluate_browser_permission(p_session,'school.basic.roles.manage')->>'allowed')::boolean,false) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 IF p_action='assign-role' THEN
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
 ELSIF p_action='assign-role' THEN
 IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>5 OR NOT(p_payload ?& ARRAY['staffId','version','expectedRoleId','roleId','reason']) THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 sid:=(p_payload->>'staffId')::uuid; next_role:=(p_payload->>'roleId')::uuid; reason_value:=btrim(p_payload->>'reason');
 IF next_role IS NULL OR COALESCE(length(reason_value),0) NOT BETWEEN 3 AND 500 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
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
 SELECT r.role_id INTO role_value FROM iam.membership_role mr JOIN iam.role r USING(tenant_id,role_id) JOIN iam.oidc_membership_role_binding rb ON rb.tenant_id=r.tenant_id AND rb.role_id=r.role_id AND rb.binding_id=binding_value WHERE mr.tenant_id=ctx.tenant_id AND mr.membership_id=membership_value AND r.role_key IN('teacher','admissions','finance','cashier') AND NOT EXISTS(SELECT 1 FROM iam.role_permission rp WHERE rp.tenant_id=r.tenant_id AND rp.role_id=r.role_id AND (rp.permission_key LIKE 'school.basic.%' OR rp.permission_key LIKE 'support.%'));
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 IF (p_payload->>'expectedRoleId')::uuid IS DISTINCT FROM role_value OR next_role=role_value THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 IF NOT EXISTS(SELECT 1 FROM iam.role r WHERE r.tenant_id=ctx.tenant_id AND r.role_id=next_role AND r.role_key IN('teacher','admissions','finance','cashier') AND NOT EXISTS(SELECT 1 FROM iam.role_permission rp WHERE rp.tenant_id=r.tenant_id AND rp.role_id=r.role_id AND rp.permission_key NOT IN('sis.office.register','attendance.take','attendance.daily.approve','academics.exam.manage','academics.exam.approve','academics.exam.question.write','academics.marks.write','academics.marks.approve','billing.fee.write','billing.invoice.write','billing.invoice.post','billing.account.write','billing.opening-balance.write','billing.payment.verify','billing.allocation.write','cashier.session.open','cashier.session.close','billing.refund.request','billing.refund.approve','billing.refund.settle','billing.expense.write','billing.expense.approve','hr.attendance.manage','hr.attendance.correct','hr.salary.write','hr.salary.approve'))) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 IF EXISTS(SELECT 1 FROM billing.cashier_session c WHERE c.tenant_id=ctx.tenant_id AND c.legal_entity_id=entity AND c.cashier_id=aid::text AND c.status='open') THEN RETURN jsonb_build_object('ok',false,'reason','cashier-close-required'); END IF;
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
 SELECT r.role_id INTO role_value FROM iam.membership_role mr JOIN iam.role r USING(tenant_id,role_id) JOIN iam.oidc_membership_role_binding rb ON rb.tenant_id=r.tenant_id AND rb.role_id=r.role_id AND rb.binding_id=binding_value WHERE mr.tenant_id=ctx.tenant_id AND mr.membership_id=membership_value AND r.role_key IN('teacher','admissions','finance','cashier') AND NOT EXISTS(SELECT 1 FROM iam.role_permission rp WHERE rp.tenant_id=r.tenant_id AND rp.role_id=r.role_id AND (rp.permission_key LIKE 'school.basic.%' OR rp.permission_key LIKE 'support.%'));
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
 IF EXISTS(SELECT 1 FROM iam.membership m WHERE m.tenant_id=ctx.tenant_id AND m.account_id=aid AND m.status='active' AND m.campus_id IS DISTINCT FROM ctx.campus_id) OR EXISTS(SELECT 1 FROM iam.oidc_membership_binding b JOIN iam.oidc_membership_role_binding rb ON rb.tenant_id=b.tenant_id AND rb.binding_id=b.binding_id JOIN iam.role r ON r.tenant_id=rb.tenant_id AND r.role_id=rb.role_id WHERE b.tenant_id=ctx.tenant_id AND b.account_id=aid AND b.campus_id=ctx.campus_id AND (r.role_key NOT IN('teacher','admissions','finance','cashier') OR EXISTS(SELECT 1 FROM iam.role_permission rp WHERE rp.tenant_id=r.tenant_id AND rp.role_id=r.role_id AND (rp.permission_key LIKE 'school.basic.%' OR rp.permission_key LIKE 'support.%')))) OR EXISTS(SELECT 1 FROM iam.membership m JOIN iam.membership_role mr USING(tenant_id,membership_id) JOIN iam.role r USING(tenant_id,role_id) WHERE m.tenant_id=ctx.tenant_id AND m.account_id=aid AND m.campus_id=ctx.campus_id AND (r.role_key NOT IN('teacher','admissions','finance','cashier') OR EXISTS(SELECT 1 FROM iam.role_permission rp WHERE rp.tenant_id=r.tenant_id AND rp.role_id=r.role_id AND (rp.permission_key LIKE 'school.basic.%' OR rp.permission_key LIKE 'support.%')))) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied');END IF;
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
 IF NOT EXISTS(SELECT 1 FROM iam.account a JOIN iam.membership m ON m.account_id=a.account_id JOIN iam.oidc_membership_binding b ON b.tenant_id=m.tenant_id AND b.membership_id=m.membership_id AND b.account_id=a.account_id AND b.campus_id=m.campus_id JOIN iam.oidc_membership_role_binding rb ON rb.tenant_id=b.tenant_id AND rb.binding_id=b.binding_id JOIN iam.role r ON r.tenant_id=rb.tenant_id AND r.role_id=rb.role_id WHERE a.account_id=aid AND lower(a.email::text)=lower(staff.work_email::text) AND a.disabled_at IS NULL AND m.tenant_id=ctx.tenant_id AND m.campus_id=ctx.campus_id AND m.status='active' AND b.status='active' AND r.role_key IN('teacher','admissions','finance','cashier') AND (SELECT count(*) FROM iam.oidc_membership_role_binding x WHERE x.binding_id=b.binding_id)=1) THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 INSERT INTO iam.person_link(tenant_id,account_id,person_id) VALUES(ctx.tenant_id,aid,person_value);
 UPDATE hr.staff_profile SET version=version+1,updated_at=clock_timestamp() WHERE tenant_id=ctx.tenant_id AND staff_id=sid;
 END IF;
 result:=jsonb_build_object('ok',true,'id',sid,'replayed',false);
 INSERT INTO platform.operator_domain_command_receipt(tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id) VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,cmd,p_key,digest_value,sid,result,corr);
 INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata) VALUES(ctx.tenant_id,ctx.account_id,cmd,'staff',sid::text,corr::text,jsonb_build_object('campusId',ctx.campus_id,'accountId',aid,'previousStatus',old_status,'status',status_value,'reason',reason_value,'previousRoleId',CASE WHEN p_action='assign-role' THEN role_value END,'roleId',next_role));
 RETURN result;
 EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
 WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow THEN RETURN jsonb_build_object('ok',false,'reason','invalid');
END $fn$;
INSERT INTO platform.schema_migration(migration_id,stream_id,description) VALUES('202612030008_AUTH-16_staff_role_reassignment','AUTH-16','Governed native staff role reassignment') ON CONFLICT(migration_id) DO NOTHING;
