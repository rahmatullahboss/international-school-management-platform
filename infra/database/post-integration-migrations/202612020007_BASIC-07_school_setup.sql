-- BASIC-07: governed basic school configuration. Reuse canonical masters.
-- The school custodian explicitly grants the two setup permissions to a reviewed
-- AAL2 administrator. No automatic privilege grant, role creation or OIDC bypass.
INSERT INTO iam.permission(permission_key,description,required_assurance) VALUES
 ('school.basic.setup','Configure school academic setup and attendance policy','aal2'),
 ('school.basic.roles.manage','Configure delegated basic workflow permissions in a single-campus school','aal2')
ON CONFLICT(permission_key) DO NOTHING;
ALTER TABLE platform.operator_domain_command_receipt DROP CONSTRAINT operator_domain_command_receipt_command_type_check;
ALTER TABLE platform.operator_domain_command_receipt ADD CONSTRAINT operator_domain_command_receipt_command_type_check CHECK(command_type IN (
 'admissions.application.review.record','admissions.application.offer.issue','admissions.application.offer.accept','admissions.application.applicant.convert',
 'finance.bank-line.reconcile','support.break-glass.request','sis.office.student.register','sis.office.student.correct',
 'finance.cash.collect','finance.cash.open','finance.cash.close','finance.cash.reverse.request','finance.cash.reverse.approve','finance.cash.reverse.settle',
 'finance.fee.item','finance.fee.schedule','finance.fee.generate','finance.fee.post','finance.fee.opening',
 'attendance.daily.save','attendance.daily.submit','attendance.daily.correct.request','attendance.daily.correct.approve','sis.office.student.photo',
 'academics.exam.create','academics.exam.subject','academics.exam.publish','academics.exam.question.save','academics.exam.question.finalize',
 'school.basic.profile','school.basic.year','school.basic.term','school.basic.curriculum','school.basic.program','school.basic.course','school.basic.section','school.basic.placement','school.basic.teacher','school.basic.policy','school.basic.policy.select','school.basic.permission'
));
CREATE FUNCTION platform.basic_school_setup(p_session uuid,p_action text,p_payload jsonb,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,platform,iam,tenancy,academics,student_lifecycle,attendance,hr,ledger,billing,audit,pg_temp AS $fn$
DECLARE ctx record; can_setup boolean; can_roles boolean; campus_count integer; zone text; entity uuid; today date; school_name text; campus_name text; current_config jsonb;
 allowed_permissions text[]:=ARRAY['sis.office.register','attendance.take','attendance.daily.approve','academics.exam.manage','academics.exam.approve','academics.exam.question.write','billing.fee.write','billing.invoice.write','billing.invoice.post','billing.account.write','billing.opening-balance.write','billing.payment.verify','billing.allocation.write','cashier.session.open','cashier.session.close','billing.refund.request','billing.refund.approve','billing.refund.settle'];
 cmd text; previous platform.operator_domain_command_receipt%ROWTYPE; digest_value text; corr uuid:=gen_random_uuid(); evidence uuid; result jsonb;
 id_value uuid; parent_value uuid; other_value uuid; grade_value uuid; policy_value uuid; code_value text; name_value text; start_value date; end_value date; capacity_value integer; seq_value integer; grade_list jsonb; permission_value text; enabled_value boolean; before_value boolean; selected_role uuid; is_single boolean;
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 IF ctx.assurance_level<>'aal2' THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 can_setup:=COALESCE((iam.evaluate_browser_permission(p_session,'school.basic.setup')->>'allowed')::boolean,false);
 can_roles:=COALESCE((iam.evaluate_browser_permission(p_session,'school.basic.roles.manage')->>'allowed')::boolean,false);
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
  'roles',CASE WHEN can_roles AND is_single THEN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',r.role_id,'name',r.display_name,'key',r.role_key,'editable',NOT EXISTS(SELECT 1 FROM iam.oidc_membership_role_binding rb JOIN iam.oidc_membership_binding b USING(tenant_id,binding_id) WHERE rb.tenant_id=r.tenant_id AND rb.role_id=r.role_id AND (b.account_id=ctx.account_id OR b.campus_id IS DISTINCT FROM ctx.campus_id)) AND NOT EXISTS(SELECT 1 FROM iam.membership_role mr JOIN iam.membership m USING(tenant_id,membership_id) WHERE mr.tenant_id=r.tenant_id AND mr.role_id=r.role_id AND (m.account_id=ctx.account_id OR m.campus_id IS DISTINCT FROM ctx.campus_id)) AND NOT EXISTS(SELECT 1 FROM iam.role_permission rp WHERE rp.tenant_id=r.tenant_id AND rp.role_id=r.role_id AND rp.permission_key IN('school.basic.setup','school.basic.roles.manage')),'permissions',COALESCE((SELECT jsonb_agg(rp.permission_key ORDER BY rp.permission_key) FROM iam.role_permission rp WHERE rp.tenant_id=r.tenant_id AND rp.role_id=r.role_id AND rp.permission_key=ANY(allowed_permissions)),'[]')) ORDER BY r.display_name) FROM iam.role r WHERE r.tenant_id=ctx.tenant_id),'[]') ELSE '[]' END,
  'financeReady',CASE WHEN can_setup THEN ((SELECT count(*) FROM ledger.posting_rule_version r WHERE r.tenant_id=ctx.tenant_id AND r.legal_entity_id=entity AND r.trigger_name='basic.cash-counter' AND r.active AND r.effective_from<=clock_timestamp() AND (r.effective_to IS NULL OR r.effective_to>clock_timestamp()))=1 AND (SELECT count(*) FROM billing.document_sequence d WHERE d.tenant_id=ctx.tenant_id AND d.legal_entity_id=entity AND d.document_type IN('invoice','receipt','refund'))=3) ELSE false END);
 END IF;
 cmd:=CASE p_action WHEN 'profile' THEN 'school.basic.profile' WHEN 'year' THEN 'school.basic.year' WHEN 'term' THEN 'school.basic.term' WHEN 'curriculum' THEN 'school.basic.curriculum' WHEN 'program' THEN 'school.basic.program' WHEN 'course' THEN 'school.basic.course' WHEN 'section' THEN 'school.basic.section' WHEN 'placement' THEN 'school.basic.placement' WHEN 'teacher' THEN 'school.basic.teacher' WHEN 'policy' THEN 'school.basic.policy' WHEN 'policy-select' THEN 'school.basic.policy.select' WHEN 'permission' THEN 'school.basic.permission' END;
 IF cmd IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 IF (p_action='permission' AND NOT can_roles) OR (p_action<>'permission' AND NOT can_setup) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 IF p_action IN('profile','year','term','curriculum','program','course','policy','permission') AND NOT is_single THEN RETURN jsonb_build_object('ok',false,'reason','tenant-admin-required'); END IF;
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
 ELSE
   selected_role:=(p_payload->>'roleId')::uuid;permission_value:=p_payload->>'permission';
   IF permission_value IS NULL OR NOT(permission_value=ANY(allowed_permissions)) OR jsonb_typeof(p_payload->'enabled') IS DISTINCT FROM 'boolean' OR jsonb_typeof(p_payload->'expectedEnabled') IS DISTINCT FROM 'boolean' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   enabled_value:=(p_payload->>'enabled')::boolean;before_value:=(p_payload->>'expectedEnabled')::boolean;
   IF NOT EXISTS(SELECT 1 FROM iam.role r WHERE r.tenant_id=ctx.tenant_id AND r.role_id=selected_role) THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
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
 VALUES(ctx.tenant_id,ctx.account_id,cmd,'school_setup',evidence::text,corr::text,jsonb_build_object('campusId',ctx.campus_id,'change',CASE WHEN p_action='permission' THEN jsonb_build_object('permission',permission_value,'previous',before_value,'enabled',enabled_value) ELSE jsonb_build_object('action',p_action) END));
 RETURN result;
 EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range THEN RETURN jsonb_build_object('ok',false,'reason','invalid');
 WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
