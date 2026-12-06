-- BASIC-27: additive class-grade subject allocation policy (not historical exam/roster rewrites).
-- Existing courses remain available if a grade does not have a policy row.
CREATE TABLE academics.basic_grade_course_policy (
 tenant_id uuid NOT NULL,
 policy_id uuid NOT NULL DEFAULT gen_random_uuid(),
 program_version_id uuid NOT NULL,
 grade_level_id uuid NOT NULL,
 revision bigint NOT NULL DEFAULT 0 CHECK(revision>=0),
 created_by uuid NOT NULL,
 updated_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,policy_id),
 UNIQUE(tenant_id,program_version_id,grade_level_id),
 FOREIGN KEY(tenant_id,program_version_id) REFERENCES academics.program_version(tenant_id,program_version_id),
 FOREIGN KEY(tenant_id,grade_level_id) REFERENCES academics.program_grade_level_identity(tenant_id,grade_level_id)
);
CREATE TABLE academics.basic_grade_course_assignment (
 tenant_id uuid NOT NULL,
 policy_id uuid NOT NULL,
 course_version_id uuid NOT NULL,
 requirement text NOT NULL CHECK(requirement IN('required','optional','fourth','elective')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,policy_id,course_version_id),
 FOREIGN KEY(tenant_id,policy_id) REFERENCES academics.basic_grade_course_policy(tenant_id,policy_id),
 FOREIGN KEY(tenant_id,course_version_id) REFERENCES academics.course_version(tenant_id,course_version_id)
);
CREATE TABLE academics.basic_grade_course_policy_revision (
 tenant_id uuid NOT NULL,
 policy_id uuid NOT NULL,
 revision bigint NOT NULL CHECK(revision>=1),
 assignments jsonb NOT NULL CHECK(jsonb_typeof(assignments)='array'),
 actor_account_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,policy_id,revision),
 FOREIGN KEY(tenant_id,policy_id) REFERENCES academics.basic_grade_course_policy(tenant_id,policy_id)
);
-- Historical policy versions are append-only, even for a privileged operator.
CREATE FUNCTION academics.basic_grade_course_revision_immutable()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,academics,pg_temp AS $immutable$
BEGIN
 RAISE EXCEPTION 'grade-course history immutable';
END $immutable$;
REVOKE ALL ON FUNCTION academics.basic_grade_course_revision_immutable() FROM PUBLIC,app_runtime,app_production_runtime;
CREATE TRIGGER basic_grade_course_revision_append_only
BEFORE UPDATE OR DELETE ON academics.basic_grade_course_policy_revision
FOR EACH ROW EXECUTE FUNCTION academics.basic_grade_course_revision_immutable();

CREATE INDEX basic_grade_course_assignment_course_idx ON academics.basic_grade_course_assignment(tenant_id,course_version_id);
DO $policies$ DECLARE table_name text; BEGIN
 FOREACH table_name IN ARRAY ARRAY['basic_grade_course_policy','basic_grade_course_assignment','basic_grade_course_policy_revision'] LOOP
   EXECUTE format('ALTER TABLE academics.%I ENABLE ROW LEVEL SECURITY',table_name);
   EXECUTE format('ALTER TABLE academics.%I FORCE ROW LEVEL SECURITY',table_name);
   EXECUTE format('CREATE POLICY grade_course_tenant ON academics.%I USING(tenant_id=NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid) WITH CHECK(tenant_id=NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid)',table_name);
   EXECUTE format('REVOKE ALL ON academics.%I FROM PUBLIC,app_runtime,app_production_runtime',table_name);
 END LOOP;
END $policies$;

-- Preserve all existing admitted command types rather than replacing the evolving check.
DO $receipt$ DECLARE check_def text; old_expr text; BEGIN
 SELECT pg_get_constraintdef(oid) INTO check_def FROM pg_constraint
 WHERE conrelid='platform.operator_domain_command_receipt'::regclass
  AND conname='operator_domain_command_receipt_command_type_check' AND contype='c';
 IF check_def IS NULL OR check_def NOT LIKE 'CHECK (%' THEN
   RAISE EXCEPTION 'operator receipt command type check missing';
 END IF;
 IF check_def LIKE '%academics.grade-subject.set%' THEN RETURN; END IF;
 old_expr:=substring(check_def FROM 8 FOR length(check_def)-8);
 EXECUTE 'ALTER TABLE platform.operator_domain_command_receipt DROP CONSTRAINT operator_domain_command_receipt_command_type_check';
 EXECUTE format('ALTER TABLE platform.operator_domain_command_receipt ADD CONSTRAINT operator_domain_command_receipt_command_type_check CHECK ((%s) OR command_type=%L)',old_expr,'academics.grade-subject.set');
END $receipt$;

