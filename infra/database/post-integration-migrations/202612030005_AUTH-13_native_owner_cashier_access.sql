-- Scope ordinary AAL1 exceptions to the original verified native owner of this tenant.
-- Do not rewrite historical migration receipts, generic assurance levels or approval rules.
CREATE FUNCTION iam.is_native_school_owner_session(p_session uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,iam,pg_temp AS $fn$
 SELECT EXISTS(SELECT 1 FROM iam.browser_session_registry s
 JOIN iam.account a ON a.account_id=s.account_id
 JOIN iam.school_native_credential c ON c.account_id=a.account_id
 JOIN iam.school_native_event e ON e.account_id=a.account_id AND e.tenant_id=s.tenant_id AND e.event_key='school-owner-enrolled'
 JOIN iam.oidc_membership_binding b ON b.binding_id=s.binding_id AND b.account_id=s.account_id AND b.tenant_id=s.tenant_id AND b.membership_id=s.membership_id AND b.campus_id IS NOT DISTINCT FROM s.campus_id AND b.status='active'
 JOIN iam.oidc_membership_role_binding rb ON rb.binding_id=b.binding_id AND rb.tenant_id=b.tenant_id
 JOIN iam.role r ON r.tenant_id=rb.tenant_id AND r.role_id=rb.role_id AND r.role_key='admin'
 WHERE s.session_id=p_session AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() AND a.disabled_at IS NULL
 AND a.provider='urn:ozzyl:school:identity' AND c.mfa_envelope IS NULL AND rb.role_id=ANY(s.role_ids)
 AND iam.is_browser_session_active(p_session));
$fn$;
REVOKE ALL ON FUNCTION iam.is_native_school_owner_session(uuid) FROM PUBLIC,app_runtime,app_production_runtime;
ALTER TABLE iam.school_native_invitation DROP CONSTRAINT school_native_invitation_role_key_check;
ALTER TABLE iam.school_native_invitation ADD CONSTRAINT school_native_invitation_role_key_check CHECK(role_key IN('teacher','admissions','finance','cashier'));
CREATE OR REPLACE FUNCTION iam.evaluate_browser_permission(
  p_session_id uuid,
  p_permission_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, iam
AS $function$
DECLARE
  session_binding_id uuid;
  session_tenant_id uuid;
  session_assurance text;
  current_role_ids uuid[];
  required_assurance text;
BEGIN
  IF p_session_id IS NULL
     OR p_permission_key IS NULL
     OR p_permission_key !~ '^[a-z0-9][a-z0-9._:-]{0,127}$' THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'permission-not-granted');
  END IF;

  SELECT
    session.binding_id,
    session.tenant_id,
    session.assurance_level,
    array_agg(role_binding.role_id ORDER BY role_binding.role_id)
  INTO
    session_binding_id,
    session_tenant_id,
    session_assurance,
    current_role_ids
  FROM iam.browser_session_registry AS session
  JOIN iam.oidc_membership_binding AS binding
    ON binding.binding_id = session.binding_id
   AND binding.account_id = session.account_id
   AND binding.tenant_id = session.tenant_id
   AND binding.membership_id = session.membership_id
   AND binding.campus_id IS NOT DISTINCT FROM session.campus_id
   AND binding.status = 'active'
  JOIN iam.account AS account
    ON account.account_id = session.account_id
   AND account.disabled_at IS NULL
  JOIN iam.oidc_membership_role_binding AS role_binding
    ON role_binding.binding_id = session.binding_id
   AND role_binding.tenant_id = session.tenant_id
  WHERE session.session_id = p_session_id
    AND session.revoked_at IS NULL
    AND session.expires_at > clock_timestamp()
  GROUP BY session.binding_id, session.tenant_id, session.assurance_level, session.role_ids
  HAVING session.role_ids = array_agg(role_binding.role_id ORDER BY role_binding.role_id);

  IF session_binding_id IS NULL THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'session-inactive');
  END IF;

  SELECT permission.required_assurance
  INTO required_assurance
  FROM iam.permission AS permission
  WHERE permission.permission_key = p_permission_key
    AND EXISTS (
      SELECT 1
      FROM iam.oidc_membership_role_binding AS role_binding
      JOIN iam.role_permission AS role_permission
        ON role_permission.tenant_id = role_binding.tenant_id
       AND role_permission.role_id = role_binding.role_id
       AND role_permission.permission_key = permission.permission_key
      WHERE role_binding.binding_id = session_binding_id
        AND role_binding.tenant_id = session_tenant_id
    );

  IF required_assurance IS NULL THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'permission-not-granted');
  END IF;
  IF required_assurance = 'aal2' AND session_assurance <> 'aal2' AND NOT (
    p_permission_key IN ('school.basic.setup','school.basic.finance.setup') AND iam.is_native_school_owner_session(p_session_id)
  ) THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'step-up-required',
      'requiredAssurance', 'aal2'
    );
  END IF;
  RETURN jsonb_build_object('allowed', true, 'reason', 'role-grant');
