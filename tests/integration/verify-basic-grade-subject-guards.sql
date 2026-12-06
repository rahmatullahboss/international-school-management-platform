\set ON_ERROR_STOP on
-- Synthetic signed-session test; run after BASIC-27 and grade-subject policy setup.
SET ROLE app_production_runtime;
DO $test$
DECLARE
 admin uuid:='99300000-0000-4000-8000-000000000008';
 pgm uuid; grade uuid; curriculum uuid; section_value uuid; term_value uuid;
 science uuid; exam_value uuid; result jsonb; course_choices jsonb;
 day_value date:=(clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date;
BEGIN
 result:=platform.basic_school_setup(admin,'list','{}','');
 SELECT (p.value->>'id')::uuid,(p.value->>'curriculumId')::uuid,(g.value->>'id')::uuid
  INTO pgm,curriculum,grade FROM jsonb_array_elements(result->'programs') p(value)
  CROSS JOIN LATERAL jsonb_array_elements(p.value->'grades') g(value)
  WHERE p.value->>'name'='মাধ্যমিক' AND g.value->>'name'='6';
 SELECT (s.value->>'id')::uuid,(s.value->>'termId')::uuid
  INTO section_value,term_value FROM jsonb_array_elements(result->'sections') s(value)
  WHERE s.value->>'gradeId'=grade::text LIMIT 1;
 IF pgm IS NULL OR grade IS NULL OR section_value IS NULL THEN RAISE EXCEPTION 'missing QA school'; END IF;
 result:=platform.basic_grade_subjects(admin,'read',jsonb_build_object('programId',pgm,'gradeId',grade),'');
 IF result->>'mode'<>'allocated' OR jsonb_array_length(result->'courses')<>2
 THEN RAISE EXCEPTION 'configured policy missing: %',result; END IF;
 result:=platform.basic_school_setup(admin,'course',
  jsonb_build_object('code','SCIS04','name','বিজ্ঞান','curriculumId',curriculum),'s04-science-001');
 IF result->>'ok'<>'true' THEN RAISE EXCEPTION 'third course failed: %',result; END IF;
 science:=(result->>'id')::uuid;
 result:=platform.basic_timetable(admin,'list','{}','');
 SELECT s.value->'courses' INTO course_choices
  FROM jsonb_array_elements(result->'sections') s(value)
  WHERE s.value->>'id'=section_value::text;
 IF course_choices IS NULL OR jsonb_array_length(course_choices)<>2
  OR EXISTS(SELECT 1 FROM jsonb_array_elements(course_choices) c(value)
   WHERE c.value->>'id'=science::text)
 THEN RAISE EXCEPTION 'timetable draft selector exposed forbidden course: %',course_choices; END IF;
 result:=platform.basic_exams(admin,'create',
  jsonb_build_object('sectionId',section_value,'title','S04 Subject Scope Guard'),'s04-exam-create-001');
 IF result->>'ok'<>'true' THEN RAISE EXCEPTION 'exam creation failed: %',result; END IF;
 exam_value:=(result->>'examId')::uuid;
 result:=platform.basic_exams(admin,'subject',
  jsonb_build_object('examId',exam_value,'version',1,'courseId',science,
   'teacherId','99300000-0000-4000-8000-000000000019',
   'date',day_value+3,'startsAt','06:00','endsAt','06:30','maxMarks',100),
  's04-exam-forbidden-001');
 IF result->>'reason'<>'scope-not-found'
 THEN RAISE EXCEPTION 'out-of-policy exam write accepted: %',result; END IF;
 result:=platform.basic_exams(admin,'detail',jsonb_build_object('examId',exam_value),'');
 IF result->>'ok'<>'true' OR EXISTS(
  SELECT 1 FROM jsonb_array_elements(result->'courses') c WHERE c->>'id'=science::text)
 THEN RAISE EXCEPTION 'exam draft selector exposed forbidden course: %',result; END IF;
 result:=platform.basic_timetable(admin,'publish',
  jsonb_build_object('termId',term_value,'name','S04 forbidden science schedule',
   'startsOn',day_value+1,'endsOn',day_value+8,'lines',
    jsonb_build_array(jsonb_build_object('sectionId',section_value,'courseId',science,
     'teacherId','99300000-0000-4000-8000-000000000019',
     'weekday',extract(dow FROM day_value+2)::integer,
     'startsAt','06:00','endsAt','06:40'))),'s04-timetable-forbidden-001');
 IF result->>'reason'<>'scope-not-found'
 THEN RAISE EXCEPTION 'out-of-policy timetable write accepted: %',result; END IF;
END $test$;
RESET ROLE;
SELECT 'Grade-course S04: configured selectors and forged exam/timetable write rejection PASS' AS result;