CREATE OR REPLACE FUNCTION platform.basic_grade_subjects(p_session uuid,p_action text,p_payload jsonb,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,platform,iam,tenancy,academics,student_lifecycle,audit,pg_temp AS $fn$
DECLARE
 ctx record; can_setup boolean; campus_count integer; program_value uuid; grade_value uuid;
 policy_row academics.basic_grade_course_policy%ROWTYPE; expected_rev bigint; new_rev bigint;
 input_rows jsonb; input_row jsonb; course_value uuid; requirement_value text;
 result jsonb; digest_value text; previous platform.operator_domain_command_receipt%ROWTYPE;
 evidence uuid; corr uuid:=gen_random_uuid(); course_list jsonb; active_items jsonb;
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 IF ctx.assurance_level<>'aal2' AND NOT iam.is_native_school_owner_session(p_session)
 THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 can_setup:=COALESCE((iam.evaluate_browser_permission(p_session,'school.basic.setup')->>'allowed')::boolean,false);
 IF NOT can_setup THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 IF NOT EXISTS(SELECT 1 FROM tenancy.campus c WHERE c.tenant_id=ctx.tenant_id AND c.campus_id=ctx.campus_id)
 THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 SELECT count(*) INTO campus_count FROM tenancy.campus WHERE tenant_id=ctx.tenant_id;
 IF campus_count<>1 THEN RETURN jsonb_build_object('ok',false,'reason','tenant-admin-required'); END IF;
 IF p_action NOT IN('read','set') OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 IF NOT(p_payload ?& ARRAY['programId','gradeId']) OR
    jsonb_typeof(p_payload->'programId') IS DISTINCT FROM 'string' OR
    jsonb_typeof(p_payload->'gradeId') IS DISTINCT FROM 'string'
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 program_value:=(p_payload->>'programId')::uuid;
 grade_value:=(p_payload->>'gradeId')::uuid;
 IF NOT EXISTS(
   SELECT 1 FROM academics.program_version p JOIN academics.program_grade_level_identity g
   ON g.tenant_id=p.tenant_id AND g.program_version_id=p.program_version_id
   WHERE p.tenant_id=ctx.tenant_id AND p.program_version_id=program_value
     AND g.grade_level_id=grade_value AND p.publication_state='published')
 THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 IF p_action='read' THEN
   SELECT * INTO policy_row FROM academics.basic_grade_course_policy
   WHERE tenant_id=ctx.tenant_id AND program_version_id=program_value AND grade_level_id=grade_value;
   SELECT COALESCE(jsonb_agg(jsonb_build_object('id',c.course_version_id,'name',c.course_title,
     'requirement',a.requirement) ORDER BY c.course_title),'[]'::jsonb)
     INTO course_list
   FROM academics.course_version c JOIN academics.program_version p
     ON p.tenant_id=c.tenant_id AND p.curriculum_version_id=c.curriculum_version_id
   LEFT JOIN academics.basic_grade_course_assignment a
     ON a.tenant_id=c.tenant_id AND a.course_version_id=c.course_version_id
       AND a.policy_id=policy_row.policy_id
   WHERE c.tenant_id=ctx.tenant_id AND p.program_version_id=program_value
     AND c.publication_state='published'
     ; -- Editor sees all same-curriculum choices; unassigned courses have null requirement.
   RETURN jsonb_build_object('ok',true,'programId',program_value,'gradeId',grade_value,
    'mode',CASE WHEN policy_row.policy_id IS NULL THEN 'legacy-curriculum' ELSE 'allocated' END,
    'version',COALESCE(policy_row.revision,0),'courses',course_list);
 END IF;
 IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>4 OR
   NOT(p_payload ?& ARRAY['programId','gradeId','expectedVersion','assignments']) OR
   COALESCE(p_payload->>'expectedVersion','') !~ '^(0|[1-9][0-9]{0,11})$' OR
   jsonb_typeof(p_payload->'assignments') IS DISTINCT FROM 'array' OR
   p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$'
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 input_rows:=p_payload->'assignments';
 IF jsonb_array_length(input_rows) NOT BETWEEN 1 AND 100 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 expected_rev:=(p_payload->>'expectedVersion')::bigint;
 PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|basic-grade-course|'||program_value::text||'|'||grade_value::text,0));
 digest_value:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
 SELECT * INTO previous FROM platform.operator_domain_command_receipt r
  WHERE r.tenant_id=ctx.tenant_id AND r.membership_id=ctx.membership_id
   AND r.campus_id=ctx.campus_id AND r.command_type='academics.grade-subject.set'
   AND r.idempotency_key=p_key;
 IF FOUND THEN
   IF previous.request_hash<>digest_value THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
   RETURN previous.response_body||jsonb_build_object('replayed',true);
 END IF;
 SELECT * INTO policy_row FROM academics.basic_grade_course_policy
  WHERE tenant_id=ctx.tenant_id AND program_version_id=program_value AND grade_level_id=grade_value FOR UPDATE;
 IF COALESCE(policy_row.revision,0)<>expected_rev THEN
   RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 FOR input_row IN SELECT value FROM jsonb_array_elements(input_rows) LOOP
   IF jsonb_typeof(input_row) IS DISTINCT FROM 'object' OR
     (SELECT count(*) FROM jsonb_object_keys(input_row))<>2 OR
     NOT(input_row ?& ARRAY['courseId','requirement']) OR
     jsonb_typeof(input_row->'courseId') IS DISTINCT FROM 'string'
   THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   course_value:=(input_row->>'courseId')::uuid;
   requirement_value:=input_row->>'requirement';
   IF requirement_value NOT IN('required','optional','fourth','elective') OR
     NOT EXISTS(SELECT 1 FROM academics.course_version c JOIN academics.program_version p
       ON p.tenant_id=c.tenant_id AND p.curriculum_version_id=c.curriculum_version_id
       WHERE p.tenant_id=ctx.tenant_id AND p.program_version_id=program_value
        AND c.course_version_id=course_value AND c.publication_state='published')
   THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 END LOOP;
 IF (SELECT count(DISTINCT e.value->>'courseId') FROM jsonb_array_elements(input_rows) AS e(value))
   <>jsonb_array_length(input_rows)
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 IF policy_row.policy_id IS NULL THEN
   INSERT INTO academics.basic_grade_course_policy
    (tenant_id,program_version_id,grade_level_id,revision,created_by,updated_by)
   VALUES(ctx.tenant_id,program_value,grade_value,1,ctx.account_id,ctx.account_id)
   RETURNING * INTO policy_row;
 ELSE
   UPDATE academics.basic_grade_course_policy SET revision=revision+1,updated_by=ctx.account_id,
     updated_at=clock_timestamp()
    WHERE tenant_id=ctx.tenant_id AND policy_id=policy_row.policy_id RETURNING * INTO policy_row;
 END IF;
 DELETE FROM academics.basic_grade_course_assignment
  WHERE tenant_id=ctx.tenant_id AND policy_id=policy_row.policy_id;
 INSERT INTO academics.basic_grade_course_assignment(tenant_id,policy_id,course_version_id,requirement)
  SELECT ctx.tenant_id,policy_row.policy_id,(x.value->>'courseId')::uuid,x.value->>'requirement'
    FROM jsonb_array_elements(input_rows) AS x(value);
 SELECT jsonb_agg(jsonb_build_object('courseId',a.course_version_id,'requirement',a.requirement)
  ORDER BY a.course_version_id) INTO active_items FROM academics.basic_grade_course_assignment a
  WHERE a.tenant_id=ctx.tenant_id AND a.policy_id=policy_row.policy_id;
 INSERT INTO academics.basic_grade_course_policy_revision
  (tenant_id,policy_id,revision,assignments,actor_account_id)
 VALUES(ctx.tenant_id,policy_row.policy_id,policy_row.revision,active_items,ctx.account_id);
 result:=jsonb_build_object('ok',true,'id',policy_row.policy_id,'programId',program_value,
  'gradeId',grade_value,'version',policy_row.revision,'assignments',active_items,'replayed',false);
 INSERT INTO platform.operator_domain_command_receipt
  (tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,
   idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id)
 VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,
  'academics.grade-subject.set',p_key,digest_value,policy_row.policy_id,result,corr);
 INSERT INTO audit.audit_event
  (tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata)
 VALUES(ctx.tenant_id,ctx.account_id,'academics.grade-subject.set','grade-course-policy',
  policy_row.policy_id::text,corr::text,jsonb_build_object('programId',program_value,
  'gradeId',grade_value,'revision',policy_row.revision,'campusId',ctx.campus_id));
 RETURN result;
 EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR numeric_value_out_of_range
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid');
 WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
