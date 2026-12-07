-- BASIC-32 candidate, first slice: frozen allocation and private GPA preview.
-- No grade publication, no runtime executable command and no historical backfill.
CREATE TABLE academics.basic_exam_grade_course_binding (
 tenant_id uuid NOT NULL,
 exam_id uuid NOT NULL,
 policy_id uuid NOT NULL,
 revision bigint NOT NULL CHECK(revision>0),
 bound_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,exam_id),
 FOREIGN KEY(tenant_id,exam_id) REFERENCES academics.basic_exam(tenant_id,exam_id),
 FOREIGN KEY(tenant_id,policy_id,revision)
  REFERENCES academics.basic_grade_course_policy_revision(tenant_id,policy_id,revision)
);
ALTER TABLE academics.basic_exam_grade_course_binding ENABLE ROW LEVEL SECURITY;
ALTER TABLE academics.basic_exam_grade_course_binding FORCE ROW LEVEL SECURITY;
CREATE POLICY exam_grade_course_binding_tenant ON academics.basic_exam_grade_course_binding
 USING(tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK(tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
REVOKE ALL ON academics.basic_exam_grade_course_binding FROM PUBLIC,app_runtime,app_production_runtime;
CREATE TRIGGER basic_exam_grade_course_binding_immutable
 BEFORE UPDATE OR DELETE ON academics.basic_exam_grade_course_binding
 FOR EACH ROW EXECUTE FUNCTION academics.basic_grade_course_revision_immutable();

-- Freeze the actual published S04 revision at the exam's draft->published transition.
-- If there is no S04 allocation, marks can still be entered; numeric GPA preview
-- fails closed as allocation-not-configured. Never infer roles or backdate a binding.
CREATE FUNCTION academics.basic_exam_freeze_grade_course()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog,academics,student_lifecycle,pg_temp AS $freeze$
DECLARE chosen academics.basic_grade_course_policy%ROWTYPE;
 policy_count integer:=0; unassigned_count integer:=0; placement_count integer:=0;
 policy_id_value uuid;
BEGIN
 IF OLD.state='draft' AND NEW.state='published' AND EXISTS(
   SELECT 1 FROM academics.basic_exam_grading_policy_selection s
   WHERE s.tenant_id=NEW.tenant_id AND s.exam_id=NEW.exam_id
 ) THEN
  -- One section can have many student placements. Never select an arbitrary
  -- policy row when they belong to different programs/grade levels.
  SELECT count(*),count(DISTINCT p.policy_id),count(*) FILTER(WHERE p.policy_id IS NULL),
   min(p.policy_id::text)::uuid
  INTO placement_count,policy_count,unassigned_count,policy_id_value
  FROM student_lifecycle.basic_section_placement m
  LEFT JOIN academics.basic_grade_course_policy p ON p.tenant_id=m.tenant_id
   AND p.program_version_id=m.program_version_id AND p.grade_level_id=m.grade_level_id
  WHERE m.tenant_id=NEW.tenant_id AND m.section_id=NEW.section_id;
  IF policy_count>1 OR (policy_count=1 AND unassigned_count>0)
  THEN RAISE EXCEPTION 'ambiguous grade-course allocation for exam publication'; END IF;
  -- No S04 allocation preserves legacy preparation while numeric GPA remains
  -- allocation-not-configured. A single policy is locked before freezing its revision.
  IF policy_count=1 AND placement_count>0 THEN
   SELECT p.* INTO chosen FROM academics.basic_grade_course_policy p
   WHERE p.tenant_id=NEW.tenant_id AND p.policy_id=policy_id_value
   FOR SHARE;
   IF chosen.policy_id IS NOT NULL AND chosen.revision>0 THEN
    IF NOT EXISTS (
      SELECT 1 FROM academics.basic_grade_course_policy_revision r
      WHERE r.tenant_id=NEW.tenant_id AND r.policy_id=chosen.policy_id
       AND r.revision=chosen.revision
    ) THEN RAISE EXCEPTION 'grade-course policy revision missing'; END IF;
    INSERT INTO academics.basic_exam_grade_course_binding(tenant_id,exam_id,policy_id,revision)
     VALUES(NEW.tenant_id,NEW.exam_id,chosen.policy_id,chosen.revision);
   END IF;
  END IF;
 END IF;
 RETURN NEW;
END $freeze$;
REVOKE ALL ON FUNCTION academics.basic_exam_freeze_grade_course()
 FROM PUBLIC,app_runtime,app_production_runtime;
CREATE TRIGGER basic_exam_freeze_grade_course_on_publish
 AFTER UPDATE OF state ON academics.basic_exam
 FOR EACH ROW EXECUTE FUNCTION academics.basic_exam_freeze_grade_course();

-- Private pure arithmetic for already scoped subject outcomes. Use NUMERIC,
-- not floating point, and the immutable policy's actual maximum band point.
CREATE FUNCTION academics.basic_exam_gpa_aggregate(p_config jsonb,p_subjects jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER
SET search_path=pg_catalog,pg_temp AS $gpa$
DECLARE item jsonb; outcome jsonb; role_value text; point numeric;
 core numeric:=0; required_count integer:=0; fourth_count integer:=0;
 failed boolean:=false; incomplete boolean:=false; fourth_point numeric;
 bonus numeric:=0; maximum numeric; threshold_value numeric; cap_value numeric;
BEGIN
 IF p_config->>'mode'='qualitative' THEN RETURN jsonb_build_object('status','not-applicable'); END IF;
 IF p_config->>'mode' IS DISTINCT FROM 'numeric'
  OR jsonb_typeof(p_config->'bands') IS DISTINCT FROM 'array'
  OR jsonb_typeof(p_subjects) IS DISTINCT FROM 'array'
 THEN RETURN jsonb_build_object('status','invalid-policy'); END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_config->'bands') b(v)
   WHERE jsonb_typeof(v->'gradePoint') IS DISTINCT FROM 'number'
      OR (v->>'gradePoint')::numeric NOT BETWEEN 0 AND 10)
 THEN RETURN jsonb_build_object('status','invalid-policy'); END IF;
 SELECT max((v->>'gradePoint')::numeric) INTO maximum
 FROM jsonb_array_elements(p_config->'bands') b(v);
 IF maximum IS NULL THEN RETURN jsonb_build_object('status','invalid-policy'); END IF;
 IF jsonb_typeof(p_config->'optionalBonus')='object' THEN
  IF jsonb_typeof(p_config->'optionalBonus'->'threshold') IS DISTINCT FROM 'number'
   OR jsonb_typeof(p_config->'optionalBonus'->'cap') IS DISTINCT FROM 'number'
  THEN RETURN jsonb_build_object('status','invalid-policy'); END IF;
  threshold_value:=(p_config->'optionalBonus'->>'threshold')::numeric;
  cap_value:=(p_config->'optionalBonus'->>'cap')::numeric;
  IF threshold_value NOT BETWEEN 0 AND 10 OR cap_value NOT BETWEEN 0 AND 10
  THEN RETURN jsonb_build_object('status','invalid-policy'); END IF;
 ELSIF jsonb_typeof(p_config->'optionalBonus') IS DISTINCT FROM 'null' THEN
  RETURN jsonb_build_object('status','invalid-policy');
 END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_subjects) LOOP
  role_value:=item->>'role'; outcome:=item->'outcome';
  IF role_value='required' THEN required_count:=required_count+1;
  ELSIF role_value='fourth' THEN fourth_count:=fourth_count+1;
  ELSE RETURN jsonb_build_object('status','invalid-allocation'); END IF;
  IF outcome->>'status'='incomplete' THEN incomplete:=true; CONTINUE; END IF;
  IF outcome->>'status' IS DISTINCT FROM 'graded'
   OR jsonb_typeof(outcome->'passing') IS DISTINCT FROM 'boolean'
  THEN RETURN jsonb_build_object('status','invalid-score'); END IF;
  IF (outcome->>'passing')::boolean THEN
   IF jsonb_typeof(outcome->'gradePoint') IS DISTINCT FROM 'number'
   THEN RETURN jsonb_build_object('status','invalid-score'); END IF;
   point:=(outcome->>'gradePoint')::numeric;
   IF point NOT BETWEEN 0 AND maximum THEN RETURN jsonb_build_object('status','invalid-score'); END IF;
   IF role_value='required' THEN core:=core+point; ELSE fourth_point:=point; END IF;
  ELSIF role_value='required' THEN failed:=true;
  END IF;
 END LOOP;
 IF required_count=0 OR fourth_count>1 THEN RETURN jsonb_build_object('status','invalid-allocation'); END IF;
 IF incomplete THEN RETURN jsonb_build_object('status','incomplete'); END IF;
 IF failed THEN RETURN jsonb_build_object('status','failed','gpa',NULL); END IF;
 IF fourth_point IS NOT NULL AND threshold_value IS NOT NULL THEN
  bonus:=least(cap_value,greatest(0,fourth_point-threshold_value));
 END IF;
 RETURN jsonb_build_object('status','calculated','gpa',round(least(maximum,(core+bonus)/required_count),2),
  'compulsorySubjects',required_count,'bonus',bonus);
 EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range
 THEN RETURN jsonb_build_object('status','invalid-policy');