END
$function$;
CREATE OR REPLACE FUNCTION iam.resolve_browser_workspace(p_session_id uuid)
RETURNS TABLE (
  role_key text,
  capabilities text[]
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, iam
AS $function$
  WITH active_session AS (
    SELECT
      session.binding_id,
      session.tenant_id,
      session.membership_id
    FROM iam.browser_session_registry AS session
    JOIN iam.oidc_membership_binding AS binding
      ON binding.binding_id = session.binding_id
     AND binding.account_id = session.account_id
     AND binding.tenant_id = session.tenant_id
     AND binding.membership_id = session.membership_id
     AND binding.campus_id IS NOT DISTINCT FROM session.campus_id
     AND binding.status = 'active'
    JOIN iam.account AS account
      ON account.account_id = session.account_id
     AND account.disabled_at IS NULL
    JOIN iam.oidc_membership_role_binding AS role_binding
      ON role_binding.binding_id = session.binding_id
     AND role_binding.tenant_id = session.tenant_id
    WHERE session.session_id = p_session_id
      AND session.revoked_at IS NULL
      AND session.expires_at > clock_timestamp()
    GROUP BY
      session.binding_id,
      session.tenant_id,
      session.membership_id,
      session.role_ids
    HAVING session.role_ids = array_agg(role_binding.role_id ORDER BY role_binding.role_id)
  )
  SELECT
    CASE WHEN min(role.role_key)='cashier' THEN 'finance' ELSE min(role.role_key) END AS role_key,
    coalesce(
      array_agg(DISTINCT role_permission.permission_key ORDER BY role_permission.permission_key)
        FILTER (WHERE role_permission.permission_key IS NOT NULL),
      ARRAY[]::text[]
    ) AS capabilities
  FROM active_session AS session
  JOIN iam.oidc_membership_role_binding AS role_binding
    ON role_binding.binding_id = session.binding_id
   AND role_binding.tenant_id = session.tenant_id
  JOIN iam.role AS role
    ON role.tenant_id = role_binding.tenant_id
   AND role.role_id = role_binding.role_id
  LEFT JOIN iam.role_permission AS role_permission
    ON role_permission.tenant_id = role.tenant_id
   AND role_permission.role_id = role.role_id
  GROUP BY session.binding_id
  HAVING count(DISTINCT role.role_key) = 1
     AND min(role.role_key) = ANY (
       ARRAY['admin', 'teacher', 'guardian', 'student', 'admissions', 'finance', 'cashier', 'support']::text[]
     );
$function$;
CREATE OR REPLACE FUNCTION platform.basic_school_setup(p_session uuid,p_action text,p_payload jsonb,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,platform,iam,tenancy,academics,student_lifecycle,attendance,hr,ledger,billing,audit,pg_temp AS $fn$
DECLARE ctx record; can_setup boolean; can_roles boolean; campus_count integer; zone text; entity uuid; today date; school_name text; campus_name text; current_config jsonb;
 allowed_permissions text[]:=ARRAY['sis.office.register','attendance.take','attendance.daily.approve','academics.exam.manage','academics.exam.approve','academics.exam.question.write','academics.marks.write','academics.marks.approve','hr.attendance.manage','hr.attendance.correct','hr.salary.write','hr.salary.approve','billing.expense.write','billing.expense.approve','billing.fee.write','billing.invoice.write','billing.invoice.post','billing.account.write','billing.opening-balance.write','billing.payment.verify','billing.allocation.write','cashier.session.open','cashier.session.close','billing.refund.request','billing.refund.approve','billing.refund.settle'];
 cmd text; previous platform.operator_domain_command_receipt%ROWTYPE; digest_value text; corr uuid:=gen_random_uuid(); evidence uuid; result jsonb;
 id_value uuid; parent_value uuid; other_value uuid; grade_value uuid; policy_value uuid; code_value text; name_value text; start_value date; end_value date; capacity_value integer; seq_value integer; grade_list jsonb; permission_value text; enabled_value boolean; before_value boolean; selected_role uuid; is_single boolean;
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
CREATE OR REPLACE FUNCTION platform.basic_finance_setup(p_session uuid,p_action text,p_payload jsonb,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,platform,iam,tenancy,ledger,billing,audit,pg_temp AS $fn$
DECLARE ctx record; entity uuid; zone text; currency text; today date; eligible boolean; books integer; rules integer; cfg jsonb; book_value uuid; cash_value uuid; unapplied_value uuid; ar_value uuid; income_value uuid; equity_value uuid; begin_day date; end_day date; cutover date; invoice_prefix text; receipt_prefix text; refund_prefix text; prior platform.operator_domain_command_receipt%ROWTYPE; hash_value text; corr uuid:=gen_random_uuid(); result jsonb; readiness boolean:=false; last_period ledger.fiscal_period%ROWTYPE; new_period uuid; reason_value text; cmd text;
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 IF (ctx.assurance_level<>'aal2' AND NOT (p_action IN('list','bootstrap') AND iam.is_native_school_owner_session(p_session))) OR NOT COALESCE((iam.evaluate_browser_permission(p_session,'school.basic.finance.setup')->>'allowed')::boolean,false) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 SELECT c.legal_entity_id,c.time_zone,e.default_currency INTO entity,zone,currency FROM tenancy.campus c JOIN tenancy.legal_entity e USING(tenant_id,legal_entity_id) WHERE c.tenant_id=ctx.tenant_id AND c.campus_id=ctx.campus_id;
 IF entity IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 today:=(clock_timestamp() AT TIME ZONE zone)::date;
 -- All finance masters are entity-wide. Never let one campus bootstrap another.
 eligible:=currency='BDT' AND (SELECT count(*) FROM tenancy.campus c WHERE c.tenant_id=ctx.tenant_id AND c.legal_entity_id=entity)=1;
 SELECT count(*) INTO books FROM ledger.book b WHERE b.tenant_id=ctx.tenant_id AND b.legal_entity_id=entity;
 SELECT count(*),(array_agg(r.rule_document))[1] INTO rules,cfg FROM ledger.posting_rule_version r WHERE r.tenant_id=ctx.tenant_id AND r.legal_entity_id=entity AND r.trigger_name='basic.cash-counter' AND r.active AND r.effective_from<=clock_timestamp() AND (r.effective_to IS NULL OR r.effective_to>clock_timestamp());
 IF rules=1 THEN
  readiness:= (SELECT count(*) FROM ledger.account a JOIN ledger.book b USING(tenant_id,legal_entity_id,book_id) WHERE a.tenant_id=ctx.tenant_id AND a.legal_entity_id=entity AND a.active AND b.active AND b.base_currency='BDT' AND a.book_id::text=cfg->>'bookId' AND ((a.account_id::text IN(cfg->>'cashAccountId',cfg->>'receivableAccountId') AND a.account_type='asset') OR (a.account_id::text=cfg->>'unappliedCashAccountId' AND a.account_type='liability')))=3
  AND (SELECT count(*) FROM ledger.fiscal_period f WHERE f.tenant_id=ctx.tenant_id AND f.legal_entity_id=entity AND f.book_id::text=cfg->>'bookId' AND f.status='open' AND today BETWEEN f.starts_on AND f.ends_on)=1
  AND (SELECT count(*) FROM billing.document_sequence d WHERE d.tenant_id=ctx.tenant_id AND d.legal_entity_id=entity AND d.document_type IN('invoice','receipt','refund'))=3;
 END IF;
 IF rules=1 AND eligible THEN SELECT * INTO last_period FROM ledger.fiscal_period f WHERE f.tenant_id=ctx.tenant_id AND f.legal_entity_id=entity AND f.book_id::text=cfg->>'bookId' ORDER BY f.ends_on DESC LIMIT 1; END IF;
 IF p_action='list' THEN RETURN jsonb_build_object('ok',true,'date',today,'eligible',eligible,'empty',books=0 AND NOT EXISTS(SELECT 1 FROM ledger.posting_rule_version WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity) AND NOT EXISTS(SELECT 1 FROM billing.document_sequence WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity) AND NOT EXISTS(SELECT 1 FROM billing.invoice WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity) AND NOT EXISTS(SELECT 1 FROM billing.billing_account WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity),'ready',readiness,'bookCount',books,'openingCutover',cfg->>'openingCutoverDate','lastPeriod',CASE WHEN last_period.fiscal_period_id IS NOT NULL THEN jsonb_build_object('id',last_period.fiscal_period_id,'startsOn',last_period.starts_on,'endsOn',last_period.ends_on,'status',last_period.status,'nextStartsOn',last_period.ends_on+1) END); END IF;
 IF p_action NOT IN('bootstrap','extend-period') OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR (p_action='bootstrap' AND ((SELECT count(*) FROM jsonb_object_keys(p_payload))<>6 OR NOT(p_payload ?& ARRAY['startsOn','endsOn','openingCutover','invoicePrefix','receiptPrefix','refundPrefix']))) OR (p_action='extend-period' AND ((SELECT count(*) FROM jsonb_object_keys(p_payload))<>3 OR NOT(p_payload ?& ARRAY['expectedLastPeriodId','endsOn','reason']))) THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 IF NOT eligible THEN RETURN jsonb_build_object('ok',false,'reason','tenant-admin-required'); END IF;
 cmd:=CASE WHEN p_action='extend-period' THEN 'school.basic.finance.period' ELSE 'school.basic.finance.bootstrap' END;
 hash_value:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|basic-finance-setup|'||entity::text,0));
 SELECT * INTO prior FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=ctx.tenant_id AND r.membership_id=ctx.membership_id AND r.campus_id=ctx.campus_id AND r.command_type=cmd AND r.idempotency_key=p_key;
 IF FOUND THEN IF prior.request_hash<>hash_value THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF; RETURN prior.response_body||jsonb_build_object('replayed',true); END IF;
 IF p_action='extend-period' THEN
 IF rules<>1 OR books<>1 OR NOT EXISTS(SELECT 1 FROM ledger.book b WHERE b.tenant_id=ctx.tenant_id AND b.legal_entity_id=entity AND b.book_id::text=cfg->>'bookId' AND b.active AND b.base_currency='BDT') THEN RETURN jsonb_build_object('ok',false,'reason','posting-config-required');END IF;
 SELECT * INTO last_period FROM ledger.fiscal_period f WHERE f.tenant_id=ctx.tenant_id AND f.legal_entity_id=entity AND f.book_id::text=cfg->>'bookId' ORDER BY f.ends_on DESC LIMIT 1 FOR UPDATE;
 IF NOT FOUND OR last_period.fiscal_period_id IS DISTINCT FROM (p_payload->>'expectedLastPeriodId')::uuid THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict');END IF;
 begin_day:=last_period.ends_on+1;end_day:=(p_payload->>'endsOn')::date;reason_value:=btrim(p_payload->>'reason');
 IF end_day IS NULL OR end_day<begin_day OR end_day-begin_day>366 OR begin_day>today+366 OR COALESCE(length(reason_value),0) NOT BETWEEN 8 AND 500 THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 IF EXISTS(SELECT 1 FROM ledger.fiscal_period f WHERE f.tenant_id=ctx.tenant_id AND f.legal_entity_id=entity AND f.book_id=last_period.book_id AND f.starts_on<=end_day AND f.ends_on>=begin_day) THEN RETURN jsonb_build_object('ok',false,'reason','schedule-conflict');END IF;
 INSERT INTO ledger.fiscal_period(tenant_id,legal_entity_id,book_id,period_code,starts_on,ends_on) VALUES(ctx.tenant_id,entity,last_period.book_id,'NEXT-'||begin_day::text,begin_day,end_day) RETURNING fiscal_period_id INTO new_period;
 result:=jsonb_build_object('ok',true,'id',new_period,'startsOn',begin_day,'endsOn',end_day,'replayed',false);
 INSERT INTO platform.operator_domain_command_receipt(tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id) VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,cmd,p_key,hash_value,new_period,result,corr);
 INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata) VALUES(ctx.tenant_id,ctx.account_id,cmd,'fiscal_period',new_period::text,corr::text,jsonb_build_object('campusId',ctx.campus_id,'previousPeriodId',last_period.fiscal_period_id,'startsOn',begin_day,'endsOn',end_day,'reason',reason_value));
 RETURN result;
 END IF;
 IF EXISTS(SELECT 1 FROM ledger.book WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity) OR EXISTS(SELECT 1 FROM ledger.posting_rule_version WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity) OR EXISTS(SELECT 1 FROM billing.document_sequence WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity) OR EXISTS(SELECT 1 FROM billing.invoice WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity) OR EXISTS(SELECT 1 FROM billing.billing_account WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity) THEN RETURN jsonb_build_object('ok',false,'reason','existing-finance-review'); END IF;
 begin_day:=(p_payload->>'startsOn')::date;end_day:=(p_payload->>'endsOn')::date;cutover:=NULLIF(p_payload->>'openingCutover','')::date;
 invoice_prefix:=p_payload->>'invoicePrefix';receipt_prefix:=p_payload->>'receiptPrefix';refund_prefix:=p_payload->>'refundPrefix';
 IF begin_day IS NULL OR end_day IS NULL OR today NOT BETWEEN begin_day AND end_day OR end_day-begin_day>366 OR (cutover IS NOT NULL AND (extract(day FROM cutover)<>1 OR cutover>today OR cutover<begin_day)) OR COALESCE(invoice_prefix,'') !~ '^[A-Za-z0-9][A-Za-z0-9-]{0,19}$' OR COALESCE(receipt_prefix,'') !~ '^[A-Za-z0-9][A-Za-z0-9-]{0,19}$' OR COALESCE(refund_prefix,'') !~ '^[A-Za-z0-9][A-Za-z0-9-]{0,19}$' OR lower(invoice_prefix)=lower(receipt_prefix) OR lower(invoice_prefix)=lower(refund_prefix) OR lower(receipt_prefix)=lower(refund_prefix) THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 INSERT INTO ledger.book(tenant_id,legal_entity_id,code,name,base_currency) VALUES(ctx.tenant_id,entity,'SCHOOL','School operating ledger','BDT') RETURNING book_id INTO book_value;
 cash_value:=gen_random_uuid();unapplied_value:=gen_random_uuid();ar_value:=gen_random_uuid();income_value:=gen_random_uuid();equity_value:=gen_random_uuid();
 INSERT INTO ledger.account(tenant_id,legal_entity_id,book_id,account_id,account_code,account_name,account_type,natural_balance,control_account)
 SELECT ctx.tenant_id,entity,book_value,x.id,x.code,x.name,x.kind,x.side,x.control FROM (VALUES(cash_value,'CASH','Cash on hand','asset','debit',false),(ar_value,'AR','Student receivables','asset','debit',true),(unapplied_value,'UNAPPLIED','Unapplied collections','liability','credit',true),(income_value,'FEES','School fee income','income','credit',false),(equity_value,'OPENING','Opening balance equity','equity','credit',true)) x(id,code,name,kind,side,control);
 INSERT INTO ledger.fiscal_period(tenant_id,legal_entity_id,book_id,period_code,starts_on,ends_on) VALUES(ctx.tenant_id,entity,book_value,'INITIAL-'||begin_day::text,begin_day,end_day);
 cfg:=jsonb_build_object('bookId',book_value,'cashAccountId',cash_value,'unappliedCashAccountId',unapplied_value,'receivableAccountId',ar_value);
 IF cutover IS NOT NULL THEN cfg:=cfg||jsonb_build_object('openingCutoverDate',cutover,'openingEquityAccountId',equity_value); END IF;
 INSERT INTO ledger.posting_rule_version(tenant_id,legal_entity_id,posting_rule_id,version,trigger_name,rule_document,effective_from,created_by) VALUES(ctx.tenant_id,entity,gen_random_uuid(),1,'basic.cash-counter',cfg,clock_timestamp(),ctx.account_id::text);
 INSERT INTO billing.document_sequence(tenant_id,legal_entity_id,document_type,prefix) VALUES(ctx.tenant_id,entity,'invoice',invoice_prefix),(ctx.tenant_id,entity,'receipt',receipt_prefix),(ctx.tenant_id,entity,'refund',refund_prefix);
 result:=jsonb_build_object('ok',true,'bookId',book_value,'replayed',false);
 INSERT INTO platform.operator_domain_command_receipt(tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id) VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,'school.basic.finance.bootstrap',p_key,hash_value,book_value,result,corr);
 INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata) VALUES(ctx.tenant_id,ctx.account_id,'school.basic.finance.bootstrap','ledger_book',book_value::text,corr::text,jsonb_build_object('campusId',ctx.campus_id,'legalEntityId',entity,'openingCutover',cutover));
 RETURN result;
 EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range THEN RETURN jsonb_build_object('ok',false,'reason','invalid');
 WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