END $fn$;
REVOKE ALL ON FUNCTION platform.basic_grade_subjects(uuid,text,jsonb,text) FROM PUBLIC,app_runtime;
GRANT EXECUTE ON FUNCTION platform.basic_grade_subjects(uuid,text,jsonb,text) TO app_production_runtime;
-- One newly reviewed SECURITY DEFINER command is now permitted; retain every negative
-- privilege-drift check and pin the exact expected count (52 -> 53).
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

  IF executable_security_definer_count <> 53 THEN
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


-- This invoker helper is private; existing SECURITY DEFINER commands use it to
-- restrict NEW draft exam/timetable subjects without rewriting published records.
CREATE OR REPLACE FUNCTION academics.basic_grade_course_allowed(
  p_tenant uuid, p_section uuid, p_course uuid
) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER
SET search_path=pg_catalog,academics,student_lifecycle,pg_temp AS $allowed$
 SELECT
   NOT EXISTS (
     SELECT 1 FROM student_lifecycle.basic_section_placement m
     JOIN academics.basic_grade_course_policy p
      ON p.tenant_id=m.tenant_id AND p.program_version_id=m.program_version_id
         AND p.grade_level_id=m.grade_level_id
     WHERE m.tenant_id=p_tenant AND m.section_id=p_section
   )
   OR EXISTS (
     SELECT 1 FROM student_lifecycle.basic_section_placement m
     JOIN academics.basic_grade_course_policy p
      ON p.tenant_id=m.tenant_id AND p.program_version_id=m.program_version_id
         AND p.grade_level_id=m.grade_level_id
     JOIN academics.basic_grade_course_assignment a
      ON a.tenant_id=p.tenant_id AND a.policy_id=p.policy_id
     WHERE m.tenant_id=p_tenant AND m.section_id=p_section
       AND a.course_version_id=p_course
   );
$allowed$;
REVOKE ALL ON FUNCTION academics.basic_grade_course_allowed(uuid,uuid,uuid) FROM PUBLIC,app_runtime,app_production_runtime;

-- Exact-source forward-only replacements: BASIC-06 exams and BASIC-21 timetable.
-- The ONLY inserted checks are the grade-course predicate in draft choices and
-- new write validation; no historical publication or result rows are edited.