END $gpa$;
REVOKE ALL ON FUNCTION academics.basic_exam_gpa_aggregate(jsonb,jsonb)
 FROM PUBLIC,app_runtime,app_production_runtime;

-- Canonical lookup: no caller-supplied roles, grades or policy overrides.
CREATE FUNCTION academics.basic_exam_student_gpa_preview(p_tenant uuid,p_exam uuid,p_student uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path=pg_catalog,academics,gradebook,pg_temp AS $preview$
DECLARE cfg jsonb; binding academics.basic_exam_grade_course_binding%ROWTYPE;
 assigned jsonb; item jsonb; sub_id uuid; outcome jsonb; aggregate jsonb;
 inputs jsonb:='[]'::jsonb; role_value text;
BEGIN
 IF NOT EXISTS(
  SELECT 1 FROM academics.basic_exam e JOIN academics.basic_exam_candidate x
   ON x.tenant_id=e.tenant_id AND x.exam_id=e.exam_id
  WHERE e.tenant_id=p_tenant AND e.exam_id=p_exam AND e.state='published'
   AND x.student_profile_id=p_student
 ) THEN RETURN jsonb_build_object('status','scope-not-found'); END IF;
 SELECT c.config INTO cfg FROM academics.basic_exam_grading_policy_selection s
 JOIN gradebook.school_grading_policy_config c ON c.tenant_id=s.tenant_id AND c.policy_version_id=s.policy_version_id
 JOIN gradebook.grading_policy_version v ON v.tenant_id=s.tenant_id AND v.policy_version_id=s.policy_version_id
 WHERE s.tenant_id=p_tenant AND s.exam_id=p_exam AND v.publication_state='published';
 IF cfg IS NULL THEN RETURN jsonb_build_object('status','not-configured'); END IF;
 IF cfg->>'mode'='qualitative' THEN RETURN jsonb_build_object('status','not-applicable'); END IF;
 IF cfg->>'mode' IS DISTINCT FROM 'numeric' THEN RETURN jsonb_build_object('status','invalid-policy'); END IF;
 SELECT b.* INTO binding FROM academics.basic_exam_grade_course_binding b
 WHERE b.tenant_id=p_tenant AND b.exam_id=p_exam;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','allocation-not-configured'); END IF;
 SELECT r.assignments INTO assigned FROM academics.basic_grade_course_policy_revision r
 WHERE r.tenant_id=binding.tenant_id AND r.policy_id=binding.policy_id AND r.revision=binding.revision;
 IF jsonb_typeof(assigned) IS DISTINCT FROM 'array' THEN RETURN jsonb_build_object('status','invalid-allocation'); END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(assigned) a(v)
   WHERE jsonb_typeof(v->'courseId') IS DISTINCT FROM 'string'
    OR COALESCE(v->>'requirement','') NOT IN ('required','fourth','optional','elective'))
 OR (SELECT count(DISTINCT (v->>'courseId')::uuid) FROM jsonb_array_elements(assigned) a(v))<>jsonb_array_length(assigned)
 THEN RETURN jsonb_build_object('status','invalid-allocation'); END IF;
 -- Optional/elective are explicitly excluded from GPA; only an explicitly
 -- configured fourth subject earns the configured optional bonus.
 FOR item IN SELECT value FROM jsonb_array_elements(assigned) LOOP
  role_value:=item->>'requirement';
  IF role_value NOT IN('required','fourth') THEN CONTINUE; END IF;
  SELECT s.subject_id INTO sub_id FROM academics.basic_exam_subject s
  WHERE s.tenant_id=p_tenant AND s.exam_id=p_exam AND s.course_version_id=(item->>'courseId')::uuid;
  IF sub_id IS NULL THEN outcome:=jsonb_build_object('status','incomplete');
  ELSE outcome:=academics.basic_exam_subject_grade_preview(p_tenant,p_exam,sub_id,p_student); END IF;
  inputs:=inputs||jsonb_build_array(jsonb_build_object('role',role_value,'courseId',item->>'courseId',
    'subjectId',sub_id,'outcome',outcome));
 END LOOP;
 aggregate:=academics.basic_exam_gpa_aggregate(cfg,inputs);
 RETURN aggregate||jsonb_build_object('allocationPolicyId',binding.policy_id,'allocationRevision',binding.revision,
   'studentId',p_student,'subjectEvidence',inputs,'snapshotPublished',false);
 EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range
 THEN RETURN jsonb_build_object('status','invalid-allocation');
END $preview$;
REVOKE ALL ON FUNCTION academics.basic_exam_student_gpa_preview(uuid,uuid,uuid)
 FROM PUBLIC,app_runtime,app_production_runtime;

INSERT INTO platform.schema_migration(migration_id,stream_id,description)
VALUES('202612060007_BASIC-32_frozen_gpa_preview','BASIC-32','Freeze S04 exam subject allocation revision and private canonical GPA preview; no publication')
ON CONFLICT(migration_id) DO NOTHING;