END $fn$;
CREATE OR REPLACE FUNCTION platform.basic_staff(p_session uuid,p_action text,p_payload jsonb,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,platform,iam,tenancy,people,hr,billing,audit,pg_temp AS $fn$
DECLARE ctx record; entity uuid; today date; staff hr.staff_profile%ROWTYPE; sid uuid; aid uuid; person_value uuid; name_value text; number_value text; email_value text; join_day date; cmd text; digest_value text; prior platform.operator_domain_command_receipt%ROWTYPE; result jsonb; status_value text; old_status text; reason_value text; linked_count integer; name_row people.person_name%ROWTYPE; corr uuid:=gen_random_uuid();
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 IF (ctx.assurance_level<>'aal2' AND NOT (p_action IN('list','create') AND iam.is_native_school_owner_session(p_session))) OR NOT COALESCE((iam.evaluate_browser_permission(p_session,'school.basic.setup')->>'allowed')::boolean,false) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 SELECT c.legal_entity_id,(clock_timestamp() AT TIME ZONE c.time_zone)::date INTO entity,today FROM tenancy.campus c WHERE c.tenant_id=ctx.tenant_id AND c.campus_id=ctx.campus_id;
 IF entity IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 IF p_action='list' THEN
 RETURN jsonb_build_object('ok',true,'date',today,'staff',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',h.staff_id,'name',h.display_name,'number',h.staff_number,'email',h.work_email,'status',h.employment_status,'joinedOn',h.joined_on,'version',h.version,'linked',EXISTS(SELECT 1 FROM iam.person_link l WHERE l.tenant_id=h.tenant_id AND l.person_id::text=h.person_ref)) ORDER BY h.display_name) FROM hr.staff_profile h WHERE h.tenant_id=ctx.tenant_id AND h.campus_id=ctx.campus_id),'[]'),'identities',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',a.account_id,'email',a.email,'role',r.role_key) ORDER BY a.email) FROM iam.account a JOIN iam.membership m ON m.account_id=a.account_id JOIN iam.oidc_membership_binding b ON b.tenant_id=m.tenant_id AND b.membership_id=m.membership_id AND b.account_id=a.account_id AND b.campus_id=m.campus_id JOIN iam.oidc_membership_role_binding rb ON rb.tenant_id=b.tenant_id AND rb.binding_id=b.binding_id JOIN iam.role r ON r.tenant_id=rb.tenant_id AND r.role_id=rb.role_id WHERE m.tenant_id=ctx.tenant_id AND m.campus_id=ctx.campus_id AND m.status='active' AND b.status='active' AND a.disabled_at IS NULL AND a.email IS NOT NULL AND r.role_key IN('teacher','admissions','finance','cashier') AND (SELECT count(*) FROM iam.oidc_membership_role_binding x WHERE x.binding_id=b.binding_id)=1 AND NOT EXISTS(SELECT 1 FROM iam.person_link l WHERE l.tenant_id=ctx.tenant_id AND l.account_id=a.account_id)),'[]'));
 END IF;
 cmd:=CASE p_action WHEN 'create' THEN 'school.basic.staff.create' WHEN 'link' THEN 'school.basic.staff.link' WHEN 'update' THEN 'school.basic.staff.update' END;
 IF cmd IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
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
 INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata) VALUES(ctx.tenant_id,ctx.account_id,cmd,'staff',sid::text,corr::text,jsonb_build_object('campusId',ctx.campus_id,'accountId',aid,'previousStatus',old_status,'status',status_value,'reason',reason_value));
 RETURN result;
 EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
 WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow THEN RETURN jsonb_build_object('ok',false,'reason','invalid');