CREATE OR REPLACE FUNCTION platform.basic_exams(p_session uuid,p_action text,p_payload jsonb,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,platform,iam,tenancy,academics,student_lifecycle,people,hr,audit,pg_temp AS $fn$
DECLARE ctx record; actor uuid; staff uuid; school text; campus_name text; zone text; today date; can_manage boolean; can_approve boolean; can_write boolean;
 sec academics.class_section%ROWTYPE; exam academics.basic_exam%ROWTYPE; subject academics.basic_exam_subject%ROWTYPE; q academics.basic_exam_question%ROWTYPE;
 section_value uuid; exam_value uuid; subject_value uuid; course_value uuid; teacher_value uuid; title_value text; body_value text; exam_date_value date; start_value time; end_value time; marks integer; rev bigint; candidates jsonb; roster jsonb; cnt integer;
 cmd text; previous platform.operator_domain_command_receipt%ROWTYPE; digest_value text; corr uuid:=gen_random_uuid(); evidence uuid; result jsonb;
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 actor:=ctx.account_id;
 SELECT t.display_name,c.name,c.time_zone INTO school,campus_name,zone FROM platform.tenant t JOIN tenancy.campus c USING(tenant_id) WHERE t.tenant_id=ctx.tenant_id AND c.campus_id=ctx.campus_id AND t.provisioning_status='active';
 IF school IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 today:=(clock_timestamp() AT TIME ZONE zone)::date;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 can_manage:=COALESCE((iam.evaluate_browser_permission(p_session,'academics.exam.manage')->>'allowed')::boolean,false);
 can_approve:=ctx.assurance_level='aal2' AND COALESCE((iam.evaluate_browser_permission(p_session,'academics.exam.approve')->>'allowed')::boolean,false);
 can_write:=COALESCE((iam.evaluate_browser_permission(p_session,'academics.exam.question.write')->>'allowed')::boolean,false);
 IF can_write THEN
  SELECT CASE WHEN count(*)=1 THEN min(h.staff_id::text)::uuid END INTO staff FROM iam.person_link l JOIN people.person p USING(tenant_id,person_id) JOIN hr.staff_profile h ON h.tenant_id=l.tenant_id AND h.person_ref=l.person_id::text WHERE l.tenant_id=ctx.tenant_id AND l.account_id=actor AND p.status='active' AND h.campus_id=ctx.campus_id AND h.employment_status='active';
  can_write:=staff IS NOT NULL;
 END IF;
 IF NOT(can_manage OR can_approve OR can_write) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 IF p_action='list' THEN
  RETURN jsonb_build_object('ok',true,'school',school,'campus',campus_name,'date',today,'canManage',can_manage,'canApprove',can_approve,'canWrite',can_write,
   'sections',CASE WHEN can_manage OR can_approve THEN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',s.section_id,'name',s.section_title) ORDER BY s.section_title) FROM academics.class_section s WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND s.publication_state='published'),'[]') ELSE '[]' END,
   'exams',COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x."createdAt" DESC) FROM (SELECT e.exam_id AS id,e.title,s.section_title AS section,e.state,e.version,e.created_at AS "createdAt" FROM academics.basic_exam e JOIN academics.class_section s USING(tenant_id,section_id) WHERE e.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND (can_manage OR can_approve OR EXISTS(SELECT 1 FROM academics.basic_exam_subject b JOIN academics.staff_assignment a ON a.tenant_id=b.tenant_id AND a.section_id=e.section_id AND a.staff_profile_id=b.teacher_staff_id WHERE b.tenant_id=e.tenant_id AND b.exam_id=e.exam_id AND b.teacher_staff_id=staff AND a.assignment_role IN('teacher','co-teacher') AND a.effective_from<=today AND (a.effective_to IS NULL OR a.effective_to>=today))) ORDER BY e.created_at DESC LIMIT 100) x),'[]'));
 END IF;
 IF p_action='create' THEN
  IF NOT can_manage THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
  section_value:=(p_payload->>'sectionId')::uuid;
 ELSE
  exam_value:=(p_payload->>'examId')::uuid;
  SELECT e.* INTO exam FROM academics.basic_exam e JOIN academics.class_section s USING(tenant_id,section_id) WHERE e.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND e.exam_id=exam_value FOR UPDATE OF e;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
  section_value:=exam.section_id;
  IF NOT(can_manage OR can_approve OR EXISTS(SELECT 1 FROM academics.basic_exam_subject b JOIN academics.staff_assignment a ON a.tenant_id=b.tenant_id AND a.section_id=section_value AND a.staff_profile_id=b.teacher_staff_id WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=exam_value AND b.teacher_staff_id=staff AND a.assignment_role IN('teacher','co-teacher') AND a.effective_from<=today AND (a.effective_to IS NULL OR a.effective_to>=today))) THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 END IF;
 SELECT * INTO sec FROM academics.class_section s WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND s.section_id=section_value;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 IF p_action IN('detail','publish') AND (can_manage OR can_approve) THEN
   SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.roll NULLS LAST,x."studentId"),'[]') INTO roster FROM (
    SELECT r.student_profile_id AS "studentId",r.roster_entry_id AS "rosterId",r.roll_number AS roll,concat_ws(' ',n.given_name,n.family_name) AS name,i.identifier_value::text AS "studentNumber"
    FROM academics.section_roster r JOIN student_lifecycle.student_profile sp USING(tenant_id,student_profile_id)
    JOIN student_lifecycle.enrollment e ON e.tenant_id=r.tenant_id AND e.enrollment_id=r.enrollment_id AND e.student_profile_id=r.student_profile_id
    LEFT JOIN people.person_name n ON n.tenant_id=sp.tenant_id AND n.person_id=sp.person_id AND n.usage='legal' AND n.effective_to IS NULL
    LEFT JOIN LATERAL(SELECT pi.identifier_value FROM student_lifecycle.profile_identifier pi WHERE pi.tenant_id=sp.tenant_id AND pi.profile_kind='student' AND pi.profile_id=sp.student_profile_id AND pi.effective_to IS NULL AND (pi.campus_id IS NULL OR pi.campus_id=ctx.campus_id) ORDER BY (pi.identifier_type='school-student-number') DESC,pi.effective_from DESC,pi.profile_identifier_id LIMIT 1) i ON true
    WHERE r.tenant_id=ctx.tenant_id AND r.section_id=section_value AND r.left_on IS NULL AND r.joined_on<=today AND sp.status='active' AND e.campus_id=ctx.campus_id AND e.status='active' AND e.effective_to IS NULL AND e.effective_from<=today LIMIT 501
   ) x;
 END IF;
 IF p_action='detail' THEN
  RETURN jsonb_build_object('ok',true,'school',school,'campus',campus_name,'examId',exam_value,'title',exam.title,'section',sec.section_title,'state',exam.state,'version',exam.version,
   'subjects',COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x."date",x."startsAt") FROM (SELECT b.subject_id AS id,b.course_version_id AS "courseId",c.course_title AS name,b.teacher_staff_id AS "teacherId",h.display_name AS teacher,b.exam_date AS date,b.starts_at AS "startsAt",b.ends_at AS "endsAt",b.max_marks AS "maxMarks",(b.teacher_staff_id=staff AND can_write) AS "canWrite",COALESCE((SELECT max(qq.version) FROM academics.basic_exam_question qq WHERE qq.tenant_id=b.tenant_id AND qq.subject_id=b.subject_id),0) AS "questionVersion",EXISTS(SELECT 1 FROM academics.basic_exam_question qq WHERE qq.tenant_id=b.tenant_id AND qq.subject_id=b.subject_id AND qq.finalized_by IS NOT NULL) AS "questionFinal" FROM academics.basic_exam_subject b JOIN academics.course_version c USING(tenant_id,course_version_id) JOIN hr.staff_profile h ON h.tenant_id=b.tenant_id AND h.staff_id=b.teacher_staff_id WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=exam_value AND (can_manage OR can_approve OR b.teacher_staff_id=staff)) x),'[]'),
   'courses',CASE WHEN can_manage AND exam.state='draft' THEN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',c.course_version_id,'name',c.course_title) ORDER BY c.course_title) FROM academics.course_version c JOIN academics.course_version base ON base.tenant_id=c.tenant_id AND base.curriculum_version_id=c.curriculum_version_id WHERE c.tenant_id=ctx.tenant_id AND base.course_version_id=sec.course_version_id AND c.publication_state='published' AND academics.basic_grade_course_allowed(ctx.tenant_id,section_value,c.course_version_id)),'[]') ELSE '[]' END,
   'teachers',CASE WHEN can_manage AND exam.state='draft' THEN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',x.staff_id,'name',x.display_name) ORDER BY x.display_name) FROM (SELECT DISTINCT h.staff_id,h.display_name FROM academics.staff_assignment a JOIN hr.staff_profile h ON h.tenant_id=a.tenant_id AND h.staff_id=a.staff_profile_id WHERE a.tenant_id=ctx.tenant_id AND a.section_id=section_value AND a.assignment_role IN('teacher','co-teacher') AND a.effective_from<=today AND (a.effective_to IS NULL OR a.effective_to>=today) AND h.campus_id=ctx.campus_id AND h.employment_status='active') x),'[]') ELSE '[]' END,
   'roster',CASE WHEN (can_manage OR can_approve) AND exam.state='draft' THEN COALESCE(roster,'[]') ELSE '[]' END,
   'candidates',CASE WHEN (can_manage OR can_approve) AND exam.state='published' THEN COALESCE((SELECT jsonb_agg(jsonb_build_object('studentId',c.student_profile_id,'studentNumber',c.student_number,'name',c.student_name,'roll',c.roll) ORDER BY c.roll) FROM academics.basic_exam_candidate c WHERE c.tenant_id=ctx.tenant_id AND c.exam_id=exam_value),'[]') ELSE '[]' END);
 END IF;
 IF p_action IN('question','question-save','question-finalize') THEN
   subject_value:=(p_payload->>'subjectId')::uuid;
   SELECT * INTO subject FROM academics.basic_exam_subject b WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=exam_value AND b.subject_id=subject_value;
   IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
   IF NOT(can_approve OR (can_write AND subject.teacher_staff_id=staff AND EXISTS(SELECT 1 FROM academics.staff_assignment a WHERE a.tenant_id=ctx.tenant_id AND a.section_id=section_value AND a.staff_profile_id=staff AND a.assignment_role IN('teacher','co-teacher') AND a.effective_from<=today AND (a.effective_to IS NULL OR a.effective_to>=today)))) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
   SELECT * INTO q FROM academics.basic_exam_question a WHERE a.tenant_id=ctx.tenant_id AND a.subject_id=subject_value ORDER BY a.version DESC LIMIT 1;
   IF p_action='question' THEN RETURN jsonb_build_object('ok',true,'subjectId',subject_value,'version',COALESCE(q.version,0),'body',COALESCE(q.body,''),'final',q.finalized_by IS NOT NULL,'own',COALESCE(q.written_by=actor,false)); END IF;
 END IF;
 cmd:=CASE p_action WHEN 'create' THEN 'academics.exam.create' WHEN 'subject' THEN 'academics.exam.subject' WHEN 'publish' THEN 'academics.exam.publish' WHEN 'question-save' THEN 'academics.exam.question.save' WHEN 'question-finalize' THEN 'academics.exam.question.finalize' END;
 IF cmd IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 IF (p_action IN('create','subject') AND NOT can_manage) OR (p_action IN('publish','question-finalize') AND NOT can_approve) OR (p_action='question-save' AND NOT(can_write AND subject.teacher_staff_id=staff AND EXISTS(SELECT 1 FROM academics.staff_assignment a WHERE a.tenant_id=ctx.tenant_id AND a.section_id=section_value AND a.staff_profile_id=staff AND a.assignment_role IN('teacher','co-teacher') AND a.effective_from<=today AND (a.effective_to IS NULL OR a.effective_to>=today)))) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 digest_value:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|'||ctx.membership_id::text||'|'||ctx.campus_id::text||'|'||cmd||'|'||p_key,0));
 SELECT * INTO previous FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=ctx.tenant_id AND r.membership_id=ctx.membership_id AND r.campus_id=ctx.campus_id AND r.command_type=cmd AND r.idempotency_key=p_key;
 IF FOUND THEN IF previous.request_hash<>digest_value THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF; RETURN previous.response_body||jsonb_build_object('replayed',true); END IF;
 IF p_action='create' THEN
   title_value:=btrim(p_payload->>'title');
   IF title_value IS NULL OR length(title_value) NOT BETWEEN 1 AND 160 OR sec.publication_state<>'published' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   INSERT INTO academics.basic_exam(tenant_id,section_id,title,created_by) VALUES(ctx.tenant_id,section_value,title_value,actor) RETURNING exam_id INTO exam_value;
   evidence:=exam_value;result:=jsonb_build_object('ok',true,'examId',exam_value,'version',1);
 ELSIF p_action='subject' THEN
   IF exam.state<>'draft' OR COALESCE(p_payload->>'version','') !~ '^[0-9]{1,12}$' OR (p_payload->>'version')::bigint<>exam.version THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
   course_value:=(p_payload->>'courseId')::uuid;teacher_value:=(p_payload->>'teacherId')::uuid;exam_date_value:=(p_payload->>'date')::date;start_value:=(p_payload->>'startsAt')::time;end_value:=(p_payload->>'endsAt')::time;marks:=(p_payload->>'maxMarks')::integer;
   IF exam_date_value IS NULL OR start_value IS NULL OR end_value IS NULL OR end_value<=start_value OR marks IS NULL OR marks NOT BETWEEN 1 AND 1000 OR NOT EXISTS(SELECT 1 FROM academics.academic_term t WHERE t.tenant_id=ctx.tenant_id AND t.term_id=sec.term_id AND exam_date_value BETWEEN t.starts_on AND t.ends_on) THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   IF NOT EXISTS(SELECT 1 FROM academics.course_version c JOIN academics.course_version base ON base.tenant_id=c.tenant_id AND base.curriculum_version_id=c.curriculum_version_id WHERE c.tenant_id=ctx.tenant_id AND c.course_version_id=course_value AND base.course_version_id=sec.course_version_id AND c.publication_state='published') OR NOT academics.basic_grade_course_allowed(ctx.tenant_id,section_value,course_value) OR NOT EXISTS(SELECT 1 FROM academics.staff_assignment a JOIN hr.staff_profile h ON h.tenant_id=a.tenant_id AND h.staff_id=a.staff_profile_id WHERE a.tenant_id=ctx.tenant_id AND a.section_id=section_value AND a.staff_profile_id=teacher_value AND a.assignment_role IN('teacher','co-teacher') AND a.effective_from<=today AND (a.effective_to IS NULL OR a.effective_to>=today) AND h.campus_id=ctx.campus_id AND h.employment_status='active') THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
   IF EXISTS(SELECT 1 FROM academics.basic_exam_subject b WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=exam_value AND b.course_version_id<>course_value AND b.exam_date=exam_date_value AND b.starts_at<end_value AND b.ends_at>start_value) THEN RETURN jsonb_build_object('ok',false,'reason','schedule-conflict'); END IF;
   SELECT * INTO subject FROM academics.basic_exam_subject b WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=exam_value AND b.course_version_id=course_value;
   IF FOUND AND EXISTS(SELECT 1 FROM academics.basic_exam_question qq WHERE qq.tenant_id=ctx.tenant_id AND qq.subject_id=subject.subject_id) THEN RETURN jsonb_build_object('ok',false,'reason','question-exists'); END IF;
   INSERT INTO academics.basic_exam_subject(tenant_id,exam_id,course_version_id,teacher_staff_id,exam_date,starts_at,ends_at,max_marks)
   VALUES(ctx.tenant_id,exam_value,course_value,teacher_value,exam_date_value,start_value,end_value,marks)
   ON CONFLICT(tenant_id,exam_id,course_version_id) DO UPDATE SET teacher_staff_id=EXCLUDED.teacher_staff_id,exam_date=EXCLUDED.exam_date,starts_at=EXCLUDED.starts_at,ends_at=EXCLUDED.ends_at,max_marks=EXCLUDED.max_marks RETURNING subject_id INTO evidence;
   UPDATE academics.basic_exam SET version=version+1 WHERE tenant_id=ctx.tenant_id AND exam_id=exam_value RETURNING version INTO rev;
   result:=jsonb_build_object('ok',true,'examId',exam_value,'subjectId',evidence,'version',rev);
 ELSIF p_action='publish' THEN
   IF exam.state<>'draft' OR COALESCE(p_payload->>'version','') !~ '^[0-9]{1,12}$' OR (p_payload->>'version')::bigint<>exam.version THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
   candidates:=p_payload->'studentIds';
   IF jsonb_typeof(candidates) IS DISTINCT FROM 'array' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   IF jsonb_array_length(candidates) NOT BETWEEN 1 AND 500 OR jsonb_array_length(roster)>500 OR NOT EXISTS(SELECT 1 FROM academics.basic_exam_subject WHERE tenant_id=ctx.tenant_id AND exam_id=exam_value) OR (SELECT count(DISTINCT value) FROM jsonb_array_elements_text(candidates))<>jsonb_array_length(candidates) THEN RETURN jsonb_build_object('ok',false,'reason','incomplete'); END IF;
   IF EXISTS(SELECT 1 FROM jsonb_array_elements_text(candidates) v WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(roster) r WHERE r->>'studentId'=v.value AND COALESCE(r->>'studentNumber','')<>'' AND COALESCE(r->>'name','')<>'' AND (r->>'roll')::integer>0)) THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
   INSERT INTO academics.basic_exam_candidate(tenant_id,exam_id,student_profile_id,roster_entry_id,student_number,student_name,roll)
   SELECT ctx.tenant_id,exam_value,(r->>'studentId')::uuid,(r->>'rosterId')::uuid,r->>'studentNumber',r->>'name',(r->>'roll')::integer FROM jsonb_array_elements(roster) r WHERE candidates ? (r->>'studentId');
   UPDATE academics.basic_exam SET version=version+1,state='published',approved_by=actor,approved_at=clock_timestamp() WHERE tenant_id=ctx.tenant_id AND exam_id=exam_value RETURNING version INTO rev;
   evidence:=exam_value;result:=jsonb_build_object('ok',true,'examId',exam_value,'version',rev,'state','published','candidateCount',jsonb_array_length(candidates));
 ELSE
   IF COALESCE(p_payload->>'version','') !~ '^[0-9]{1,12}$' OR (p_payload->>'version')::bigint<>COALESCE(q.version,0) OR q.finalized_by IS NOT NULL THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
   IF p_action='question-save' THEN
     body_value:=p_payload->>'body';
     IF body_value IS NULL OR length(btrim(body_value)) NOT BETWEEN 1 AND 24000 OR length(body_value)>24000 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
     rev:=COALESCE(q.version,0)+1;
     INSERT INTO academics.basic_exam_question(tenant_id,subject_id,version,body,written_by) VALUES(ctx.tenant_id,subject_value,rev,body_value,actor);
     evidence:=subject_value;result:=jsonb_build_object('ok',true,'subjectId',subject_value,'version',rev,'final',false);
   ELSE
     IF exam.state<>'published' OR q.version IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','incomplete'); END IF;
     IF q.written_by=actor THEN RETURN jsonb_build_object('ok',false,'reason','independent-approval-required'); END IF;
     UPDATE academics.basic_exam_question SET finalized_by=actor,finalized_at=clock_timestamp() WHERE tenant_id=ctx.tenant_id AND subject_id=subject_value AND version=q.version;
     evidence:=subject_value;result:=jsonb_build_object('ok',true,'subjectId',subject_value,'version',q.version,'final',true);
   END IF;
 END IF;
 result:=result||jsonb_build_object('replayed',false);
 INSERT INTO platform.operator_domain_command_receipt(tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id)
 VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,actor,cmd,p_key,digest_value,evidence,result,corr);
 INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata)
 VALUES(ctx.tenant_id,actor,cmd,'exam',exam_value::text,corr::text,jsonb_build_object('campusId',ctx.campus_id,'evidenceId',evidence,'version',result->'version'));
 RETURN result;
 EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range THEN RETURN jsonb_build_object('ok',false,'reason','invalid');
 WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
