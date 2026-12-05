-- BASIC-25: additive, campus-scoped student search and deterministic server pagination.
-- Keep BASIC-01 register/edit and the old bounded list function unchanged.
CREATE FUNCTION platform.basic_office_students_page(p_session uuid, p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, platform, iam, tenancy, people, academics, student_lifecycle, audit, pg_temp
AS $fn$
DECLARE
  ctx record;
  search_text text;
  section_value uuid;
  page_value integer;
  total_value bigint;
  section_items jsonb;
  student_items jsonb;
BEGIN
  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_payload) AS k(key)
                WHERE k.key NOT IN ('search', 'page', 'sectionId'))
     OR COALESCE(jsonb_typeof(p_payload->'search'), 'string') <> 'string'
     OR COALESCE(jsonb_typeof(p_payload->'sectionId'), 'string') <> 'string'
     OR COALESCE(jsonb_typeof(p_payload->'page'), 'number') NOT IN ('number', 'string')
  THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid');
  END IF;

  search_text := btrim(COALESCE(p_payload->>'search', ''));
  IF length(search_text) > 120
    OR COALESCE(p_payload->>'page','1') !~ '^[1-9][0-9]{0,4}$'
    OR (p_payload ? 'sectionId' AND COALESCE(p_payload->>'sectionId','') <> ''
        AND (p_payload->>'sectionId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
  THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid');
  END IF;
  page_value := COALESCE(p_payload->>'page','1')::integer;
  IF page_value > 10000 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid');
  END IF;
  section_value := NULLIF(p_payload->>'sectionId','')::uuid;

  SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
  IF ctx.campus_id IS NULL OR NOT COALESCE(
      (iam.evaluate_browser_permission(p_session,'sis.office.register')->>'allowed')::boolean, false
    ) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'permission-denied');
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id',s.section_id,'label',s.section_title,'year',y.year_name
    ) ORDER BY y.year_name,s.section_title),'[]'::jsonb)
  INTO section_items
  FROM student_lifecycle.basic_section_placement m
  JOIN academics.class_section s USING (tenant_id,section_id)
  JOIN academics.academic_year y USING (tenant_id,academic_year_id)
  WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id
    AND s.publication_state='published' AND y.publication_state='published';

  WITH matched AS MATERIALIZED (
    SELECT p.student_profile_id AS id, r.roster_entry_id AS "rosterId",
      i.identifier_value::text AS "studentNumber",
      COALESCE(n.given_name,'') AS "givenName",
      COALESCE(n.family_name,'') AS "familyName",
      COALESCE(g.given_name,'') AS "guardianName",
      COALESCE(c.display_value,'') AS phone,
      r.roll_number AS roll,
      s.section_title AS section,
      e.effective_from AS "admissionDate",
      p.version::text AS version,
      pp.date_of_birth AS "birthDate",
      (guardian.person_id IS NOT NULL AND n.person_name_id IS NOT NULL
       AND g.person_name_id IS NOT NULL AND c.contact_point_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM student_lifecycle.basic_section_placement m
                   WHERE m.tenant_id=r.tenant_id AND m.section_id=r.section_id)) AS editable
    FROM academics.section_roster r
    JOIN student_lifecycle.student_profile p
      ON p.tenant_id=r.tenant_id AND p.student_profile_id=r.student_profile_id
    JOIN student_lifecycle.enrollment e
      ON e.tenant_id=r.tenant_id AND e.enrollment_id=r.enrollment_id
      AND e.student_profile_id=p.student_profile_id
    JOIN people.person pp ON pp.tenant_id=p.tenant_id AND pp.person_id=p.person_id
    LEFT JOIN LATERAL (
      SELECT i.identifier_value FROM student_lifecycle.profile_identifier i
      WHERE i.tenant_id=p.tenant_id AND i.profile_id=p.student_profile_id
        AND i.profile_kind='student'
        AND (i.campus_id IS NULL OR i.campus_id=ctx.campus_id)
        AND i.effective_to IS NULL
      ORDER BY (i.identifier_type='school-student-number') DESC,
        i.effective_from DESC, i.profile_identifier_id LIMIT 1
    ) i ON true
    LEFT JOIN people.person_name n ON n.tenant_id=p.tenant_id
      AND n.person_id=p.person_id AND n.usage='legal' AND n.effective_to IS NULL
    LEFT JOIN LATERAL (
      SELECT rel.related_person_id AS person_id
      FROM people.person_relationship rel
      WHERE rel.tenant_id=p.tenant_id AND rel.subject_person_id=p.person_id
        AND rel.relationship_type='guardian' AND rel.effective_to IS NULL
      ORDER BY rel.relationship_id LIMIT 1
    ) guardian ON true
    LEFT JOIN people.person_name g ON g.tenant_id=p.tenant_id
      AND g.person_id=guardian.person_id AND g.usage='legal' AND g.effective_to IS NULL
    LEFT JOIN LATERAL (
      SELECT cp.contact_point_id,cp.display_value
      FROM people.contact_point cp
      WHERE cp.tenant_id=p.tenant_id AND cp.person_id=guardian.person_id
        AND cp.kind='phone' AND cp.is_primary
      ORDER BY cp.contact_point_id LIMIT 1
    ) c ON true
    JOIN academics.class_section s ON s.tenant_id=r.tenant_id AND s.section_id=r.section_id
    WHERE r.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id
      AND e.campus_id=ctx.campus_id AND e.status='active'
      AND e.effective_to IS NULL AND p.status='active' AND r.left_on IS NULL
      AND (section_value IS NULL OR s.section_id=section_value)
      AND (search_text='' OR
        position(lower(search_text) in lower(COALESCE(i.identifier_value::text,''))) > 0 OR
        position(lower(search_text) in lower(concat_ws(' ',n.given_name,n.family_name))) > 0 OR
        position(lower(search_text) in lower(COALESCE(g.given_name,''))) > 0 OR
        position(search_text in COALESCE(c.display_value,'')) > 0 OR
        r.roll_number::text=search_text)
  ),
  counted AS (SELECT count(*) AS total FROM matched),
  page_rows AS (
    SELECT * FROM matched
    ORDER BY "studentNumber" NULLS LAST,id,"rosterId"
    LIMIT 25 OFFSET ((page_value-1)*25)
  ),
  results AS (
    SELECT COALESCE(
      jsonb_agg(to_jsonb(pr) ORDER BY pr."studentNumber" NULLS LAST,pr.id,pr."rosterId"),
      '[]'::jsonb
    ) AS students FROM page_rows pr
  )
  SELECT counted.total,results.students INTO total_value,student_items
  FROM counted CROSS JOIN results;

  RETURN jsonb_build_object(
    'ok',true,'sections',section_items,'students',student_items,
    'pagination',jsonb_build_object(
      'page',page_value,'pageSize',25,'total',total_value,
      'hasMore',total_value>(page_value::bigint*25)
    )
  );
END
$fn$;
REVOKE ALL ON FUNCTION platform.basic_office_students_page(uuid,jsonb) FROM PUBLIC, app_runtime;
GRANT EXECUTE ON FUNCTION platform.basic_office_students_page(uuid,jsonb) TO app_production_runtime;
-- Account for the single newly granted, reviewed SECURITY DEFINER read function.
-- Keep all the original credential checks and forbidden direct-grant checks intact.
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

  IF executable_security_definer_count <> 52 THEN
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
VALUES ('202612050001_BASIC-25_office_student_pagination','BASIC-25',
        'Campus-scoped student pagination and safe phone/roll/name search')
ON CONFLICT (migration_id) DO NOTHING;
