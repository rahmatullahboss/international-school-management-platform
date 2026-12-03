-- Basic V1 office registration: canonical people, lifecycle and roster records.
INSERT INTO iam.permission(permission_key, description, required_assurance)
VALUES ('sis.office.register', 'Register, correct and read students in the assigned campus', 'aal1')
ON CONFLICT (permission_key) DO NOTHING;

CREATE TABLE student_lifecycle.basic_section_placement (
 tenant_id uuid NOT NULL,
 section_id uuid NOT NULL,
 program_version_id uuid NOT NULL,
 grade_level_id uuid NOT NULL,
 PRIMARY KEY (tenant_id, section_id),
 FOREIGN KEY (tenant_id, section_id) REFERENCES academics.class_section(tenant_id, section_id),
 FOREIGN KEY (tenant_id, program_version_id) REFERENCES academics.program_version(tenant_id, program_version_id),
 FOREIGN KEY (tenant_id, grade_level_id) REFERENCES academics.program_grade_level_identity(tenant_id, grade_level_id)
);
-- Reuse the canonical roster rather than keeping a second enrollment register.
ALTER TABLE academics.section_roster ADD COLUMN roll_number integer CHECK (roll_number > 0);
CREATE UNIQUE INDEX basic_current_section_roll_unique ON academics.section_roster(tenant_id,section_id,roll_number) WHERE left_on IS NULL AND roll_number IS NOT NULL;
ALTER TABLE student_lifecycle.basic_section_placement ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_lifecycle.basic_section_placement FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_policy ON student_lifecycle.basic_section_placement
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);
REVOKE ALL ON student_lifecycle.basic_section_placement FROM PUBLIC, app_runtime, app_production_runtime;

ALTER TABLE platform.operator_domain_command_receipt DROP CONSTRAINT operator_domain_command_receipt_command_type_check;
ALTER TABLE platform.operator_domain_command_receipt ADD CONSTRAINT operator_domain_command_receipt_command_type_check CHECK(command_type IN (
 'admissions.application.review.record','admissions.application.offer.issue','admissions.application.offer.accept',
 'admissions.application.applicant.convert','finance.bank-line.reconcile','support.break-glass.request',
 'sis.office.student.register','sis.office.student.correct'
));
-- CSV rows are stable across authorized operators within the same campus.
CREATE UNIQUE INDEX basic_office_import_replay_unique ON platform.operator_domain_command_receipt(tenant_id,campus_id,idempotency_key)
 WHERE command_type='sis.office.student.register' AND idempotency_key LIKE 'office-import:%';