END $fn$;
CREATE OR REPLACE FUNCTION iam.school_native_invitation_admin(p_session uuid,p_action text,p_staff uuid,p_role text,p_digest text,p_invite uuid,p_delivery text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,iam,platform,hr,audit,pg_temp AS $fn$
DECLARE ctx record; staff hr.staff_profile%ROWTYPE; inv iam.school_native_invitation%ROWTYPE; result jsonb;
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND OR (ctx.assurance_level<>'aal2' AND NOT iam.is_native_school_owner_session(p_session)) OR NOT COALESCE((iam.evaluate_browser_permission(p_session,'school.basic.setup')->>'allowed')::boolean,false) THEN RETURN jsonb_build_object('ok',false); END IF;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 IF p_action='list' THEN
 RETURN jsonb_build_object('ok',true,'date',(SELECT (clock_timestamp() AT TIME ZONE c.time_zone)::date FROM tenancy.campus c WHERE c.tenant_id=ctx.tenant_id AND c.campus_id=ctx.campus_id),
 'staff',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',h.staff_id,'name',h.display_name,'email',h.work_email) ORDER BY h.display_name)
 FROM hr.staff_profile h WHERE h.tenant_id=ctx.tenant_id AND h.campus_id=ctx.campus_id AND h.employment_status='active'
 AND NOT EXISTS(SELECT 1 FROM iam.person_link l WHERE l.tenant_id=h.tenant_id AND l.person_id::text=h.person_ref)),'[]'),
 'invitations',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',i.invitation_id,'staffId',i.staff_id,'email',i.email,'role',i.role_key,
 'status',CASE WHEN i.status='pending' AND i.expires_at<=clock_timestamp() THEN 'expired' ELSE i.status END,'delivery',i.delivery,'expiresAt',i.expires_at) ORDER BY i.created_at DESC)
 FROM (SELECT * FROM iam.school_native_invitation WHERE tenant_id=ctx.tenant_id AND campus_id=ctx.campus_id ORDER BY created_at DESC LIMIT 200) i),'[]'));
 END IF;
 IF p_action='delivery' THEN
 IF p_delivery NOT IN('sent','failed') THEN RETURN jsonb_build_object('ok',false); END IF;
 UPDATE iam.school_native_invitation SET delivery=p_delivery WHERE invitation_id=p_invite AND tenant_id=ctx.tenant_id AND campus_id=ctx.campus_id AND status='pending' AND delivery='pending';
 RETURN jsonb_build_object('ok',FOUND);
 END IF;
 IF p_action='revoke' THEN
 UPDATE iam.school_native_invitation SET status='revoked',mfa_envelope=NULL WHERE invitation_id=p_invite AND tenant_id=ctx.tenant_id AND campus_id=ctx.campus_id AND status='pending';
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false); END IF;
 INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata)
 VALUES(ctx.tenant_id,ctx.account_id,'school.invitation.revoke','invitation',p_invite::text,gen_random_uuid()::text,'{}');
 RETURN jsonb_build_object('ok',true);
 END IF;
 IF p_action<>'issue' OR p_role NOT IN('teacher','admissions','finance','cashier') OR p_digest IS NULL OR p_digest !~ '^[0-9a-f]{64}$' THEN RETURN jsonb_build_object('ok',false); END IF;
 IF ctx.assurance_level<>'aal2' AND EXISTS(SELECT 1 FROM iam.role r JOIN iam.role_permission rp USING(tenant_id,role_id) JOIN iam.permission p USING(permission_key) WHERE r.tenant_id=ctx.tenant_id AND r.role_key=p_role AND p.required_assurance='aal2') THEN RETURN jsonb_build_object('ok',false); END IF;
 SELECT * INTO staff FROM hr.staff_profile h WHERE h.tenant_id=ctx.tenant_id AND h.campus_id=ctx.campus_id AND h.staff_id=p_staff AND h.employment_status='active' FOR UPDATE;
 IF NOT FOUND OR staff.work_email IS NULL OR EXISTS(SELECT 1 FROM iam.person_link l WHERE l.tenant_id=ctx.tenant_id AND l.person_id::text=staff.person_ref) THEN RETURN jsonb_build_object('ok',false); END IF;
 IF EXISTS(SELECT 1 FROM iam.school_native_invitation i WHERE i.tenant_id=ctx.tenant_id AND i.staff_id=p_staff AND i.status='pending' AND i.created_at>clock_timestamp()-interval '2 minutes') THEN RETURN jsonb_build_object('ok',false); END IF;
 UPDATE iam.school_native_invitation SET status='revoked',mfa_envelope=NULL WHERE tenant_id=ctx.tenant_id AND staff_id=p_staff AND status='pending';
 INSERT INTO iam.school_native_invitation(tenant_id,campus_id,staff_id,email,role_key,token_digest,issued_by,expires_at)
 VALUES(ctx.tenant_id,ctx.campus_id,p_staff,lower(staff.work_email::text),p_role,p_digest,ctx.account_id,clock_timestamp()+interval '7 days') RETURNING * INTO inv;
 INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata)
 VALUES(ctx.tenant_id,ctx.account_id,'school.invitation.issue','invitation',inv.invitation_id::text,gen_random_uuid()::text,jsonb_build_object('role',p_role,'staffId',p_staff));
 RETURN jsonb_build_object('ok',true,'id',inv.invitation_id,'email',inv.email);