END $fn$;

CREATE OR REPLACE FUNCTION platform.basic_timetable(p_session uuid,p_action text,p_payload jsonb,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,platform,iam,tenancy,academics,scheduling,hr,people,audit,pg_temp AS $fn$
DECLARE ctx record; zone text; today date; can_manage boolean; staff uuid; term_value uuid; term_row academics.academic_term%ROWTYPE; start_day date; end_day date; line jsonb; lines jsonb; tv uuid; pattern uuid; section_value uuid; course_value uuid; teacher_value uuid; day_no integer; start_time time; end_time time; title_value text; digest_value text; previous platform.operator_domain_command_receipt%ROWTYPE; result jsonb; corr uuid:=gen_random_uuid(); rows_json jsonb; old_id uuid; old_version scheduling.timetable_version%ROWTYPE; cmd text; reason_value text;
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive');END IF;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 SELECT time_zone INTO zone FROM tenancy.campus WHERE tenant_id=ctx.tenant_id AND campus_id=ctx.campus_id;
 IF zone IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 today:=(clock_timestamp() AT TIME ZONE zone)::date;
 can_manage:=ctx.assurance_level='aal2' AND COALESCE((iam.evaluate_browser_permission(p_session,'school.basic.setup')->>'allowed')::boolean,false);
 IF COALESCE((iam.evaluate_browser_permission(p_session,'attendance.take')->>'allowed')::boolean,false) THEN
 SELECT h.staff_id INTO staff FROM iam.person_link l JOIN hr.staff_profile h ON h.tenant_id=l.tenant_id AND h.person_ref=l.person_id::text JOIN people.person p ON p.tenant_id=l.tenant_id AND p.person_id=l.person_id WHERE l.tenant_id=ctx.tenant_id AND l.account_id=ctx.account_id AND h.campus_id=ctx.campus_id AND h.employment_status='active' AND p.status='active';
 END IF;
 IF NOT can_manage AND staff IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied');END IF;
 IF p_action='list' THEN RETURN jsonb_build_object('ok',true,'date',today,'canManage',can_manage,
 'terms',CASE WHEN can_manage THEN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',t.term_id,'name',t.term_name,'startsOn',t.starts_on,'endsOn',t.ends_on) ORDER BY t.starts_on) FROM academics.academic_term t WHERE t.tenant_id=ctx.tenant_id AND t.ends_on>=today AND EXISTS(SELECT 1 FROM academics.class_section s WHERE s.tenant_id=t.tenant_id AND s.term_id=t.term_id AND s.campus_id=ctx.campus_id AND s.publication_state='published')),'[]') ELSE '[]' END,
 'sections',CASE WHEN can_manage THEN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',s.section_id,'name',s.section_title,'termId',s.term_id,'courses',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',c.course_version_id,'name',c.course_title) ORDER BY c.course_title) FROM academics.course_version c JOIN academics.course_version base ON base.tenant_id=c.tenant_id AND base.curriculum_version_id=c.curriculum_version_id WHERE base.tenant_id=s.tenant_id AND base.course_version_id=s.course_version_id AND c.publication_state='published' AND academics.basic_grade_course_allowed(ctx.tenant_id,s.section_id,c.course_version_id)),'[]'),'teachers',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',h.staff_id,'name',h.display_name,'from',a.effective_from,'to',a.effective_to) ORDER BY h.display_name) FROM academics.staff_assignment a JOIN hr.staff_profile h ON h.tenant_id=a.tenant_id AND h.staff_id=a.staff_profile_id WHERE a.tenant_id=s.tenant_id AND a.section_id=s.section_id AND h.campus_id=ctx.campus_id AND h.employment_status='active' AND a.assignment_role IN('teacher','co-teacher')),'[]')) ORDER BY s.section_title) FROM academics.class_section s JOIN academics.academic_term t USING(tenant_id,term_id) WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND s.publication_state='published' AND t.ends_on>=today),'[]') ELSE '[]' END,
 'versions',COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x."startsOn" DESC) FROM (SELECT v.timetable_version_id AS id,v.timetable_name AS name,v.effective_from AS "startsOn",v.effective_to AS "endsOn",v.term_id AS "termId",v.version AS version,(v.effective_to>today AND NOT EXISTS(SELECT 1 FROM scheduling.timetable_version z WHERE z.tenant_id=v.tenant_id AND z.basic_supersedes_version_id=v.timetable_version_id)) AS "canReplace" FROM scheduling.timetable_version v WHERE v.tenant_id=ctx.tenant_id AND v.campus_id=ctx.campus_id AND v.publication_state='published' AND EXISTS(SELECT 1 FROM scheduling.class_meeting_pattern m WHERE m.tenant_id=v.tenant_id AND m.timetable_version_id=v.timetable_version_id AND m.basic_course_version_id IS NOT NULL AND (can_manage OR m.teacher_ids ? staff::text)) ORDER BY v.effective_from DESC LIMIT 100) x),'[]'));
 END IF;
 IF p_action='detail' THEN
 tv:=(p_payload->>'versionId')::uuid;
 SELECT jsonb_agg(jsonb_build_object('section',s.section_title,'course',c.course_title,'teacher',h.display_name,'sectionId',s.section_id,'courseId',c.course_version_id,'teacherId',h.staff_id,'weekday',m.weekday,'startsAt',to_char(m.starts_at,'HH24:MI'),'endsAt',to_char(m.ends_at,'HH24:MI')) ORDER BY m.weekday,m.starts_at,s.section_title) INTO rows_json FROM scheduling.class_meeting_pattern m JOIN scheduling.timetable_version v USING(tenant_id,timetable_version_id) JOIN academics.class_section s USING(tenant_id,section_id) JOIN academics.course_version c ON c.tenant_id=m.tenant_id AND c.course_version_id=m.basic_course_version_id JOIN hr.staff_profile h ON h.tenant_id=m.tenant_id AND m.teacher_ids ? h.staff_id::text WHERE v.tenant_id=ctx.tenant_id AND v.campus_id=ctx.campus_id AND v.timetable_version_id=tv AND v.publication_state='published' AND (can_manage OR h.staff_id=staff);
 IF rows_json IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 RETURN jsonb_build_object('ok',true,'versionId',tv,'rows',rows_json);
 END IF;
 IF p_action NOT IN('publish','replace') OR NOT can_manage THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied');END IF;
 IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR NOT(p_payload ?& ARRAY['termId','name','startsOn','endsOn','lines']) OR (p_action='publish' AND (SELECT count(*) FROM jsonb_object_keys(p_payload))<>5) OR (p_action='replace' AND ((SELECT count(*) FROM jsonb_object_keys(p_payload))<>8 OR NOT(p_payload ?& ARRAY['replaceId','version','reason']))) THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 cmd:=CASE WHEN p_action='replace' THEN 'academics.timetable.replace' ELSE 'academics.timetable.publish' END;
 PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|basic-timetable',0));
 digest_value:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
 SELECT * INTO previous FROM platform.operator_domain_command_receipt WHERE tenant_id=ctx.tenant_id AND membership_id=ctx.membership_id AND campus_id=ctx.campus_id AND command_type=cmd AND idempotency_key=p_key;
 IF FOUND THEN IF previous.request_hash<>digest_value THEN RETURN jsonb_build_object('ok',false,'reason','conflict');END IF;RETURN previous.response_body||jsonb_build_object('replayed',true);END IF;
 term_value:=(p_payload->>'termId')::uuid;start_day:=(p_payload->>'startsOn')::date;end_day:=(p_payload->>'endsOn')::date;title_value:=btrim(p_payload->>'name');lines:=p_payload->'lines';
 SELECT * INTO term_row FROM academics.academic_term WHERE tenant_id=ctx.tenant_id AND term_id=term_value;
 IF NOT FOUND OR start_day IS NULL OR end_day IS NULL OR start_day<today OR start_day<term_row.starts_on OR end_day>term_row.ends_on OR end_day<start_day OR end_day-start_day>365 OR COALESCE(length(title_value),0) NOT BETWEEN 1 AND 160 OR jsonb_typeof(lines) IS DISTINCT FROM 'array' THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 IF p_action='replace' THEN
 old_id:=(p_payload->>'replaceId')::uuid;reason_value:=btrim(p_payload->>'reason');
 SELECT * INTO old_version FROM scheduling.timetable_version v WHERE v.tenant_id=ctx.tenant_id AND v.campus_id=ctx.campus_id AND v.timetable_version_id=old_id AND v.term_id=term_value AND v.publication_state='published' FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 IF (p_payload->>'version')::bigint IS DISTINCT FROM old_version.version OR EXISTS(SELECT 1 FROM scheduling.timetable_version z WHERE z.tenant_id=ctx.tenant_id AND z.basic_supersedes_version_id=old_id) THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict');END IF;
 IF start_day<=today OR start_day<=old_version.effective_from OR end_day IS DISTINCT FROM old_version.effective_to OR COALESCE(length(reason_value),0) NOT BETWEEN 8 AND 500 THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 IF NOT EXISTS(SELECT 1 FROM scheduling.class_meeting_pattern m WHERE m.tenant_id=ctx.tenant_id AND m.timetable_version_id=old_id AND m.basic_course_version_id IS NOT NULL) OR EXISTS(SELECT 1 FROM scheduling.class_meeting_pattern m WHERE m.tenant_id=ctx.tenant_id AND m.timetable_version_id=old_id AND (m.basic_course_version_id IS NULL OR m.valid_from<>old_version.effective_from OR m.valid_to IS DISTINCT FROM old_version.effective_to)) OR EXISTS(SELECT 1 FROM scheduling.scheduled_class_meeting m WHERE m.tenant_id=ctx.tenant_id AND m.timetable_version_id=old_id AND m.local_date>=start_day) THEN RETURN jsonb_build_object('ok',false,'reason','timetable-review-required');END IF;
 END IF;
 IF jsonb_array_length(lines) NOT BETWEEN 1 AND 120 THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 FOR line IN SELECT value FROM jsonb_array_elements(lines) LOOP
 IF jsonb_typeof(line) IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(line))<>6 OR NOT(line ?& ARRAY['sectionId','courseId','teacherId','weekday','startsAt','endsAt']) THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 section_value:=(line->>'sectionId')::uuid;course_value:=(line->>'courseId')::uuid;teacher_value:=(line->>'teacherId')::uuid;day_no:=(line->>'weekday')::integer;start_time:=(line->>'startsAt')::time;end_time:=(line->>'endsAt')::time;
 IF day_no IS NULL OR day_no NOT BETWEEN 0 AND 6 OR start_time IS NULL OR end_time IS NULL OR end_time<=start_time OR NOT EXISTS(SELECT 1 FROM generate_series(0,end_day-start_day) n WHERE extract(dow FROM start_day+n)=day_no) THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 IF NOT EXISTS(SELECT 1 FROM academics.class_section s JOIN academics.course_version base ON base.tenant_id=s.tenant_id AND base.course_version_id=s.course_version_id JOIN academics.course_version c ON c.tenant_id=base.tenant_id AND c.curriculum_version_id=base.curriculum_version_id WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND s.section_id=section_value AND s.term_id=term_value AND s.publication_state='published' AND c.course_version_id=course_value AND c.publication_state='published') OR NOT academics.basic_grade_course_allowed(ctx.tenant_id,section_value,course_value) OR NOT EXISTS(SELECT 1 FROM academics.staff_assignment a JOIN hr.staff_profile h ON h.tenant_id=a.tenant_id AND h.staff_id=a.staff_profile_id WHERE a.tenant_id=ctx.tenant_id AND a.section_id=section_value AND h.staff_id=teacher_value AND h.campus_id=ctx.campus_id AND h.employment_status='active' AND a.assignment_role IN('teacher','co-teacher') AND a.effective_from<=start_day AND (a.effective_to IS NULL OR a.effective_to>=end_day)) THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 -- Existing published pattern or concrete meeting conflict, including older canonical schedules.
 IF EXISTS(SELECT 1 FROM scheduling.class_meeting_pattern m JOIN scheduling.timetable_version v USING(tenant_id,timetable_version_id) WHERE m.tenant_id=ctx.tenant_id AND v.publication_state='published' AND v.timetable_version_id IS DISTINCT FROM old_id AND m.weekday=day_no AND m.valid_from<=end_day AND COALESCE(m.valid_to,'infinity'::date)>=start_day AND v.effective_from<=end_day AND COALESCE(v.effective_to,'infinity'::date)>=start_day AND m.starts_at<end_time AND m.ends_at>start_time AND (m.section_id=section_value OR m.teacher_ids ? teacher_value::text)) OR EXISTS(SELECT 1 FROM scheduling.scheduled_class_meeting m JOIN scheduling.timetable_version v USING(tenant_id,timetable_version_id) WHERE m.tenant_id=ctx.tenant_id AND v.publication_state='published' AND m.meeting_status='scheduled' AND m.local_date BETWEEN start_day AND end_day AND extract(dow FROM m.local_date)=day_no AND m.starts_at<end_time AND m.ends_at>start_time AND (m.section_id=section_value OR m.teacher_ids ? teacher_value::text)) THEN RETURN jsonb_build_object('ok',false,'reason','schedule-conflict');END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(lines) WITH ORDINALITY a(x,i) JOIN jsonb_array_elements(lines) WITH ORDINALITY b(y,j) ON i<j WHERE (x->>'weekday')::integer=(y->>'weekday')::integer AND (x->>'startsAt')::time<(y->>'endsAt')::time AND (x->>'endsAt')::time>(y->>'startsAt')::time AND ((x->>'sectionId')::uuid=(y->>'sectionId')::uuid OR (x->>'teacherId')::uuid=(y->>'teacherId')::uuid)) THEN RETURN jsonb_build_object('ok',false,'reason','schedule-conflict');END IF;
 INSERT INTO scheduling.timetable_version(tenant_id,academic_year_id,term_id,campus_id,timetable_name,effective_from,effective_to,idempotency_key,basic_supersedes_version_id) VALUES(ctx.tenant_id,term_row.academic_year_id,term_value,ctx.campus_id,title_value,start_day,end_day,'basic:'||corr::text,old_id) RETURNING timetable_version_id INTO tv;
 FOR line IN SELECT value FROM jsonb_array_elements(lines) LOOP
 INSERT INTO scheduling.class_meeting_pattern(tenant_id,timetable_version_id,section_id,weekday,starts_at,ends_at,timezone,teacher_ids,valid_from,valid_to,basic_course_version_id) VALUES(ctx.tenant_id,tv,(line->>'sectionId')::uuid,(line->>'weekday')::integer,(line->>'startsAt')::time,(line->>'endsAt')::time,zone,jsonb_build_array((line->>'teacherId')::uuid),start_day,end_day,(line->>'courseId')::uuid);
 END LOOP;
 -- The basic daily attendance workflow is section/day-based. No fabricated lesson rosters.
 UPDATE scheduling.timetable_version SET publication_state='published',updated_at=clock_timestamp(),version=version+1 WHERE tenant_id=ctx.tenant_id AND timetable_version_id=tv;
 IF old_id IS NOT NULL THEN
 UPDATE scheduling.timetable_version SET effective_to=start_day-1,updated_at=clock_timestamp(),version=version+1 WHERE tenant_id=ctx.tenant_id AND timetable_version_id=old_id;
 UPDATE scheduling.class_meeting_pattern SET valid_to=start_day-1,version=version+1 WHERE tenant_id=ctx.tenant_id AND timetable_version_id=old_id;
 END IF;
 result:=jsonb_build_object('ok',true,'id',tv,'replayed',false);
 INSERT INTO platform.operator_domain_command_receipt(tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id) VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,cmd,p_key,digest_value,tv,result,corr);
 INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata) VALUES(ctx.tenant_id,ctx.account_id,cmd,'timetable',tv::text,corr::text,jsonb_build_object('campusId',ctx.campus_id,'startsOn',start_day,'endsOn',end_day,'patternCount',jsonb_array_length(lines),'replaces',old_id,'oldEffectiveTo',old_version.effective_to,'reason',reason_value));
 RETURN result;
 EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range THEN RETURN jsonb_build_object('ok',false,'reason','invalid');
 WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
END $fn$;

-- Native AUTH-18 + BASIC-25 are prerequisites. This receipt records an applied
-- local or admitted database migration; it does not itself authorize Production.
INSERT INTO platform.schema_migration(migration_id,stream_id,description)
VALUES('202612060002_BASIC-27_grade_subject_policy','BASIC-27',
       'Tenant-scoped versioned grade-course policy and signed writes')
ON CONFLICT(migration_id) DO NOTHING;