CREATE FUNCTION platform.basic_office_students(p_session uuid, p_action text, p_payload jsonb, p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, platform, iam, tenancy, people, academics, student_lifecycle, audit, pg_temp
AS $fn$
DECLARE
 ctx record;
 placement record;
 previous platform.operator_domain_command_receipt%ROWTYPE;
 section_id_value uuid;
 roster_id_value uuid;
 person_value uuid := gen_random_uuid();
 guardian_value uuid := gen_random_uuid();
 profile_value uuid := gen_random_uuid();
 enrollment_value uuid := gen_random_uuid();
 admission_date date;
 birth_date date;
 roll_value integer;
 student_number text;
 given text;
 family text;
 guardian_name text;
 phone text;
 payload_hash text;
 section_items jsonb;
 student_items jsonb;
 edit_receipt platform.operator_domain_command_receipt%ROWTYPE;
 current_student record;
 expected_version bigint;
 current_version bigint;
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 IF ctx.campus_id IS NULL OR NOT COALESCE((iam.evaluate_browser_permission(p_session,'sis.office.register')->>'allowed')::boolean,false) THEN
   RETURN jsonb_build_object('ok',false,'reason','permission-denied');
 END IF;
 IF p_action = 'list' THEN
   SELECT COALESCE(jsonb_agg(jsonb_build_object('id',s.section_id,'label',s.section_title,'year',y.year_name) ORDER BY y.year_name,s.section_title),'[]'::jsonb)
   INTO section_items
   FROM student_lifecycle.basic_section_placement m
   JOIN academics.class_section s USING (tenant_id,section_id)
   JOIN academics.academic_year y USING (tenant_id,academic_year_id)
   WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND s.publication_state='published' AND y.publication_state='published';
   SELECT COALESCE(jsonb_agg(to_jsonb(q) ORDER BY q."studentNumber"),'[]'::jsonb) INTO student_items
   FROM (
     SELECT p.student_profile_id AS id, r.roster_entry_id AS "rosterId", i.identifier_value::text AS "studentNumber",
       COALESCE(n.given_name,'') AS "givenName", COALESCE(n.family_name,'') AS "familyName", COALESCE(g.given_name,'') AS "guardianName",
       COALESCE(c.display_value,'') AS phone, r.roll_number AS roll, s.section_title AS section, e.effective_from AS "admissionDate", p.version::text AS version, pp.date_of_birth AS "birthDate",
       (guardian.person_id IS NOT NULL AND n.person_name_id IS NOT NULL AND g.person_name_id IS NOT NULL AND c.contact_point_id IS NOT NULL AND EXISTS (SELECT 1 FROM student_lifecycle.basic_section_placement m WHERE m.tenant_id=r.tenant_id AND m.section_id=r.section_id)) AS "editable"
     FROM academics.section_roster r
     JOIN student_lifecycle.student_profile p ON p.tenant_id=r.tenant_id AND p.student_profile_id=r.student_profile_id
     JOIN student_lifecycle.enrollment e ON e.tenant_id=r.tenant_id AND e.enrollment_id=r.enrollment_id AND e.student_profile_id=p.student_profile_id
     JOIN people.person pp ON pp.tenant_id=p.tenant_id AND pp.person_id=p.person_id
     LEFT JOIN LATERAL (SELECT i.identifier_value FROM student_lifecycle.profile_identifier i
       WHERE i.tenant_id=p.tenant_id AND i.profile_id=p.student_profile_id AND i.profile_kind='student'
       AND (i.campus_id IS NULL OR i.campus_id=ctx.campus_id) AND i.effective_to IS NULL
       ORDER BY (i.identifier_type='school-student-number') DESC,i.effective_from DESC,i.profile_identifier_id LIMIT 1) i ON true
     LEFT JOIN people.person_name n ON n.tenant_id=p.tenant_id AND n.person_id=p.person_id AND n.usage='legal' AND n.effective_to IS NULL
     LEFT JOIN LATERAL (SELECT rel.related_person_id AS person_id FROM people.person_relationship rel
       WHERE rel.tenant_id=p.tenant_id AND rel.subject_person_id=p.person_id AND rel.relationship_type='guardian' AND rel.effective_to IS NULL
       ORDER BY rel.relationship_id LIMIT 1) guardian ON true
     LEFT JOIN people.person_name g ON g.tenant_id=p.tenant_id AND g.person_id=guardian.person_id AND g.usage='legal' AND g.effective_to IS NULL
     LEFT JOIN LATERAL (SELECT cp.contact_point_id,cp.display_value FROM people.contact_point cp WHERE cp.tenant_id=p.tenant_id AND cp.person_id=guardian.person_id AND cp.kind='phone' AND cp.is_primary ORDER BY cp.contact_point_id LIMIT 1) c ON true
     JOIN academics.class_section s ON s.tenant_id=r.tenant_id AND s.section_id=r.section_id
     WHERE r.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND e.campus_id=ctx.campus_id AND e.status='active' AND e.effective_to IS NULL AND p.status='active' AND r.left_on IS NULL
       AND (COALESCE(p_payload->>'search','')='' OR i.identifier_value::text ILIKE '%' || (p_payload->>'search') || '%' OR concat_ws(' ',n.given_name,n.family_name) ILIKE '%' || (p_payload->>'search') || '%')
     ORDER BY i.identifier_value NULLS LAST,p.student_profile_id LIMIT 100
   ) q;
   RETURN jsonb_build_object('ok',true,'sections',section_items,'students',student_items);
 END IF;
 IF (p_action IS NULL OR p_action NOT IN ('register','edit')) OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN
   RETURN jsonb_build_object('ok',false,'reason','invalid');
 END IF;
 IF p_action='edit' THEN
   BEGIN
     profile_value := (p_payload->>'studentId')::uuid;
     roster_id_value := (p_payload->>'rosterId')::uuid;
     expected_version := (p_payload->>'expectedVersion')::bigint;
     birth_date := NULLIF(p_payload->>'birthDate','')::date;
     roll_value := (p_payload->>'roll')::integer;
   EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range THEN
     RETURN jsonb_build_object('ok',false,'reason','invalid');
   END;
   given := btrim(p_payload->>'givenName');
   family := COALESCE(btrim(p_payload->>'familyName'),'');
   guardian_name := btrim(p_payload->>'guardianName');
   phone := btrim(p_payload->>'phone');
   IF profile_value IS NULL OR roster_id_value IS NULL OR expected_version IS NULL OR expected_version<1 OR roll_value IS NULL OR roll_value<=0
      OR given IS NULL OR length(given) NOT BETWEEN 1 AND 120 OR length(family)>120
      OR guardian_name IS NULL OR length(guardian_name) NOT BETWEEN 1 AND 180 OR phone IS NULL OR phone !~ '^[+]?[0-9]{7,16}$' THEN
     RETURN jsonb_build_object('ok',false,'reason','invalid');
   END IF;
   payload_hash:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
   PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|office-edit|'||ctx.campus_id::text||'|'||p_key,0));
   SELECT * INTO edit_receipt FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=ctx.tenant_id AND r.membership_id=ctx.membership_id AND r.campus_id=ctx.campus_id AND r.command_type='sis.office.student.correct' AND r.idempotency_key=p_key;
   IF FOUND THEN
     IF edit_receipt.request_hash<>payload_hash THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
     RETURN edit_receipt.response_body || jsonb_build_object('replayed',true);
   END IF;
   SELECT p.person_id,p.version,guardian.person_id AS guardian_person_id,e.effective_from,r.roster_entry_id INTO current_student
   FROM academics.section_roster r
   JOIN student_lifecycle.student_profile p ON p.tenant_id=r.tenant_id AND p.student_profile_id=r.student_profile_id
   JOIN student_lifecycle.enrollment e ON e.tenant_id=r.tenant_id AND e.enrollment_id=r.enrollment_id AND e.student_profile_id=p.student_profile_id
   JOIN academics.class_section s ON s.tenant_id=r.tenant_id AND s.section_id=r.section_id
   JOIN LATERAL (SELECT rel.related_person_id AS person_id FROM people.person_relationship rel
     WHERE rel.tenant_id=p.tenant_id AND rel.subject_person_id=p.person_id AND rel.relationship_type='guardian' AND rel.effective_to IS NULL ORDER BY rel.relationship_id LIMIT 1) guardian ON true
   WHERE r.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND r.student_profile_id=profile_value AND r.roster_entry_id=roster_id_value
     AND EXISTS (SELECT 1 FROM student_lifecycle.basic_section_placement m WHERE m.tenant_id=r.tenant_id AND m.section_id=r.section_id)
     AND e.campus_id=ctx.campus_id AND e.status='active' AND e.effective_to IS NULL AND p.status='active' AND r.left_on IS NULL
   ORDER BY r.roster_entry_id LIMIT 1 FOR UPDATE OF p,r;
   IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
   IF NOT EXISTS (SELECT 1 FROM people.person_name n WHERE n.tenant_id=ctx.tenant_id AND n.person_id=current_student.person_id AND n.usage='legal' AND n.effective_to IS NULL) OR NOT EXISTS (SELECT 1 FROM people.person_name n WHERE n.tenant_id=ctx.tenant_id AND n.person_id=current_student.guardian_person_id AND n.usage='legal' AND n.effective_to IS NULL) OR NOT EXISTS (SELECT 1 FROM people.contact_point c WHERE c.tenant_id=ctx.tenant_id AND c.person_id=current_student.guardian_person_id AND c.kind='phone' AND c.is_primary) THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
   IF current_student.version<>expected_version THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
   IF birth_date IS NOT NULL AND birth_date>=current_student.effective_from THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   BEGIN
     UPDATE academics.section_roster SET roll_number=roll_value WHERE tenant_id=ctx.tenant_id AND roster_entry_id=current_student.roster_entry_id;
     UPDATE people.person SET date_of_birth=birth_date,version=version+1,updated_at=clock_timestamp() WHERE tenant_id=ctx.tenant_id AND person_id=current_student.person_id;
     UPDATE people.person_name SET given_name=given,family_name=family WHERE tenant_id=ctx.tenant_id AND person_id=current_student.person_id AND usage='legal' AND effective_to IS NULL;
     UPDATE people.person_name SET given_name=guardian_name WHERE tenant_id=ctx.tenant_id AND person_id=current_student.guardian_person_id AND usage='legal' AND effective_to IS NULL;
     UPDATE people.contact_point SET normalized_value=phone,display_value=phone,verified_at=NULL WHERE tenant_id=ctx.tenant_id AND person_id=current_student.guardian_person_id AND kind='phone' AND is_primary AND display_value<>phone;
     UPDATE student_lifecycle.student_profile SET version=version+1,updated_at=clock_timestamp() WHERE tenant_id=ctx.tenant_id AND student_profile_id=profile_value RETURNING version INTO current_version;
     INSERT INTO platform.operator_domain_command_receipt(tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id)
     VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,'sis.office.student.correct',p_key,payload_hash,profile_value,jsonb_build_object('ok',true,'id',profile_value,'version',current_version::text,'replayed',false),gen_random_uuid());
     INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata)
     VALUES(ctx.tenant_id,ctx.account_id,'sis.office.student.corrected','student_profile',profile_value::text,gen_random_uuid()::text,jsonb_build_object('campusId',ctx.campus_id,'fromVersion',expected_version,'toVersion',current_version));
   EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
   END;
   RETURN jsonb_build_object('ok',true,'id',profile_value,'version',current_version::text,'replayed',false);
 END IF;
 BEGIN
   section_id_value := (p_payload->>'sectionId')::uuid;
   admission_date := (p_payload->>'admissionDate')::date;
   birth_date := NULLIF(p_payload->>'birthDate','')::date;
   roll_value := (p_payload->>'roll')::integer;
 EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range THEN
   RETURN jsonb_build_object('ok',false,'reason','invalid');
 END;
 student_number := btrim(p_payload->>'studentNumber');
 given := btrim(p_payload->>'givenName');
 family := COALESCE(btrim(p_payload->>'familyName'),'');
 guardian_name := btrim(p_payload->>'guardianName');
 phone := btrim(p_payload->>'phone');
 IF section_id_value IS NULL OR admission_date IS NULL OR roll_value IS NULL OR roll_value <= 0
   OR student_number IS NULL OR student_number !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$'
   OR given IS NULL OR length(given) NOT BETWEEN 1 AND 120 OR length(family)>120
   OR guardian_name IS NULL OR length(guardian_name) NOT BETWEEN 1 AND 180
   OR phone IS NULL OR phone !~ '^[+]?[0-9]{7,16}$'
   OR admission_date > (clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date
   OR (birth_date IS NOT NULL AND birth_date >= admission_date) THEN
   RETURN jsonb_build_object('ok',false,'reason','invalid');
 END IF;
 payload_hash := encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text || '|office|' || ctx.campus_id::text || '|' || p_key,0));
 SELECT * INTO previous FROM platform.operator_domain_command_receipt r
 WHERE r.tenant_id=ctx.tenant_id AND r.campus_id=ctx.campus_id AND r.command_type='sis.office.student.register' AND r.idempotency_key=p_key
 AND (r.membership_id=ctx.membership_id OR p_key LIKE 'office-import:%');
 IF FOUND THEN
   IF previous.request_hash<>payload_hash THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
   RETURN previous.response_body || jsonb_build_object('replayed',true);
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text || '|student-number|' || lower(student_number),0));
 IF EXISTS (SELECT 1 FROM student_lifecycle.profile_identifier i WHERE i.tenant_id=ctx.tenant_id AND i.profile_kind='student' AND i.identifier_value::text ILIKE student_number AND lower(i.identifier_value::text)=lower(student_number) AND i.effective_to IS NULL) THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
 SELECT s.section_id,s.academic_year_id,s.capacity,m.program_version_id,m.grade_level_id INTO placement
 FROM student_lifecycle.basic_section_placement m
 JOIN academics.class_section s USING (tenant_id,section_id)
 JOIN academics.academic_year y USING (tenant_id,academic_year_id)
 JOIN academics.program_version p ON p.tenant_id=m.tenant_id AND p.program_version_id=m.program_version_id
 JOIN academics.program_grade_level_identity g ON g.tenant_id=m.tenant_id AND g.grade_level_id=m.grade_level_id AND g.program_version_id=m.program_version_id
 JOIN academics.course_version c ON c.tenant_id=s.tenant_id AND c.course_version_id=s.course_version_id AND c.curriculum_version_id=p.curriculum_version_id
 WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND s.section_id=section_id_value
 AND s.publication_state='published' AND y.publication_state='published' AND p.publication_state='published'
 AND admission_date BETWEEN y.starts_on AND y.ends_on
 FOR UPDATE OF s;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 IF (SELECT count(*) FROM academics.section_roster WHERE tenant_id=ctx.tenant_id AND section_id=section_id_value AND left_on IS NULL)>=placement.capacity THEN
   RETURN jsonb_build_object('ok',false,'reason','conflict');
 END IF;
 BEGIN
   INSERT INTO people.person(tenant_id,person_id,date_of_birth) VALUES (ctx.tenant_id,person_value,birth_date),(ctx.tenant_id,guardian_value,NULL);
   INSERT INTO people.person_name(tenant_id,person_id,usage,given_name,family_name,effective_from)
   VALUES (ctx.tenant_id,person_value,'legal',given,family,admission_date),(ctx.tenant_id,guardian_value,'legal',guardian_name,'',admission_date);
   INSERT INTO people.contact_point(tenant_id,person_id,kind,normalized_value,display_value,is_primary) VALUES(ctx.tenant_id,guardian_value,'phone',phone,phone,true);
   INSERT INTO people.person_relationship(tenant_id,subject_person_id,related_person_id,relationship_type,effective_from)
   VALUES(ctx.tenant_id,person_value,guardian_value,'guardian',admission_date);
   INSERT INTO student_lifecycle.student_profile(tenant_id,student_profile_id,person_id,status) VALUES(ctx.tenant_id,profile_value,person_value,'active');
   INSERT INTO student_lifecycle.student_status_history(tenant_id,student_profile_id,status,reason_code,effective_from) VALUES(ctx.tenant_id,profile_value,'active','office-registration',admission_date);
   INSERT INTO student_lifecycle.profile_identifier(tenant_id,profile_kind,profile_id,identifier_type,identifier_value,campus_id,effective_from)
   VALUES(ctx.tenant_id,'student',profile_value,'school-student-number',student_number,ctx.campus_id,admission_date);
   INSERT INTO student_lifecycle.enrollment(tenant_id,enrollment_id,student_profile_id,campus_id,program_id,academic_year_id,grade_level_id,status,effective_from,idempotency_key)
   VALUES(ctx.tenant_id,enrollment_value,profile_value,ctx.campus_id,placement.program_version_id,placement.academic_year_id,placement.grade_level_id,'active',admission_date,'office:'||profile_value::text);
   INSERT INTO student_lifecycle.enrollment_status_history(tenant_id,enrollment_id,status,effective_from,reason_code) VALUES(ctx.tenant_id,enrollment_value,'active',admission_date,'office-registration');
   INSERT INTO student_lifecycle.placement_history(tenant_id,enrollment_id,campus_id,program_id,academic_year_id,grade_level_id,effective_from,reason_code)
   VALUES(ctx.tenant_id,enrollment_value,ctx.campus_id,placement.program_version_id,placement.academic_year_id,placement.grade_level_id,admission_date,'office-registration');
   INSERT INTO student_lifecycle.admission_history(tenant_id,student_profile_id,admitted_at,admission_type) VALUES(ctx.tenant_id,profile_value,admission_date,'new');
   INSERT INTO academics.section_roster(tenant_id,section_id,student_profile_id,enrollment_id,joined_on,roll_number)
   VALUES(ctx.tenant_id,section_id_value,profile_value,enrollment_value,admission_date,roll_value);
   INSERT INTO platform.operator_domain_command_receipt(tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id)
   VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,'sis.office.student.register',p_key,payload_hash,profile_value,jsonb_build_object('ok',true,'id',profile_value,'replayed',false),gen_random_uuid());
   INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata)
   VALUES(ctx.tenant_id,ctx.account_id,'sis.office.student.registered','student_profile',profile_value::text,gen_random_uuid()::text,jsonb_build_object('campusId',ctx.campus_id,'enrollmentId',enrollment_value));
 EXCEPTION WHEN unique_violation THEN
   RETURN jsonb_build_object('ok',false,'reason','conflict');
 END;
 RETURN jsonb_build_object('ok',true,'id',profile_value,'replayed',false);
END
$fn$;
REVOKE ALL ON FUNCTION platform.basic_office_students(uuid,text,jsonb,text) FROM PUBLIC, app_runtime;
GRANT EXECUTE ON FUNCTION platform.basic_office_students(uuid,text,jsonb,text) TO app_production_runtime;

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

  IF executable_security_definer_count <> 21 THEN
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

INSERT INTO platform.schema_migration(migration_id,stream_id,description)
VALUES ('202612020001_BASIC-01_office_registration','BASIC-01','Scoped office registration and roster')
ON CONFLICT (migration_id) DO NOTHING;
