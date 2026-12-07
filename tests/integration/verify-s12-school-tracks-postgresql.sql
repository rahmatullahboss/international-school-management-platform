\set ON_ERROR_STOP on
-- S12: disposable PostgreSQL18, real signed Basic Setup domain end-to-end.
-- No production school data, migration, tenant account or role is changed.
-- This runs AFTER the canonical base fixture and existing E2E checks.
SET ROLE app_production_runtime;
DO $s12$
DECLARE
  admin uuid := '99300000-0000-4000-8000-000000000008';
  low uuid := '99300000-0000-4000-8000-000000000009';
  teacher uuid := '99300000-0000-4000-8000-000000000020';
  multi uuid := '97000000-0000-4000-8000-000000000099';
  source jsonb;
  result jsonb;
  year_id text;
  term_id text;
  start_on date;
  curr_id text;
  pg_id text;
  grade_id text;
  co_id text;
  section_id text;
  prev_program text;
  prev_grade_id text;
  second_course text;
  original_program text;
  original_course text;
  curr_code text;
  program_code text;
  course_code text;
  section_code text;
  track_name text;
  tracks text[] := ARRAY['General','Noorani','Alia','Hifz','KG','Qawmi','English','Vocational'];
  course_ids text[] := ARRAY[]::text[];
  before_c int;
  before_p int;
  before_co int;
  before_s int;
  i int;