END $fn$;
CREATE OR REPLACE FUNCTION iam.school_native_invitation_accept(p_digest text,p_hash text,p_envelope text,p_counter bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,iam,platform,hr,people,pg_temp AS $fn$
DECLARE inv iam.school_native_invitation%ROWTYPE; staff hr.staff_profile%ROWTYPE; cred iam.school_native_credential%ROWTYPE;
 aid uuid; mid uuid:=gen_random_uuid(); rid uuid; bid uuid:=gen_random_uuid(); new_role boolean;
BEGIN
 IF p_hash IS NULL OR p_hash !~ '^scrypt:32768:8:3:[0-9a-f]{32}:[0-9a-f]{64}$' OR (p_envelope IS NULL) <> (p_counter IS NULL) OR (p_counter IS NOT NULL AND abs(p_counter-floor(extract(epoch from clock_timestamp())/30))>1) THEN RETURN false; END IF;
 SELECT * INTO inv FROM iam.school_native_invitation WHERE token_digest=p_digest AND status='pending' AND expires_at>clock_timestamp();
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('school-native:'||inv.email,0));
 -- Use the same lock order as issuance: staff then invitation.
 PERFORM set_config('app.tenant_id',inv.tenant_id::text,true);
 SELECT * INTO staff FROM hr.staff_profile h WHERE h.tenant_id=inv.tenant_id AND h.campus_id=inv.campus_id AND h.staff_id=inv.staff_id AND h.employment_status='active' FOR UPDATE;
 IF NOT FOUND OR lower(staff.work_email::text)<>inv.email OR EXISTS(SELECT 1 FROM iam.person_link l WHERE l.tenant_id=inv.tenant_id AND l.person_id::text=staff.person_ref) THEN RETURN false; END IF;
 SELECT * INTO inv FROM iam.school_native_invitation WHERE token_digest=p_digest AND status='pending' AND expires_at>clock_timestamp() FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM platform.tenant WHERE tenant_id=inv.tenant_id AND provisioning_status='active') THEN RETURN false; END IF;
 SELECT * INTO cred FROM iam.school_native_credential WHERE email=inv.email FOR UPDATE;
 IF FOUND THEN
  aid:=cred.account_id;
  IF cred.password_hash<>p_hash OR cred.mfa_envelope IS DISTINCT FROM p_envelope OR (p_envelope IS NOT NULL AND cred.last_mfa_counter>=p_counter) OR EXISTS(SELECT 1 FROM iam.account WHERE account_id=aid AND disabled_at IS NOT NULL)
  OR EXISTS(SELECT 1 FROM iam.membership WHERE tenant_id=inv.tenant_id AND account_id=aid) THEN RETURN false; END IF;
  UPDATE iam.school_native_credential SET last_mfa_counter=p_counter,attempt_count=0,attempt_window=clock_timestamp() WHERE account_id=aid;
 ELSE
  IF (p_envelope IS NOT NULL AND inv.mfa_envelope IS DISTINCT FROM p_envelope) OR EXISTS(SELECT 1 FROM iam.account WHERE lower(email::text)=inv.email) THEN RETURN false; END IF;
  aid:=gen_random_uuid();
  INSERT INTO iam.account(account_id,provider,provider_subject,email,assurance_level) VALUES(aid,'urn:ozzyl:school:identity',aid::text,inv.email,CASE WHEN p_envelope IS NULL THEN 'aal1' ELSE 'aal2' END);
  INSERT INTO iam.school_native_credential(account_id,email,owner_name,password_hash,mfa_envelope,last_mfa_counter) VALUES(aid,inv.email,left(staff.display_name,160),p_hash,p_envelope,p_counter);
 END IF;
 INSERT INTO iam.role(tenant_id,role_key,display_name,system_role) VALUES(inv.tenant_id,inv.role_key,initcap(inv.role_key),true)
 ON CONFLICT(tenant_id,role_key) DO NOTHING RETURNING role_id INTO rid;
 new_role:=FOUND;
 IF NOT new_role THEN SELECT role_id INTO rid FROM iam.role WHERE tenant_id=inv.tenant_id AND role_key=inv.role_key; END IF;
 IF EXISTS(SELECT 1 FROM iam.role_permission rp WHERE rp.tenant_id=inv.tenant_id AND rp.role_id=rid AND rp.permission_key NOT IN('sis.office.register','attendance.take','attendance.daily.approve','academics.exam.manage','academics.exam.approve','academics.exam.question.write','academics.marks.write','academics.marks.approve','billing.fee.write','billing.invoice.write','billing.invoice.post','billing.account.write','billing.opening-balance.write','billing.payment.verify','billing.allocation.write','cashier.session.open','cashier.session.close','billing.refund.request','billing.refund.approve','billing.refund.settle','billing.expense.write','billing.expense.approve','hr.attendance.manage','hr.attendance.correct','hr.salary.write','hr.salary.approve')) THEN RAISE EXCEPTION 'INVITATION_ROLE_NOT_DELEGABLE'; END IF;
 IF inv.role_key='cashier' AND EXISTS(SELECT 1 FROM iam.role_permission rp WHERE rp.tenant_id=inv.tenant_id AND rp.role_id=rid AND rp.permission_key NOT IN('billing.payment.verify','billing.allocation.write','cashier.session.open','cashier.session.close','billing.refund.request')) THEN RAISE EXCEPTION 'CASHIER_ROLE_NOT_DELEGABLE'; END IF;
 IF new_role THEN
 INSERT INTO iam.role_permission(tenant_id,role_id,permission_key)
 SELECT inv.tenant_id,rid,p.permission_key FROM iam.permission p WHERE p.permission_key=ANY(CASE inv.role_key
 WHEN 'cashier' THEN ARRAY['billing.payment.verify','billing.allocation.write','cashier.session.open','cashier.session.close']
 WHEN 'teacher' THEN ARRAY['attendance.take','academics.exam.question.write','academics.marks.write']
 WHEN 'admissions' THEN ARRAY['sis.office.register','academics.exam.manage']
 ELSE ARRAY['billing.fee.write','billing.invoice.write','billing.account.write','billing.payment.verify','billing.allocation.write','cashier.session.open','cashier.session.close','billing.refund.request','billing.expense.write','hr.salary.write'] END);
 END IF;
 INSERT INTO iam.membership(tenant_id,membership_id,account_id,campus_id,status) VALUES(inv.tenant_id,mid,aid,inv.campus_id,'active');
 INSERT INTO iam.membership_role(tenant_id,membership_id,role_id) VALUES(inv.tenant_id,mid,rid);
 INSERT INTO iam.oidc_membership_binding(binding_id,provider_issuer,provider_subject,account_id,tenant_id,membership_id,campus_id)
 VALUES(bid,'urn:ozzyl:school:identity',aid::text,aid,inv.tenant_id,mid,inv.campus_id);
 INSERT INTO iam.oidc_membership_role_binding(tenant_id,binding_id,role_id) VALUES(inv.tenant_id,bid,rid);
 INSERT INTO iam.person_link(tenant_id,account_id,person_id) VALUES(inv.tenant_id,aid,staff.person_ref::uuid);
 UPDATE iam.school_native_invitation SET status='accepted',mfa_envelope=NULL WHERE invitation_id=inv.invitation_id;
 INSERT INTO iam.school_native_event(account_id,tenant_id,event_key) VALUES(aid,inv.tenant_id,'staff-invitation-accepted');
 RETURN true;
