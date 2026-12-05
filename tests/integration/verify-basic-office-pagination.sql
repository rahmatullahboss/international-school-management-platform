\set ON_ERROR_STOP on
-- Runs only against the disposable PostgreSQL 18 office fixture.
-- A second large class proves that search can reach beyond the original 100-row bound.
INSERT INTO academics.class_section (
  tenant_id,section_id,course_version_id,academic_year_id,term_id,campus_id,
  section_code,section_title,capacity,publication_state
) VALUES (
  '95000000-0000-4000-8000-000000000001',
  '96000000-0000-4000-8000-000000000017',
  '96000000-0000-4000-8000-000000000014',
  '96000000-0000-4000-8000-000000000010',
  '96000000-0000-4000-8000-000000000011',
  '95000000-0000-4000-8000-000000000003',
  'QA-BULK','QA Bulk Class',200,'published'
);
INSERT INTO student_lifecycle.basic_section_placement (
  tenant_id,section_id,program_version_id,grade_level_id
)
SELECT tenant_id,'96000000-0000-4000-8000-000000000017',program_version_id,grade_level_id
FROM student_lifecycle.basic_section_placement
WHERE tenant_id='95000000-0000-4000-8000-000000000001'
  AND section_id='96000000-0000-4000-8000-000000000015';

SET ROLE app_production_runtime;
DO $test$
DECLARE
  session_id uuid:='96000000-0000-4000-8000-000000000001';
  section_id uuid:='96000000-0000-4000-8000-000000000017';
  i integer;
  response jsonb;
  first_page jsonb;
  second_page jsonb;
  third_page jsonb;
  expected_total integer;
BEGIN
  FOR i IN 1..105 LOOP
    response := platform.basic_office_students(
      session_id,'register',
      jsonb_build_object(
        'sectionId',section_id,'admissionDate',current_date::text,
        'birthDate','','roll',i,
        'studentNumber','BULK-'||lpad(i::text,4,'0'),
        'givenName','Bulk Student '||i,'familyName','',
        'guardianName','Guardian '||i,
        'phone','017'||lpad(i::text,8,'0')
      ),
      'bulk-registration-'||i
    );
    IF response->>'ok' IS DISTINCT FROM 'true' THEN
      RAISE EXCEPTION 'fixture registration %: %',i,response;
    END IF;
  END LOOP;

  first_page:=platform.basic_office_students_page(session_id,'{"page":1}'::jsonb);
  second_page:=platform.basic_office_students_page(session_id,'{"page":2}'::jsonb);
  third_page:=platform.basic_office_students_page(session_id,'{"page":3}'::jsonb);
  expected_total:=108; -- 105 bulk + 3 canonical office-fixture students.
  IF (first_page->'pagination'->>'total')::integer<>expected_total
    OR jsonb_array_length(first_page->'students')<>25
    OR jsonb_array_length(second_page->'students')<>25
    OR jsonb_array_length(third_page->'students')<>25
    OR first_page->'pagination'->>'hasMore' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'pagination failed: %,%,%',first_page,second_page,third_page;
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(first_page->'students') a
    JOIN jsonb_array_elements(second_page->'students') b
      ON a->>'rosterId'=b->>'rosterId'
  ) THEN RAISE EXCEPTION 'pagination yielded duplicate rows'; END IF;

  response:=platform.basic_office_students_page(
    session_id,jsonb_build_object('page',1,'sectionId',section_id)
  );
  IF (response->'pagination'->>'total')::integer<>105
    OR jsonb_array_length(response->'sections')<>2 THEN
    RAISE EXCEPTION 'section scope/filter incorrect: %',response;
  END IF;
  response:=platform.basic_office_students_page(
    session_id,'{"page":1,"search":"BULK-0105"}'::jsonb
  );
  IF (response->'pagination'->>'total')::integer<>1
    OR response->'students'->0->>'studentNumber' IS DISTINCT FROM 'BULK-0105' THEN
    RAISE EXCEPTION 'search outside legacy 100: %',response;
  END IF;
  response:=platform.basic_office_students_page(
    session_id,'{"page":1,"search":"01700000105"}'::jsonb
  );
  IF (response->'pagination'->>'total')::integer<>1 THEN
    RAISE EXCEPTION 'phone search failed: %',response;
  END IF;
  response:=platform.basic_office_students_page(
    session_id,jsonb_build_object('page',1,'sectionId',section_id,'search','105')
  );
  IF (response->'pagination'->>'total')::integer<>1 THEN
    RAISE EXCEPTION 'roll search failed: %',response;
  END IF;

  response:=platform.basic_office_students_page(
    session_id,jsonb_build_object('page',1,'sectionId','96000000-0000-4000-8000-000000000016')
  );
  IF (response->'pagination'->>'total')::integer<>0 OR
     jsonb_array_length(response->'students')<>0 THEN
    RAISE EXCEPTION 'cross-campus read leaked: %',response;
  END IF;
  response:=platform.basic_office_students_page(
    '96000000-0000-4000-8000-000000000002','{"page":1}'::jsonb
  );
  IF response->>'reason' IS DISTINCT FROM 'permission-denied' THEN
    RAISE EXCEPTION 'permission scope: %',response;
  END IF;
  response:=platform.basic_office_students_page(
    session_id,'{"page":10001}'::jsonb
  );
  IF response->>'reason' IS DISTINCT FROM 'invalid' THEN
    RAISE EXCEPTION 'unbounded page accepted';
  END IF;
  response:=platform.basic_office_students_page(
    session_id,'{"page":1,"tenantId":"other"}'::jsonb
  );
  IF response->>'reason' IS DISTINCT FROM 'invalid' THEN
    RAISE EXCEPTION 'caller-supplied tenant accepted';
  END IF;
  response:=platform.basic_office_students_page(session_id,'{"page":9999}'::jsonb);
  IF response->'pagination'->>'total' IS DISTINCT FROM '108'
      OR jsonb_array_length(response->'students')<>0 THEN
    RAISE EXCEPTION 'out-of-range empty page incorrect: %',response;
  END IF;
END $test$;
RESET ROLE;
SELECT 'BASIC-25 page size, deterministic sorting, >100 rows, phone/roll, campus/permission and validation PASS' AS result;