BEGIN
  source := platform.basic_school_setup(admin,'list','{}'::jsonb,'');
  IF source->>'ok' IS DISTINCT FROM 'true'
    OR jsonb_array_length(source->'years') < 1
    OR jsonb_array_length(source->'terms') < 1
    OR jsonb_array_length(source->'curricula') < 1
    OR jsonb_array_length(source->'sections') < 1
  THEN RAISE EXCEPTION 'S12 canonical setup baseline unavailable: %',source; END IF;
  before_c := jsonb_array_length(source->'curricula');
  before_p := jsonb_array_length(source->'programs');
  before_co := jsonb_array_length(source->'courses');
  before_s := jsonb_array_length(source->'sections');
  original_program := source->'programs'->0->>'id';
  original_course := source->'courses'->0->>'id';
  -- Other source-verified modules may create a later calendar year that has
  -- no term. Select a real published year/term pair rather than assuming
  -- list.years[0] is the school teaching year.
  SELECT term->>'yearId',term->>'id', (year_data->>'startsOn')::date
  INTO year_id,term_id,start_on
  FROM jsonb_array_elements(source->'terms') term
  JOIN LATERAL jsonb_array_elements(source->'years') year_data
    ON year_data->>'id'=term->>'yearId'
  ORDER BY term->>'startsOn' ASC LIMIT 1;
  IF term_id IS NULL OR start_on IS NULL
  THEN RAISE EXCEPTION 'S12 canonical published year/term pair missing'; END IF;

  result:=platform.basic_school_setup(low,'curriculum',
    jsonb_build_object('code','S12DENY1','name','Invalid low assurance','startsOn',start_on),
    's12-low-access');
  IF result->>'reason' IS DISTINCT FROM 'permission-denied'
  THEN RAISE EXCEPTION 'S12 AAL1 wrote curriculum: %',result; END IF;
  result:=platform.basic_school_setup(teacher,'course',
    jsonb_build_object('code','S12DENY2','name','Invalid teacher','curriculumId',source->'curricula'->0->>'id'),
    's12-teacher-access');
  IF result->>'reason' IS DISTINCT FROM 'permission-denied'
  THEN RAISE EXCEPTION 'S12 teacher wrote curriculum course: %',result; END IF;
  result:=platform.basic_school_setup(multi,'curriculum',
    jsonb_build_object('code','S12DENY3','name','Invalid multi-campus','startsOn',start_on),
    's12-multicampus-access');
  IF result->>'reason' IS DISTINCT FROM 'tenant-admin-required'
  THEN RAISE EXCEPTION 'S12 other campus created tenant master: %',result; END IF;

  FOR i IN 1..8 LOOP
    track_name:=tracks[i];
    curr_code:='S12CV'||lpad(i::text,2,'0');
    program_code:='S12PG'||lpad(i::text,2,'0');
    course_code:='S12CO'||lpad(i::text,2,'0');
    section_code:='S12SC'||lpad(i::text,2,'0');

    result:=platform.basic_school_setup(admin,'curriculum',
      jsonb_build_object('code',curr_code,'name',track_name,'startsOn',start_on),
      's12-track-curr-'||i);
    IF result->>'ok' IS DISTINCT FROM 'true'
    THEN RAISE EXCEPTION 'S12 % curriculum: %',track_name,result; END IF;
    curr_id:=result->>'id';


    IF i=1 THEN
      result:=platform.basic_school_setup(admin,'curriculum',
        jsonb_build_object('code',curr_code,'name',track_name,'startsOn',start_on),
        's12-track-curr-'||i);
      IF result->>'replayed' IS DISTINCT FROM 'true' OR result->>'id'<>curr_id
      THEN RAISE EXCEPTION 'S12 curriculum replay failed: %',result; END IF;
      result:=platform.basic_school_setup(admin,'curriculum',
        jsonb_build_object('code',curr_code,'name','Forged changed name','startsOn',start_on),
        's12-track-curr-'||i);
      IF result->>'reason' IS DISTINCT FROM 'conflict'
      THEN RAISE EXCEPTION 'S12 changed idempotency admitted: %',result; END IF;
    END IF;

    result:=platform.basic_school_setup(admin,'program',
      jsonb_build_object('code',program_code,'name',track_name||' Program',
        'curriculumId',curr_id,'grades',jsonb_build_array('Level 1')),
      's12-track-program-'||i);
    IF result->>'ok' IS DISTINCT FROM 'true'
    THEN RAISE EXCEPTION 'S12 % program: %',track_name,result; END IF;
    pg_id:=result->>'id';

    source:=platform.basic_school_setup(admin,'list','{}'::jsonb,'');
    SELECT grade->>'id' INTO grade_id
    FROM jsonb_array_elements(source->'programs') p
    CROSS JOIN LATERAL jsonb_array_elements(p->'grades') grade
    WHERE p->>'id'=pg_id AND grade->>'name'='Level 1';
    IF grade_id IS NULL THEN RAISE EXCEPTION 'S12 % grade identity not published',track_name; END IF;

    result:=platform.basic_school_setup(admin,'course',
      jsonb_build_object('code',course_code,'name','Common Study','curriculumId',curr_id),
      's12-track-course-'||i);
    IF result->>'ok' IS DISTINCT FROM 'true'
    THEN RAISE EXCEPTION 'S12 % scoped course: %',track_name,result; END IF;
    co_id:=result->>'id';
    course_ids:=array_append(course_ids,co_id);

    result:=platform.basic_school_setup(admin,'section',
      jsonb_build_object('code',section_code,'name','Level 1 - '||track_name,
        'courseId',co_id,'termId',term_id,'programId',pg_id,
        'gradeId',grade_id,'capacity',20+i),
      's12-track-section-'||i);
    IF result->>'ok' IS DISTINCT FROM 'true'
    THEN RAISE EXCEPTION 'S12 % section: %',track_name,result; END IF;
    section_id:=result->>'id';
    IF i=1 THEN prev_program:=pg_id;prev_grade_id:=grade_id; END IF;
    IF i=2 THEN second_course:=co_id; END IF;
    IF i=8 THEN
      result:=platform.basic_school_setup(admin,'section',
        jsonb_build_object('code',section_code,'name','Level 1 - '||track_name,
          'courseId',co_id,'termId',term_id,'programId',pg_id,
          'gradeId',grade_id,'capacity',20+i),
        's12-track-section-'||i);
      IF result->>'replayed' IS DISTINCT FROM 'true' OR result->>'id'<>section_id
      THEN RAISE EXCEPTION 'S12 section replay invalid: %',result; END IF;
    END IF;
  END LOOP;

  result:=platform.basic_school_setup(admin,'list','{}'::jsonb,'');
  IF result->>'ok' IS DISTINCT FROM 'true'
    OR jsonb_array_length(result->'curricula')<>before_c+8
    OR jsonb_array_length(result->'programs')<>before_p+8
    OR jsonb_array_length(result->'courses')<>before_co+8
    OR jsonb_array_length(result->'sections')<>before_s+8
  THEN RAISE EXCEPTION 'S12 canonical eight-track readback mismatch: %',result; END IF;
  IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(result->'programs') p WHERE p->>'id'=original_program)
    OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(result->'courses') c WHERE c->>'id'=original_course)
  THEN RAISE EXCEPTION 'S12 original school master identity was overwritten'; END IF;
  IF (SELECT count(DISTINCT c->>'curriculumId')
      FROM jsonb_array_elements(result->'courses') c
      WHERE c->>'id'=ANY(course_ids))<>8
    OR (SELECT count(DISTINCT c->>'name')
      FROM jsonb_array_elements(result->'courses') c
      WHERE c->>'id'=ANY(course_ids))<>1
  THEN RAISE EXCEPTION 'S12 shared subject names not separately scoped'; END IF;

  -- Intentional wrong curriculum mapping must not create a ninth section.
  result:=platform.basic_school_setup(admin,'section',
    jsonb_build_object('code','S12BADSEC','name','Forged mixed track',
      'courseId',second_course,'termId',term_id,'programId',prev_program,
      'gradeId',prev_grade_id,
      'capacity',20),
    's12-cross-track-section');
  IF result->>'reason' IS DISTINCT FROM 'scope-not-found'
  THEN RAISE EXCEPTION 'S12 cross-curriculum section permitted: %',result; END IF;

  result:=platform.basic_school_setup(admin,'section',
    jsonb_build_object('code','S12BADTEN','name','Other tenant course',
      'courseId','99000000-0000-4000-8000-000000000009',
      'termId',term_id,'programId',prev_program,
      'gradeId',prev_grade_id,
      'capacity',20),
    's12-cross-tenant-section');
  IF result->>'reason' IS DISTINCT FROM 'scope-not-found'
  THEN RAISE EXCEPTION 'S12 foreign tenant section created: %',result; END IF;

  result:=platform.basic_school_setup(admin,'list','{}'::jsonb,'');
  IF jsonb_array_length(result->'sections')<>before_s+8
  THEN RAISE EXCEPTION 'S12 denied command changed section count'; END IF;
  result:=platform.basic_school_setup(teacher,'list','{}'::jsonb,'');
  IF result->>'reason' IS DISTINCT FROM 'permission-denied'
  THEN RAISE EXCEPTION 'S12 teacher readback permitted'; END IF;