END $fn$;
CREATE OR REPLACE FUNCTION platform.basic_school_branding(p_session uuid,p_action text,p_payload jsonb,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,platform,iam,tenancy,integration_core,audit,pg_temp AS $fn$
DECLARE ctx record; school text; campus_name text; cfg jsonb; brand jsonb; revision bigint; old_logo uuid; new_logo uuid; logo_bytes bytea; logo_sha text; can_edit boolean; perm text; allowed boolean:=false; corr uuid:=gen_random_uuid(); digest_value text; prior platform.operator_domain_command_receipt%ROWTYPE; result jsonb; f text; value text;
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 SELECT t.display_name,c.name INTO school,campus_name FROM platform.tenant t JOIN tenancy.campus c USING(tenant_id) WHERE t.tenant_id=ctx.tenant_id AND c.campus_id=ctx.campus_id AND t.provisioning_status='active';
 IF school IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 can_edit:=(ctx.assurance_level='aal2' OR iam.is_native_school_owner_session(p_session)) AND COALESCE((iam.evaluate_browser_permission(p_session,'school.basic.setup')->>'allowed')::boolean,false);
 allowed:=can_edit;
 FOREACH perm IN ARRAY ARRAY['sis.office.register','attendance.take','attendance.daily.approve','academics.exam.manage','academics.exam.approve','academics.exam.question.write','academics.marks.write','academics.marks.approve','billing.payment.verify','billing.fee.write','billing.invoice.write','billing.invoice.post'] LOOP
   IF NOT allowed THEN allowed:=COALESCE((iam.evaluate_browser_permission(p_session,perm)->>'allowed')::boolean,false); END IF;
 END LOOP;
 IF NOT allowed OR (p_action<>'list' AND NOT can_edit) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 IF p_action<>'list' THEN
   IF p_action<>'save' OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|school-basic-setup',0));
   digest_value:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
   SELECT * INTO prior FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=ctx.tenant_id AND r.membership_id=ctx.membership_id AND r.campus_id=ctx.campus_id AND r.command_type='school.basic.branding' AND r.idempotency_key=p_key;
   IF FOUND THEN IF prior.request_hash<>digest_value THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF; RETURN prior.response_body||jsonb_build_object('replayed',true); END IF;
 END IF;
 SELECT e.configuration INTO cfg FROM tenancy.entitlement e WHERE e.tenant_id=ctx.tenant_id AND e.entitlement_key='basic-v1:'||ctx.campus_id::text AND e.enabled;
 brand:=COALESCE(cfg->'printBranding','{}'::jsonb);revision:=COALESCE((brand->>'revision')::bigint,0);
 old_logo:=NULLIF(brand->>'logoId','')::uuid;
 IF p_action='list' THEN
   IF old_logo IS NOT NULL THEN
      SELECT i.jpeg_bytes,i.content_sha256 INTO logo_bytes,logo_sha FROM integration_core.basic_private_image i JOIN integration_core.document_object d USING(tenant_id,document_id) WHERE i.tenant_id=ctx.tenant_id AND i.document_id=old_logo AND d.object_key='postgres:basic-school-logo:'||ctx.campus_id::text||':'||old_logo::text;
      IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','unavailable'); END IF;
   END IF;
   RETURN jsonb_build_object('ok',true,'school',school,'campus',campus_name,'canEdit',can_edit,'revision',revision,'address',COALESCE(brand->>'address',''),'phone',COALESCE(brand->>'phone',''),'email',COALESCE(brand->>'email',''),'schoolCode',COALESCE(brand->>'schoolCode',''),'motto',COALESCE(brand->>'motto',''),'palette',COALESCE(brand->>'palette','navy'),'inkSaver',COALESCE((brand->>'inkSaver')::boolean,false),'logoId',old_logo,'logoJpeg',CASE WHEN logo_bytes IS NOT NULL THEN encode(logo_bytes,'base64') END,'logoSha256',logo_sha);
 END IF;
 IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>9 OR NOT(p_payload ?& ARRAY['revision','address','phone','email','schoolCode','motto','palette','inkSaver','logo']) OR COALESCE(p_payload->>'revision','') !~ '^[0-9]{1,12}$' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 IF (p_payload->>'revision')::bigint<>revision THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 FOREACH f IN ARRAY ARRAY['address','phone','email','schoolCode','motto'] LOOP
   value:=p_payload->>f;
   IF jsonb_typeof(p_payload->f) IS DISTINCT FROM 'string' OR length(value)>(CASE f WHEN 'address' THEN 240 WHEN 'motto' THEN 100 WHEN 'email' THEN 120 WHEN 'phone' THEN 40 ELSE 40 END) OR value ~ '[[:cntrl:]]' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 END LOOP;
 IF COALESCE(p_payload->>'palette','') NOT IN('navy','green','maroon','slate') OR jsonb_typeof(p_payload->'inkSaver') IS DISTINCT FROM 'boolean' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 IF p_payload->>'email'<>'' AND p_payload->>'email' !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 new_logo:=old_logo;
 IF jsonb_typeof(p_payload->'logo')='null' THEN new_logo:=NULL;
 ELSIF jsonb_typeof(p_payload->'logo')='string' THEN
   IF p_payload->>'logo'<>'keep' THEN
    IF length(p_payload->>'logo') NOT BETWEEN 24 AND 273068 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
    logo_bytes:=decode(p_payload->>'logo','base64');
    IF octet_length(logo_bytes) NOT BETWEEN 16 AND 204800 OR substring(logo_bytes from 1 for 3)<>decode('ffd8ff','hex') OR substring(logo_bytes from octet_length(logo_bytes)-1 for 2)<>decode('ffd9','hex') THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
    new_logo:=gen_random_uuid();
    INSERT INTO integration_core.document_object(tenant_id,document_id,object_key,content_type,scan_status) VALUES(ctx.tenant_id,new_logo,'postgres:basic-school-logo:'||ctx.campus_id::text||':'||new_logo::text,'image/jpeg','pending');
    INSERT INTO integration_core.basic_private_image(tenant_id,document_id,jpeg_bytes,content_sha256) VALUES(ctx.tenant_id,new_logo,logo_bytes,encode(public.digest(logo_bytes,'sha256'),'hex'));
   END IF;
 ELSE RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 brand:=(p_payload-'logo'-'revision')||jsonb_build_object('logoId',new_logo,'revision',revision+1);
 INSERT INTO tenancy.entitlement(tenant_id,entitlement_key,enabled,configuration) VALUES(ctx.tenant_id,'basic-v1:'||ctx.campus_id::text,true,jsonb_build_object('printBranding',brand))
 ON CONFLICT(tenant_id,entitlement_key) DO UPDATE SET enabled=true,configuration=tenancy.entitlement.configuration||EXCLUDED.configuration,updated_at=clock_timestamp();
 IF old_logo IS NOT NULL AND old_logo IS DISTINCT FROM new_logo THEN
  DELETE FROM integration_core.basic_private_image i USING integration_core.document_object d WHERE i.tenant_id=ctx.tenant_id AND i.document_id=old_logo AND d.tenant_id=i.tenant_id AND d.document_id=i.document_id AND d.object_key='postgres:basic-school-logo:'||ctx.campus_id::text||':'||old_logo::text;
 END IF;
 result:=jsonb_build_object('ok',true,'revision',revision+1,'logoId',new_logo,'replayed',false);
 INSERT INTO platform.operator_domain_command_receipt(tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id) VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,'school.basic.branding',p_key,digest_value,ctx.campus_id,result,corr);
 INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata) VALUES(ctx.tenant_id,ctx.account_id,'school.basic.branding','campus',ctx.campus_id::text,corr::text,jsonb_build_object('revision',revision+1,'logoId',new_logo,'previousLogoId',old_logo));
 RETURN result;
 EXCEPTION WHEN invalid_text_representation OR invalid_parameter_value OR numeric_value_out_of_range THEN RETURN jsonb_build_object('ok',false,'reason','invalid');
 WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
END $fn$;
INSERT INTO platform.schema_migration(migration_id,stream_id,description) VALUES('202612030005_AUTH-13_native_owner_cashier_access','AUTH-13','Verified native owner ordinary setup and dedicated cashier role') ON CONFLICT(migration_id) DO NOTHING;
