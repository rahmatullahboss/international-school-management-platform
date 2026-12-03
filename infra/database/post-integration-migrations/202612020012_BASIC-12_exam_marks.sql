-- BASIC-12: raw examination marks in canonical gradebook. No new result table.
INSERT INTO iam.permission(permission_key,description,required_assurance) VALUES('academics.marks.write','Enter assigned exam marks','aal1'),('academics.marks.approve','Prepare and independently finalize examination marks','aal2') ON CONFLICT DO NOTHING;
ALTER TABLE platform.operator_domain_command_receipt DROP CONSTRAINT operator_domain_command_receipt_command_type_check;
ALTER TABLE platform.operator_domain_command_receipt ADD CONSTRAINT operator_domain_command_receipt_command_type_check CHECK(command_type IN (
 'admissions.application.review.record','admissions.application.offer.issue','admissions.application.offer.accept','admissions.application.applicant.convert',
 'finance.bank-line.reconcile','support.break-glass.request','sis.office.student.register','sis.office.student.correct',
 'finance.cash.collect','finance.cash.open','finance.cash.close','finance.cash.reverse.request','finance.cash.reverse.approve','finance.cash.reverse.settle',
 'finance.fee.item','finance.fee.schedule','finance.fee.generate','finance.fee.post','finance.fee.opening',
 'attendance.daily.save','attendance.daily.submit','attendance.daily.correct.request','attendance.daily.correct.approve','sis.office.student.photo',
 'academics.exam.create','academics.exam.subject','academics.exam.publish','academics.exam.question.save','academics.exam.question.finalize',
 'school.basic.profile','school.basic.year','school.basic.term','school.basic.curriculum','school.basic.program','school.basic.course','school.basic.section','school.basic.placement','school.basic.teacher','school.basic.policy','school.basic.policy.select','school.basic.permission','school.basic.branding','school.basic.finance.bootstrap','school.basic.staff.create','school.basic.staff.link','academics.marks.prepare','academics.marks.save','academics.marks.finalize'
));
ALTER TABLE academics.basic_exam ADD COLUMN reporting_period_id uuid, ADD FOREIGN KEY(tenant_id,reporting_period_id) REFERENCES records.reporting_period(tenant_id,reporting_period_id);
ALTER TABLE academics.basic_exam_subject ADD COLUMN assessment_id uuid, ADD FOREIGN KEY(tenant_id,assessment_id) REFERENCES gradebook.assessment(tenant_id,assessment_id), ADD UNIQUE(tenant_id,assessment_id);
CREATE FUNCTION platform.basic_exam_marks(p_session uuid,p_action text,p_payload jsonb,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,platform,iam,academics,gradebook,records,hr,people,tenancy,audit,pg_temp AS $fn$
DECLARE ctx record; staff_value uuid; can_write boolean; can_approve boolean; today date; zone text; e academics.basic_exam%ROWTYPE; sec academics.class_section%ROWTYPE; sub academics.basic_exam_subject%ROWTYPE; assessment gradebook.assessment%ROWTYPE; exam_value uuid; subject_value uuid; period_value uuid; policy_value uuid; category_value uuid; assessment_value uuid; cmd text; digest_value text; prev platform.operator_domain_command_receipt%ROWTYPE; corr uuid:=gen_random_uuid(); result jsonb; final boolean; n integer; line jsonb; marks numeric; student_value uuid; count_value integer; latest date; earliest date;
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive');END IF;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 SELECT time_zone INTO zone FROM tenancy.campus WHERE tenant_id=ctx.tenant_id AND campus_id=ctx.campus_id;IF zone IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 today:=(clock_timestamp() AT TIME ZONE zone)::date;
 can_approve:=ctx.assurance_level='aal2' AND COALESCE((iam.evaluate_browser_permission(p_session,'academics.marks.approve')->>'allowed')::boolean,false);
 can_write:=COALESCE((iam.evaluate_browser_permission(p_session,'academics.marks.write')->>'allowed')::boolean,false);
 IF can_write THEN SELECT h.staff_id INTO staff_value FROM iam.person_link l JOIN hr.staff_profile h ON h.tenant_id=l.tenant_id AND h.person_ref=l.person_id::text JOIN people.person p ON p.tenant_id=l.tenant_id AND p.person_id=l.person_id WHERE l.tenant_id=ctx.tenant_id AND l.account_id=ctx.account_id AND h.campus_id=ctx.campus_id AND h.employment_status='active' AND p.status='active';END IF;
 can_write:=can_write AND staff_value IS NOT NULL;
 IF NOT(can_write OR can_approve) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied');END IF;
 IF p_action='list' THEN RETURN jsonb_build_object('ok',true,'canApprove',can_approve,'exams',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',x.exam_id,'title',x.title,'section',x.section_title,'prepared',x.reporting_period_id IS NOT NULL) ORDER BY x.title) FROM (SELECT ex.exam_id,ex.title,s.section_title,ex.reporting_period_id FROM academics.basic_exam ex JOIN academics.class_section s USING(tenant_id,section_id) WHERE ex.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND ex.state='published' AND (can_approve OR EXISTS(SELECT 1 FROM academics.basic_exam_subject b JOIN academics.staff_assignment a ON a.tenant_id=b.tenant_id AND a.section_id=ex.section_id AND a.staff_profile_id=b.teacher_staff_id WHERE b.tenant_id=ex.tenant_id AND b.exam_id=ex.exam_id AND b.teacher_staff_id=staff_value AND a.assignment_role IN('teacher','co-teacher') AND a.effective_from<=today AND (a.effective_to IS NULL OR a.effective_to>=today))) ORDER BY ex.created_at DESC LIMIT 100) x),'[]'));END IF;
 exam_value:=(p_payload->>'examId')::uuid;
 SELECT x.* INTO e FROM academics.basic_exam x JOIN academics.class_section s USING(tenant_id,section_id) WHERE x.tenant_id=ctx.tenant_id AND x.exam_id=exam_value AND s.campus_id=ctx.campus_id AND x.state='published' FOR UPDATE OF x;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 SELECT * INTO sec FROM academics.class_section WHERE tenant_id=ctx.tenant_id AND section_id=e.section_id;
 IF NOT(can_approve OR EXISTS(SELECT 1 FROM academics.basic_exam_subject b JOIN academics.staff_assignment a ON a.tenant_id=b.tenant_id AND a.section_id=e.section_id AND a.staff_profile_id=b.teacher_staff_id WHERE b.tenant_id=e.tenant_id AND b.exam_id=e.exam_id AND b.teacher_staff_id=staff_value AND a.assignment_role IN('teacher','co-teacher') AND a.effective_from<=today AND (a.effective_to IS NULL OR a.effective_to>=today))) THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 final:=EXISTS(SELECT 1 FROM gradebook.gradebook_lock l WHERE l.tenant_id=ctx.tenant_id AND l.section_id=e.section_id AND l.reporting_period_id=e.reporting_period_id AND l.lock_state='locked');
 IF p_action='detail' THEN RETURN jsonb_build_object('ok',true,'examId',exam_value,'title',e.title,'section',sec.section_title,'prepared',e.reporting_period_id IS NOT NULL,'version',e.version,'final',final,'canApprove',can_approve,
 'subjects',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',b.subject_id,'name',c.course_title,'maxMarks',b.max_marks,'version',COALESCE(a.version,0),'canWrite',b.teacher_staff_id=staff_value AND can_write AND b.exam_date<=today,'rows',COALESCE((SELECT jsonb_agg(jsonb_build_object('studentId',x.student_profile_id,'name',x.student_name,'roll',x.roll,'number',x.student_number,'score',r.raw_score,'state',r.result_state) ORDER BY x.roll) FROM academics.basic_exam_candidate x LEFT JOIN gradebook.assessment_result r ON r.tenant_id=x.tenant_id AND r.assessment_id=b.assessment_id AND r.student_profile_id=x.student_profile_id WHERE x.tenant_id=b.tenant_id AND x.exam_id=b.exam_id),'[]')) ORDER BY b.exam_date,b.starts_at) FROM academics.basic_exam_subject b JOIN academics.course_version c USING(tenant_id,course_version_id) LEFT JOIN gradebook.assessment a ON a.tenant_id=b.tenant_id AND a.assessment_id=b.assessment_id WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=exam_value AND (can_approve OR b.teacher_staff_id=staff_value)),'[]'));END IF;
 cmd:=CASE p_action WHEN 'prepare' THEN 'academics.marks.prepare' WHEN 'save' THEN 'academics.marks.save' WHEN 'finalize' THEN 'academics.marks.finalize' END;
 IF cmd IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 IF (p_action IN('prepare','finalize') AND NOT can_approve) OR (p_action='save' AND NOT can_write) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied');END IF;
 digest_value:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
 SELECT * INTO prev FROM platform.operator_domain_command_receipt WHERE tenant_id=ctx.tenant_id AND membership_id=ctx.membership_id AND campus_id=ctx.campus_id AND command_type=cmd AND idempotency_key=p_key;
 IF FOUND THEN IF prev.request_hash<>digest_value THEN RETURN jsonb_build_object('ok',false,'reason','conflict');END IF;RETURN prev.response_body||jsonb_build_object('replayed',true);END IF;
 IF final THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict');END IF;
 IF p_action='prepare' THEN
 IF e.reporting_period_id IS NOT NULL THEN RETURN jsonb_build_object('ok',false,'reason','conflict');END IF;
 SELECT min(exam_date),max(exam_date) INTO earliest,latest FROM academics.basic_exam_subject WHERE tenant_id=ctx.tenant_id AND exam_id=exam_value;
 IF earliest IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','incomplete');END IF;
 INSERT INTO records.reporting_period(tenant_id,academic_year_id,term_id,period_code,period_name,starts_on,ends_on) VALUES(ctx.tenant_id,sec.academic_year_id,sec.term_id,'BASIC-EXAM-'||exam_value::text,e.title,earliest,latest) RETURNING reporting_period_id INTO period_value;
 INSERT INTO gradebook.grading_policy_version(tenant_id,policy_key,version_label,calculation_mode,missing_score_treatment,rounding_decimals,publication_state) VALUES(ctx.tenant_id,'basic-raw-'||exam_value::text,'1','traditional','exclude',2,'draft') RETURNING policy_version_id INTO policy_value;
 INSERT INTO gradebook.assessment_category(tenant_id,policy_version_id,category_code,category_label,weight_percent) VALUES(ctx.tenant_id,policy_value,'EXAM','Exam raw marks',100) RETURNING category_id INTO category_value;
 UPDATE gradebook.grading_policy_version SET publication_state='published' WHERE tenant_id=ctx.tenant_id AND policy_version_id=policy_value;
 FOR sub IN SELECT * FROM academics.basic_exam_subject WHERE tenant_id=ctx.tenant_id AND exam_id=exam_value LOOP
 INSERT INTO gradebook.assessment(tenant_id,section_id,reporting_period_id,policy_version_id,category_id,assessment_title,maximum_points,due_at,assessment_state) VALUES(ctx.tenant_id,e.section_id,period_value,policy_value,category_value,e.title||' · '||(SELECT course_title FROM academics.course_version WHERE tenant_id=ctx.tenant_id AND course_version_id=sub.course_version_id),sub.max_marks,(sub.exam_date+sub.ends_at) AT TIME ZONE zone,'published') RETURNING assessment_id INTO assessment_value;
 UPDATE academics.basic_exam_subject SET assessment_id=assessment_value WHERE tenant_id=ctx.tenant_id AND subject_id=sub.subject_id;
 END LOOP;
 UPDATE academics.basic_exam SET reporting_period_id=period_value WHERE tenant_id=ctx.tenant_id AND exam_id=exam_value;
 ELSIF p_action='save' THEN
 subject_value:=(p_payload->>'subjectId')::uuid;
 SELECT * INTO sub FROM academics.basic_exam_subject WHERE tenant_id=ctx.tenant_id AND exam_id=exam_value AND subject_id=subject_value AND teacher_staff_id=staff_value AND exam_date<=today;
 IF NOT FOUND OR sub.assessment_id IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 SELECT * INTO assessment FROM gradebook.assessment WHERE tenant_id=ctx.tenant_id AND assessment_id=sub.assessment_id FOR UPDATE;
 IF assessment.assessment_state<>'published' OR (p_payload->>'version')::bigint IS DISTINCT FROM assessment.version THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict');END IF;
 IF jsonb_typeof(p_payload->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p_payload->'lines') NOT BETWEEN 1 AND 500 OR (SELECT count(DISTINCT v->>'studentId') FROM jsonb_array_elements(p_payload->'lines') v)<>jsonb_array_length(p_payload->'lines') THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 FOR line IN SELECT value FROM jsonb_array_elements(p_payload->'lines') LOOP
 student_value:=(line->>'studentId')::uuid;
 IF NOT EXISTS(SELECT 1 FROM academics.basic_exam_candidate x WHERE x.tenant_id=ctx.tenant_id AND x.exam_id=exam_value AND x.student_profile_id=student_value) THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 IF line->>'state'='absent' AND jsonb_typeof(line->'score')='null' THEN NULL;
 ELSIF line->>'state'='scored' AND COALESCE(line->>'score','') ~ '^[0-9]{1,4}(\.[0-9]{1,2})?$' AND (line->>'score')::numeric BETWEEN 0 AND sub.max_marks THEN NULL;
 ELSE RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 END LOOP;
 FOR line IN SELECT value FROM jsonb_array_elements(p_payload->'lines') LOOP
 INSERT INTO gradebook.assessment_result(tenant_id,assessment_id,student_profile_id,result_state,raw_score,comment,entered_by) VALUES(ctx.tenant_id,sub.assessment_id,(line->>'studentId')::uuid,CASE WHEN line->>'state'='absent' THEN 'missing' ELSE 'scored' END,(line->>'score')::numeric,CASE WHEN line->>'state'='absent' THEN 'Absent in examination' END,ctx.account_id)
 ON CONFLICT(tenant_id,assessment_id,student_profile_id) DO UPDATE SET result_state=EXCLUDED.result_state,raw_score=EXCLUDED.raw_score,comment=EXCLUDED.comment,entered_by=EXCLUDED.entered_by,entered_at=clock_timestamp(),version=gradebook.assessment_result.version+1;
 END LOOP;
 UPDATE gradebook.assessment SET version=version+1 WHERE tenant_id=ctx.tenant_id AND assessment_id=sub.assessment_id;
 ELSE
 IF (p_payload->>'version')::bigint IS DISTINCT FROM e.version THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict');END IF;
 IF e.reporting_period_id IS NULL OR EXISTS(SELECT 1 FROM academics.basic_exam_subject b CROSS JOIN academics.basic_exam_candidate x LEFT JOIN gradebook.assessment_result r ON r.tenant_id=b.tenant_id AND r.assessment_id=b.assessment_id AND r.student_profile_id=x.student_profile_id WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=exam_value AND x.tenant_id=b.tenant_id AND x.exam_id=b.exam_id AND (r.assessment_result_id IS NULL OR b.exam_date>today)) THEN RETURN jsonb_build_object('ok',false,'reason','incomplete');END IF;
 IF EXISTS(SELECT 1 FROM gradebook.assessment_result r JOIN academics.basic_exam_subject b ON b.tenant_id=r.tenant_id AND b.assessment_id=r.assessment_id WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=exam_value AND r.entered_by=ctx.account_id) THEN RETURN jsonb_build_object('ok',false,'reason','independent-approval-required');END IF;
 INSERT INTO gradebook.gradebook_lock(tenant_id,section_id,reporting_period_id,lock_state,locked_by,locked_at) VALUES(ctx.tenant_id,e.section_id,e.reporting_period_id,'locked',ctx.account_id,clock_timestamp());
 UPDATE gradebook.assessment SET assessment_state='closed',moderated_by=ctx.account_id,moderated_at=clock_timestamp() WHERE tenant_id=ctx.tenant_id AND reporting_period_id=e.reporting_period_id AND section_id=e.section_id;
 UPDATE records.reporting_period SET period_state='closed',version=version+1 WHERE tenant_id=ctx.tenant_id AND reporting_period_id=e.reporting_period_id;
 END IF;
 UPDATE academics.basic_exam SET version=version+1 WHERE tenant_id=ctx.tenant_id AND exam_id=exam_value;
 result:=jsonb_build_object('ok',true,'examId',exam_value,'replayed',false);
 INSERT INTO platform.operator_domain_command_receipt(tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id) VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,cmd,p_key,digest_value,exam_value,result,corr);
 INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata) VALUES(ctx.tenant_id,ctx.account_id,cmd,'exam',exam_value::text,corr::text,jsonb_build_object('subjectId',subject_value));
 RETURN result;
 EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range THEN RETURN jsonb_build_object('ok',false,'reason','invalid');
 WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
END $fn$;
REVOKE ALL ON FUNCTION platform.basic_exam_marks(uuid,text,jsonb,text) FROM PUBLIC,app_runtime;
GRANT EXECUTE ON FUNCTION platform.basic_exam_marks(uuid,text,jsonb,text) TO app_production_runtime;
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

  IF executable_security_definer_count <> 31 THEN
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
CREATE OR REPLACE FUNCTION platform.basic_school_setup(p_session uuid,p_action text,p_payload jsonb,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,platform,iam,tenancy,academics,student_lifecycle,attendance,hr,ledger,billing,audit,pg_temp AS $fn$
DECLARE ctx record; can_setup boolean; can_roles boolean; campus_count integer; zone text; entity uuid; today date; school_name text; campus_name text; current_config jsonb;
 allowed_permissions text[]:=ARRAY['sis.office.register','attendance.take','attendance.daily.approve','academics.exam.manage','academics.exam.approve','academics.exam.question.write','academics.marks.write','academics.marks.approve','billing.fee.write','billing.invoice.write','billing.invoice.post','billing.account.write','billing.opening-balance.write','billing.payment.verify','billing.allocation.write','cashier.session.open','cashier.session.close','billing.refund.request','billing.refund.approve','billing.refund.settle'];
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
CREATE OR REPLACE FUNCTION platform.basic_school_branding(p_session uuid,p_action text,p_payload jsonb,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,platform,iam,tenancy,integration_core,audit,pg_temp AS $fn$
DECLARE ctx record; school text; campus_name text; cfg jsonb; brand jsonb; revision bigint; old_logo uuid; new_logo uuid; logo_bytes bytea; logo_sha text; can_edit boolean; perm text; allowed boolean:=false; corr uuid:=gen_random_uuid(); digest_value text; prior platform.operator_domain_command_receipt%ROWTYPE; result jsonb; f text; value text;
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 SELECT t.display_name,c.name INTO school,campus_name FROM platform.tenant t JOIN tenancy.campus c USING(tenant_id) WHERE t.tenant_id=ctx.tenant_id AND c.campus_id=ctx.campus_id AND t.provisioning_status='active';
 IF school IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 can_edit:=ctx.assurance_level='aal2' AND COALESCE((iam.evaluate_browser_permission(p_session,'school.basic.setup')->>'allowed')::boolean,false);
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
REVOKE ALL ON FUNCTION platform.basic_school_branding(uuid,text,jsonb,text) FROM PUBLIC,app_runtime;
GRANT EXECUTE ON FUNCTION platform.basic_school_branding(uuid,text,jsonb,text) TO app_production_runtime;
INSERT INTO platform.schema_migration(migration_id,stream_id,description) VALUES('202612020012_BASIC-12_exam_marks','BASIC-12','Canonical examination raw marks and independent finalization') ON CONFLICT(migration_id) DO NOTHING;