END $s12$;
RESET ROLE;

-- Catalog check outside restricted app role, without granting that role table access.
DO $catalog$
DECLARE
  tenant uuid:='99300000-0000-4000-8000-000000000001';
  found_tracks integer;
  found_programs integer;
  found_subjects integer;
  found_sections integer;
BEGIN
  SELECT count(*) INTO found_tracks FROM academics.curriculum_version
    WHERE tenant_id=tenant AND curriculum_key LIKE 'S12CV%';
  SELECT count(*) INTO found_programs FROM academics.program_version
    WHERE tenant_id=tenant AND program_key LIKE 'S12PG%';
  SELECT count(*) INTO found_subjects FROM academics.course_version
    WHERE tenant_id=tenant AND course_key LIKE 'S12CO%';
  SELECT count(*) INTO found_sections FROM academics.class_section
    WHERE tenant_id=tenant AND section_code LIKE 'S12SC%';
  IF found_tracks<>8 OR found_programs<>8 OR found_subjects<>8 OR found_sections<>8
  THEN RAISE EXCEPTION 'S12 canonical catalog count mismatch: curricula %, programs %, courses %, sections %',
    found_tracks,found_programs,found_subjects,found_sections; END IF;
  IF EXISTS(SELECT 1 FROM academics.curriculum_version
    WHERE tenant_id<>tenant AND curriculum_key LIKE 'S12CV%')
    OR EXISTS(SELECT 1 FROM academics.class_section
      WHERE tenant_id<>tenant AND section_code LIKE 'S12SC%')
  THEN RAISE EXCEPTION 'S12 tenant contamination'; END IF;
  IF has_table_privilege('app_production_runtime','academics.curriculum_version','SELECT')
    OR has_table_privilege('app_production_runtime','academics.class_section','INSERT')
  THEN RAISE EXCEPTION 'S12 restricted runtime has raw academic table access'; END IF;
  IF (SELECT count(*) FROM student_lifecycle.basic_section_placement m
      JOIN academics.class_section s ON s.tenant_id=m.tenant_id AND s.section_id=m.section_id
      WHERE s.tenant_id=tenant AND s.section_code LIKE 'S12SC%')<>8
  THEN RAISE EXCEPTION 'S12 new sections not linked to their exact grade/program identities'; END IF;
  IF EXISTS(SELECT 1 FROM academics.staff_assignment a
      JOIN academics.class_section s ON s.tenant_id=a.tenant_id AND s.section_id=a.section_id
      WHERE s.tenant_id=tenant AND s.section_code LIKE 'S12SC%')
  THEN RAISE EXCEPTION 'S12 incorrectly auto-assigned teachers'; END IF;
  IF (SELECT count(*) FROM platform.operator_domain_command_receipt
      WHERE tenant_id=tenant AND idempotency_key LIKE 's12-track-%')<>32
    OR EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt
      WHERE tenant_id=tenant AND idempotency_key LIKE 's12-cross-%')
  THEN RAISE EXCEPTION 'S12 signed command receipts do not match exact accepted writes'; END IF;
END $catalog$;
SELECT 'S12 isolated PostgreSQL 18 eight-track canonical signed writer, replay, tenant/curriculum negative security and catalog readback PASS' AS result;