END $fn$;
REVOKE ALL ON FUNCTION platform.basic_school_setup(uuid,text,jsonb,text) FROM PUBLIC,app_runtime;
GRANT EXECUTE ON FUNCTION platform.basic_school_setup(uuid,text,jsonb,text) TO app_production_runtime;

CREATE OR REPLACE FUNCTION platform.basic_daily_attendance(p_session uuid,p_action text,p_payload jsonb,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,platform,iam,tenancy,attendance,academics,student_lifecycle,people,hr,audit,pg_temp AS $fn$
DECLARE ctx record; staff_id_value uuid; actor uuid; zone text; today date; day_value date; month_value date; section_value uuid; sec academics.class_section%ROWTYPE;
 is_approver boolean; can_take boolean; session_row attendance.attendance_session%ROWTYPE; policy_id uuid; policy_count integer; roster jsonb; lines jsonb;
 cmd text; digest_value text; previous platform.operator_domain_command_receipt%ROWTYPE; req platform.operator_domain_command_receipt%ROWTYPE;
 result jsonb; corr uuid:=gen_random_uuid(); evidence uuid; command_id_value uuid:=gen_random_uuid(); rev bigint; code_id uuid; line_value jsonb; student_value uuid; mark_value text; reason_value text; req_id uuid; record_row attendance.attendance_record%ROWTYPE; current_code uuid; current_version bigint;
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 actor:=ctx.account_id;
 SELECT c.time_zone INTO zone FROM tenancy.campus c WHERE c.tenant_id=ctx.tenant_id AND c.campus_id=ctx.campus_id;
 IF zone IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 today:=(clock_timestamp() AT TIME ZONE zone)::date;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 is_approver:=ctx.assurance_level='aal2' AND COALESCE((iam.evaluate_browser_permission(p_session,'attendance.daily.approve')->>'allowed')::boolean,false);
 can_take:=COALESCE((iam.evaluate_browser_permission(p_session,'attendance.take')->>'allowed')::boolean,false);
 IF can_take THEN
   SELECT CASE WHEN count(*)=1 THEN min(h.staff_id::text)::uuid END INTO staff_id_value
   FROM iam.person_link l JOIN people.person p USING(tenant_id,person_id) JOIN hr.staff_profile h ON h.tenant_id=l.tenant_id AND h.person_ref=l.person_id::text
   WHERE l.tenant_id=ctx.tenant_id AND l.account_id=actor AND p.status='active' AND h.campus_id=ctx.campus_id AND h.employment_status='active';
   can_take:=staff_id_value IS NOT NULL;
 END IF;
 IF NOT can_take AND NOT is_approver THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 IF p_action='sections' THEN
  RETURN jsonb_build_object('ok',true,'date',today,'canTake',can_take,'canApprove',is_approver,'sections',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',s.section_id,'name',s.section_title) ORDER BY s.section_title) FROM academics.class_section s WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND s.publication_state='published' AND (is_approver OR EXISTS(SELECT 1 FROM academics.staff_assignment a WHERE a.tenant_id=s.tenant_id AND a.section_id=s.section_id AND a.staff_profile_id=staff_id_value AND a.assignment_role IN('teacher','co-teacher') AND a.effective_from<=today AND (a.effective_to IS NULL OR a.effective_to>=today)))),'[]'));
 END IF;
 BEGIN
  section_value:=(p_payload->>'sectionId')::uuid;
  IF p_action='monthly' THEN
    IF COALESCE(p_payload->>'month','') !~ '^[0-9]{4}-[0-9]{2}$' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
    month_value:=((p_payload->>'month')||'-01')::date; day_value:=least(today,(month_value+interval '1 month - 1 day')::date);
  ELSE day_value:=(p_payload->>'date')::date; END IF;
 EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END;
 IF day_value IS NULL OR day_value>today OR section_value IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 SELECT s.* INTO sec FROM academics.class_section s JOIN academics.academic_year y USING(tenant_id,academic_year_id) JOIN academics.academic_term term ON term.tenant_id=s.tenant_id AND term.term_id=s.term_id
 WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND s.section_id=section_value AND s.publication_state='published' AND day_value BETWEEN greatest(y.starts_on,term.starts_on) AND least(y.ends_on,term.ends_on)
 AND ((is_approver AND p_action IN('register','monthly','correct-approve')) OR EXISTS(SELECT 1 FROM academics.staff_assignment a WHERE a.tenant_id=s.tenant_id AND a.section_id=s.section_id AND a.staff_profile_id=staff_id_value AND a.assignment_role IN('teacher','co-teacher') AND a.effective_from<=COALESCE(month_value,day_value) AND (a.effective_to IS NULL OR a.effective_to>=day_value)));
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 IF p_action='monthly' THEN
  RETURN jsonb_build_object('ok',true,'month',to_char(month_value,'YYYY-MM'),'rows',COALESCE((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.name,q."studentId") FROM (
    SELECT r.student_profile_id AS "studentId",concat_ws(' ',n.given_name,n.family_name) AS name,count(*) FILTER(WHERE c.meaning='present') AS present,count(*) FILTER(WHERE c.meaning='absent') AS absent,count(*) FILTER(WHERE c.meaning='excused') AS excused,count(*) FILTER(WHERE c.meaning='late') AS late,count(*) FILTER(WHERE c.meaning='remote') AS remote,count(*) AS days
    FROM attendance.attendance_session s JOIN attendance.attendance_record r USING(tenant_id,session_id)
    LEFT JOIN LATERAL(SELECT a.replacement_attendance_code_id FROM attendance.attendance_amendment a WHERE a.tenant_id=r.tenant_id AND a.attendance_record_id=r.attendance_record_id ORDER BY a.replacement_version DESC LIMIT 1) a ON true
    JOIN attendance.attendance_code c ON c.tenant_id=r.tenant_id AND c.attendance_code_id=COALESCE(a.replacement_attendance_code_id,r.attendance_code_id)
    JOIN student_lifecycle.student_profile sp ON sp.tenant_id=r.tenant_id AND sp.student_profile_id=r.student_profile_id LEFT JOIN people.person_name n ON n.tenant_id=sp.tenant_id AND n.person_id=sp.person_id AND n.usage='legal' AND n.effective_to IS NULL
    WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND s.section_id=section_value AND s.daily_policy_version_id IS NOT NULL AND s.session_state='finalized' AND s.local_date BETWEEN month_value AND day_value
    GROUP BY r.student_profile_id,n.given_name,n.family_name) q),'[]'));
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|daily-attendance|'||section_value::text||'|'||day_value::text,0));
 SELECT * INTO session_row FROM attendance.attendance_session s WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND s.section_id=section_value AND s.local_date=day_value AND s.daily_policy_version_id IS NOT NULL FOR UPDATE;
 IF session_row.session_id IS NULL THEN
  SELECT COALESCE(jsonb_agg(DISTINCT r.student_profile_id ORDER BY r.student_profile_id),'[]') INTO roster FROM academics.section_roster r JOIN student_lifecycle.enrollment e ON e.tenant_id=r.tenant_id AND e.enrollment_id=r.enrollment_id AND e.student_profile_id=r.student_profile_id
  WHERE r.tenant_id=ctx.tenant_id AND r.section_id=section_value AND r.joined_on<=day_value AND (r.left_on IS NULL OR r.left_on>=day_value) AND e.campus_id=ctx.campus_id AND e.effective_from<=day_value AND (e.effective_to IS NULL OR e.effective_to>=day_value);
  SELECT count(*),min(p.policy_version_id::text)::uuid INTO policy_count,policy_id FROM attendance.attendance_policy_version p WHERE p.tenant_id=ctx.tenant_id AND p.publication_state='published'
  AND (NOT EXISTS(SELECT 1 FROM tenancy.entitlement cfg WHERE cfg.tenant_id=ctx.tenant_id AND cfg.entitlement_key='basic-v1:'||ctx.campus_id::text AND cfg.enabled AND cfg.configuration ? 'dailyPolicyId') OR EXISTS(SELECT 1 FROM tenancy.entitlement cfg WHERE cfg.tenant_id=ctx.tenant_id AND cfg.entitlement_key='basic-v1:'||ctx.campus_id::text AND cfg.enabled AND cfg.configuration->>'dailyPolicyId'=p.policy_version_id::text))
   AND NOT EXISTS(SELECT 1 FROM unnest(ARRAY['present','absent','excused']) m(meaning) WHERE (SELECT count(*) FROM attendance.attendance_code c WHERE c.tenant_id=p.tenant_id AND c.policy_version_id=p.policy_version_id AND c.meaning=m.meaning AND NOT c.requires_reason)<>1);
 ELSE roster:=session_row.roster_student_ids; policy_id:=session_row.daily_policy_version_id; policy_count:=1; END IF;
 IF p_action='register' THEN
   RETURN jsonb_build_object('ok',true,'date',day_value,'sectionId',section_value,'sessionId',session_row.session_id,'version',COALESCE(session_row.version,0),'state',COALESCE(session_row.session_state,'open'),'policyReady',policy_count=1,
    'students',COALESCE((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.roll NULLS LAST,q.name,q."studentId") FROM (
      SELECT sp.student_profile_id AS "studentId",concat_ws(' ',n.given_name,n.family_name) AS name,(SELECT r.roll_number FROM academics.section_roster r WHERE r.tenant_id=sp.tenant_id AND r.section_id=section_value AND r.student_profile_id=sp.student_profile_id AND r.joined_on<=day_value ORDER BY r.joined_on DESC LIMIT 1) AS roll,c.meaning AS mark,COALESCE(a.replacement_version,r.version,0) AS version
      FROM jsonb_array_elements_text(roster) j JOIN student_lifecycle.student_profile sp ON sp.tenant_id=ctx.tenant_id AND sp.student_profile_id=j.value::uuid
      LEFT JOIN people.person_name n ON n.tenant_id=sp.tenant_id AND n.person_id=sp.person_id AND n.usage='legal' AND n.effective_to IS NULL
      LEFT JOIN attendance.attendance_record r ON r.tenant_id=sp.tenant_id AND r.student_profile_id=sp.student_profile_id AND r.session_id=session_row.session_id
      LEFT JOIN LATERAL(SELECT a.replacement_attendance_code_id,a.replacement_version FROM attendance.attendance_amendment a WHERE a.tenant_id=r.tenant_id AND a.attendance_record_id=r.attendance_record_id ORDER BY a.replacement_version DESC LIMIT 1) a ON true
      LEFT JOIN attendance.attendance_code c ON c.tenant_id=sp.tenant_id AND c.attendance_code_id=COALESCE(a.replacement_attendance_code_id,r.attendance_code_id)) q),'[]'),
    'corrections',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',r.command_id,'studentId',r.response_body->>'studentId','mark',r.response_body->>'mark','reason',r.response_body->>'reasonText','own',r.actor_account_id=actor,'approved',EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt a WHERE a.tenant_id=r.tenant_id AND a.command_type='attendance.daily.correct.approve' AND a.response_body->>'requestId'=r.command_id::text))) FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=ctx.tenant_id AND r.campus_id=ctx.campus_id AND r.command_type='attendance.daily.correct.request' AND r.domain_evidence_id=session_row.session_id),'[]'));
 END IF;
 cmd:=CASE p_action WHEN 'save' THEN 'attendance.daily.save' WHEN 'submit' THEN 'attendance.daily.submit' WHEN 'correct-request' THEN 'attendance.daily.correct.request' WHEN 'correct-approve' THEN 'attendance.daily.correct.approve' END;
 IF cmd IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 IF (p_action='correct-approve' AND NOT is_approver) OR (p_action<>'correct-approve' AND NOT can_take) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 digest_value:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
 SELECT * INTO previous FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=ctx.tenant_id AND r.membership_id=ctx.membership_id AND r.campus_id=ctx.campus_id AND r.command_type=cmd AND r.idempotency_key=p_key;
 IF FOUND THEN IF previous.request_hash<>digest_value THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF; RETURN previous.response_body||jsonb_build_object('replayed',true); END IF;
 IF p_action IN('save','submit') THEN
   IF COALESCE(p_payload->>'version','') !~ '^[0-9]{1,12}$' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   rev:=(p_payload->>'version')::bigint;
   IF COALESCE(session_row.version,0)<>rev OR session_row.session_state='finalized' THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
   IF policy_count<>1 OR jsonb_array_length(roster) NOT BETWEEN 1 AND 500 THEN RETURN jsonb_build_object('ok',false,'reason','attendance-config-required'); END IF;
   lines:=p_payload->'lines';
   IF jsonb_typeof(lines) IS DISTINCT FROM 'array' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   IF jsonb_array_length(lines)>500 OR (p_action='submit' AND jsonb_array_length(lines)<>jsonb_array_length(roster)) THEN RETURN jsonb_build_object('ok',false,'reason','incomplete'); END IF;
   IF EXISTS(SELECT 1 FROM jsonb_array_elements(lines) l WHERE NOT COALESCE(roster ? (l->>'studentId'),false) OR COALESCE(l->>'mark','') NOT IN('present','absent','excused') OR (SELECT count(*) FROM attendance.attendance_code c WHERE c.tenant_id=ctx.tenant_id AND c.policy_version_id=policy_id AND c.meaning=l->>'mark' AND NOT c.requires_reason)<>1) OR (SELECT count(DISTINCT l->>'studentId') FROM jsonb_array_elements(lines) l)<>jsonb_array_length(lines) THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   IF session_row.session_id IS NULL THEN
     INSERT INTO attendance.attendance_session(tenant_id,section_id,campus_id,local_date,starts_at,ends_at,timezone,roster_student_ids,daily_policy_version_id)
     VALUES(ctx.tenant_id,section_value,ctx.campus_id,day_value,'00:00','23:59:59',zone,roster,policy_id) RETURNING * INTO session_row;
   END IF;
   -- Save is a full snapshot of marked rows; unmarked remains missing, never absent.
   DELETE FROM attendance.attendance_record r WHERE r.tenant_id=ctx.tenant_id AND r.session_id=session_row.session_id AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(lines) l WHERE l->>'studentId'=r.student_profile_id::text);
   FOR line_value IN SELECT value FROM jsonb_array_elements(lines) LOOP
     student_value:=(line_value->>'studentId')::uuid;
     SELECT c.attendance_code_id INTO code_id FROM attendance.attendance_code c WHERE c.tenant_id=ctx.tenant_id AND c.policy_version_id=policy_id AND c.meaning=line_value->>'mark';
     INSERT INTO attendance.attendance_record(tenant_id,client_record_id,session_id,student_profile_id,attendance_code_id,record_source,recorded_by)
     VALUES(ctx.tenant_id,'daily:'||session_row.session_id::text||':'||student_value::text,session_row.session_id,student_value,code_id,'teacher',staff_id_value)
     ON CONFLICT(tenant_id,session_id,student_profile_id) DO UPDATE SET attendance_code_id=EXCLUDED.attendance_code_id,recorded_by=EXCLUDED.recorded_by,recorded_at=clock_timestamp(),version=attendance.attendance_record.version+1;
   END LOOP;
   IF p_action='submit' THEN INSERT INTO attendance.attendance_finalization(tenant_id,session_id,finalized_by) VALUES(ctx.tenant_id,session_row.session_id,staff_id_value); END IF;
   UPDATE attendance.attendance_session SET version=version+1,session_state=CASE WHEN p_action='submit' THEN 'finalized' ELSE 'open' END WHERE tenant_id=ctx.tenant_id AND session_id=session_row.session_id RETURNING version INTO rev;
   evidence:=session_row.session_id;result:=jsonb_build_object('ok',true,'sessionId',evidence,'version',rev,'state',CASE WHEN p_action='submit' THEN 'finalized' ELSE 'open' END);
 ELSE
   IF session_row.session_state IS DISTINCT FROM 'finalized' THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
   IF p_action='correct-request' THEN
     student_value:=(p_payload->>'studentId')::uuid;mark_value:=p_payload->>'mark';reason_value:=trim(p_payload->>'reason');
     IF COALESCE(p_payload->>'version','') !~ '^[0-9]{1,12}$' OR reason_value IS NULL OR length(reason_value) NOT BETWEEN 3 AND 500 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
     rev:=(p_payload->>'version')::bigint;
   ELSE
     req_id:=(p_payload->>'requestId')::uuid;
     SELECT * INTO req FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=ctx.tenant_id AND r.campus_id=ctx.campus_id AND r.command_id=req_id AND r.command_type='attendance.daily.correct.request' AND r.domain_evidence_id=session_row.session_id;
     IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
     IF req.actor_account_id=actor THEN RETURN jsonb_build_object('ok',false,'reason','independent-approval-required'); END IF;
     IF EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=ctx.tenant_id AND r.command_type='attendance.daily.correct.approve' AND r.response_body->>'requestId'=req_id::text) THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
     student_value:=(req.response_body->>'studentId')::uuid;mark_value:=req.response_body->>'mark';reason_value:=req.response_body->>'reasonText';rev:=(req.response_body->>'version')::bigint;
   END IF;
   SELECT * INTO record_row FROM attendance.attendance_record r WHERE r.tenant_id=ctx.tenant_id AND r.session_id=session_row.session_id AND r.student_profile_id=student_value;
   IF NOT FOUND OR COALESCE(mark_value,'') NOT IN('present','absent','excused') THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   SELECT a.replacement_attendance_code_id,a.replacement_version INTO current_code,current_version FROM attendance.attendance_amendment a WHERE a.tenant_id=ctx.tenant_id AND a.attendance_record_id=record_row.attendance_record_id ORDER BY a.replacement_version DESC LIMIT 1;
   current_code:=COALESCE(current_code,record_row.attendance_code_id);current_version:=COALESCE(current_version,record_row.version);
   SELECT CASE WHEN count(*)=1 THEN min(c.attendance_code_id::text)::uuid END INTO code_id FROM attendance.attendance_code c WHERE c.tenant_id=ctx.tenant_id AND c.policy_version_id=policy_id AND c.meaning=mark_value;
   IF code_id IS NULL OR code_id=current_code OR current_version<>rev THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
   evidence:=session_row.session_id;
   IF p_action='correct-request' THEN
     result:=jsonb_build_object('ok',true,'id',command_id_value,'studentId',student_value,'mark',mark_value,'reasonText',reason_value,'version',rev,'state','pending');
   ELSE
     -- Original finalized record is immutable. Existing append-only amendment is the effective correction.
     INSERT INTO attendance.attendance_amendment(tenant_id,attendance_record_id,previous_attendance_code_id,replacement_attendance_code_id,previous_version,replacement_version,reason,approved_by,amended_by)
     VALUES(ctx.tenant_id,record_row.attendance_record_id,current_code,code_id,current_version,current_version+1,reason_value,actor,req.actor_account_id);
     result:=jsonb_build_object('ok',true,'requestId',req_id,'version',current_version+1,'state','approved');
   END IF;
 END IF;
 result:=result||jsonb_build_object('replayed',false);
 INSERT INTO platform.operator_domain_command_receipt(command_id,tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id)
 VALUES(command_id_value,ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,actor,cmd,p_key,digest_value,evidence,result,corr);
 INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata)
 VALUES(ctx.tenant_id,actor,cmd,'attendance_session',evidence::text,corr::text,jsonb_build_object('campusId',ctx.campus_id,'sectionId',section_value,'date',day_value,'commandId',command_id_value));
 RETURN result;
 EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN jsonb_build_object('ok',false,'reason','invalid');
 WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
END $fn$;
REVOKE ALL ON FUNCTION platform.basic_daily_attendance(uuid,text,jsonb,text) FROM PUBLIC,app_runtime;
GRANT EXECUTE ON FUNCTION platform.basic_daily_attendance(uuid,text,jsonb,text) TO app_production_runtime;
CREATE OR REPLACE FUNCTION platform.production_runtime_credential_ready()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, platform
AS $function$
DECLARE
  login_role_name text := session_user;
  login_role pg_roles%ROWTYPE;
  executable_security_definer_count bigint;
BEGIN
  SELECT *
  INTO login_role
  FROM pg_roles
  WHERE rolname = login_role_name;

  IF NOT FOUND
     OR NOT login_role.rolcanlogin
     OR login_role.rolsuper
     OR login_role.rolcreatedb
     OR login_role.rolcreaterole
     OR login_role.rolreplication
     OR login_role.rolbypassrls THEN
    RETURN false;
  END IF;

  IF NOT pg_has_role(login_role_name, 'app_production_runtime', 'MEMBER')
     OR pg_has_role(login_role_name, 'app_runtime', 'MEMBER') THEN
    RETURN false;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'neon_superuser')
     AND pg_has_role(login_role_name, 'neon_superuser', 'MEMBER') THEN
    RETURN false;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_class AS relation
    JOIN pg_namespace AS namespace ON namespace.oid = relation.relnamespace
    WHERE namespace.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
      AND namespace.nspname NOT LIKE 'pg_temp_%'
      AND namespace.nspname NOT LIKE 'pg_toast_temp_%'
      AND relation.relkind IN ('r', 'p', 'v', 'm', 'f')
      AND (
        has_table_privilege(login_role_name, relation.oid, 'SELECT')
        OR has_table_privilege(login_role_name, relation.oid, 'INSERT')
        OR has_table_privilege(login_role_name, relation.oid, 'UPDATE')
        OR has_table_privilege(login_role_name, relation.oid, 'DELETE')
      )
  ) THEN
    RETURN false;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_class AS sequence
    JOIN pg_namespace AS namespace ON namespace.oid = sequence.relnamespace
    WHERE namespace.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
      AND namespace.nspname NOT LIKE 'pg_temp_%'
      AND namespace.nspname NOT LIKE 'pg_toast_temp_%'
      AND sequence.relkind = 'S'
      AND (
        has_sequence_privilege(login_role_name, sequence.oid, 'USAGE')
        OR has_sequence_privilege(login_role_name, sequence.oid, 'SELECT')
        OR has_sequence_privilege(login_role_name, sequence.oid, 'UPDATE')
      )
  ) THEN
    RETURN false;
  END IF;

  SELECT count(*)
  INTO executable_security_definer_count
  FROM pg_proc AS callable
  JOIN pg_namespace AS namespace ON namespace.oid = callable.pronamespace
  WHERE callable.prosecdef
    AND namespace.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast', 'public')
    AND has_function_privilege(login_role_name, callable.oid, 'EXECUTE');

  IF executable_security_definer_count <> 27 THEN
    RETURN false;
  END IF;

  IF has_function_privilege(login_role_name, 'billing.allocate_document_number(uuid,text,text)', 'EXECUTE')
     OR has_function_privilege(login_role_name, 'ledger.close_period(uuid,text)', 'EXECUTE')
     OR has_function_privilege(login_role_name, 'ledger.post_journal_entry(uuid,text)', 'EXECUTE')
     OR has_function_privilege(login_role_name, 'ledger.reopen_period(uuid,text,text)', 'EXECUTE') THEN
    RETURN false;
  END IF;

  RETURN true;
END
$function$;

REVOKE ALL ON FUNCTION platform.production_runtime_credential_ready() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.production_runtime_credential_ready()
  TO app_production_runtime;
INSERT INTO platform.schema_migration(migration_id,stream_id,description) VALUES('202612020007_BASIC-07_school_setup','BASIC-07','Governed canonical school setup and permission configuration') ON CONFLICT(migration_id) DO NOTHING;
