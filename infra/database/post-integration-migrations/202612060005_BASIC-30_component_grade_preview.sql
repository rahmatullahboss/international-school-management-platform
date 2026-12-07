-- BASIC-30: canonical, read-only per-subject grade calculation over component assessments.
-- No student score master: map each component to gradebook.assessment and its existing
-- gradebook.assessment_result. No modification of BASIC raw marks or published grades.
-- This private calculator is NOT an exam finalization/publication command.
CREATE TABLE academics.basic_exam_component_assessment (
 tenant_id uuid NOT NULL,
 subject_id uuid NOT NULL,
 category_id uuid NOT NULL,
 assessment_id uuid NOT NULL,
 attached_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,subject_id,category_id),
 UNIQUE(tenant_id,assessment_id),
 FOREIGN KEY(tenant_id,subject_id)
  REFERENCES academics.basic_exam_subject(tenant_id,subject_id),
 FOREIGN KEY(tenant_id,category_id)
  REFERENCES gradebook.assessment_category(tenant_id,category_id),
 FOREIGN KEY(tenant_id,assessment_id)
  REFERENCES gradebook.assessment(tenant_id,assessment_id)
);
ALTER TABLE academics.basic_exam_component_assessment ENABLE ROW LEVEL SECURITY;
ALTER TABLE academics.basic_exam_component_assessment FORCE ROW LEVEL SECURITY;
CREATE POLICY basic_component_tenant ON academics.basic_exam_component_assessment
 USING(tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK(tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
REVOKE ALL ON academics.basic_exam_component_assessment
 FROM PUBLIC,app_runtime,app_production_runtime;

CREATE FUNCTION academics.basic_exam_component_mapping_guard()
RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,academics,gradebook,pg_temp AS $guard$
DECLARE
 source_exam uuid;
 source_section uuid; source_period uuid; source_policy uuid; source_state text;
 mapped gradebook.assessment%ROWTYPE; category_policy uuid;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'exam component evidence is immutable'; END IF;
 SELECT ex.exam_id,ex.section_id,ex.reporting_period_id,sel.policy_version_id,ex.state
 INTO source_exam,source_section,source_period,source_policy,source_state
 FROM academics.basic_exam_subject sub
 JOIN academics.basic_exam ex ON ex.tenant_id=sub.tenant_id AND ex.exam_id=sub.exam_id
 LEFT JOIN academics.basic_exam_grading_policy_selection sel
  ON sel.tenant_id=ex.tenant_id AND sel.exam_id=ex.exam_id
 WHERE sub.tenant_id=NEW.tenant_id AND sub.subject_id=NEW.subject_id;
 SELECT a.* INTO mapped FROM gradebook.assessment a
 WHERE a.tenant_id=NEW.tenant_id AND a.assessment_id=NEW.assessment_id;
 SELECT c.policy_version_id INTO category_policy FROM gradebook.assessment_category c
 WHERE c.tenant_id=NEW.tenant_id AND c.category_id=NEW.category_id;
 IF source_exam IS NULL OR source_state<>'published' OR source_period IS NULL
  OR source_policy IS NULL OR mapped.assessment_id IS NULL
  OR mapped.section_id IS DISTINCT FROM source_section
  OR mapped.reporting_period_id IS DISTINCT FROM source_period
  OR mapped.policy_version_id IS DISTINCT FROM source_policy
  OR mapped.category_id IS DISTINCT FROM NEW.category_id
  OR mapped.assessment_state NOT IN('published','closed')
  OR category_policy IS DISTINCT FROM source_policy
  OR EXISTS(SELECT 1 FROM gradebook.assessment_result r
   WHERE r.tenant_id=NEW.tenant_id AND r.assessment_id=NEW.assessment_id
    AND NOT EXISTS(SELECT 1 FROM academics.basic_exam_candidate x
     WHERE x.tenant_id=r.tenant_id AND x.exam_id=source_exam
      AND x.student_profile_id=r.student_profile_id))
  OR EXISTS(SELECT 1 FROM gradebook.gradebook_lock l
   WHERE l.tenant_id=NEW.tenant_id AND l.section_id=source_section
    AND l.reporting_period_id=source_period AND l.lock_state='locked')
 THEN RAISE EXCEPTION 'component assessment source mismatch'; END IF;
 RETURN NEW;
END $guard$;
REVOKE ALL ON FUNCTION academics.basic_exam_component_mapping_guard()
 FROM PUBLIC,app_runtime,app_production_runtime;
CREATE TRIGGER basic_exam_component_assessment_immutable
 BEFORE INSERT OR UPDATE OR DELETE ON academics.basic_exam_component_assessment
 FOR EACH ROW EXECUTE FUNCTION academics.basic_exam_component_mapping_guard();

-- Canonical gradebook's existing lock guard protects UPDATE/DELETE; protect
-- INSERT of new component assessment results too. Enforce frozen exam roster
-- membership and immutable mapped score identity; leave legacy unchanged.
CREATE FUNCTION academics.basic_exam_component_result_insert_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,academics,gradebook,pg_temp AS $guard$
BEGIN
 IF TG_OP='UPDATE' THEN
  IF (OLD.tenant_id,OLD.assessment_id,OLD.student_profile_id)
     IS DISTINCT FROM (NEW.tenant_id,NEW.assessment_id,NEW.student_profile_id)
   AND EXISTS(SELECT 1 FROM academics.basic_exam_component_assessment m
    WHERE (m.tenant_id,m.assessment_id) IN
     ((OLD.tenant_id,OLD.assessment_id),(NEW.tenant_id,NEW.assessment_id)))
  THEN RAISE EXCEPTION 'component score identity is immutable'; END IF;
  RETURN NEW;
 END IF;
 IF EXISTS (
  SELECT 1 FROM academics.basic_exam_component_assessment m
  JOIN gradebook.assessment a ON a.tenant_id=m.tenant_id AND a.assessment_id=m.assessment_id
  JOIN gradebook.gradebook_lock l ON l.tenant_id=a.tenant_id
   AND l.section_id=a.section_id AND l.reporting_period_id=a.reporting_period_id
  WHERE m.tenant_id=NEW.tenant_id AND m.assessment_id=NEW.assessment_id
   AND l.lock_state='locked'
 ) THEN RAISE EXCEPTION 'locked component gradebook rejects new score'; END IF;
 IF EXISTS (
  SELECT 1 FROM academics.basic_exam_component_assessment m
  JOIN academics.basic_exam_subject b ON b.tenant_id=m.tenant_id AND b.subject_id=m.subject_id
  WHERE m.tenant_id=NEW.tenant_id AND m.assessment_id=NEW.assessment_id
   AND NOT EXISTS(SELECT 1 FROM academics.basic_exam_candidate x
    WHERE x.tenant_id=m.tenant_id AND x.exam_id=b.exam_id
     AND x.student_profile_id=NEW.student_profile_id)
 ) THEN RAISE EXCEPTION 'component score student outside exam roster'; END IF;
 RETURN NEW;
END $guard$;
REVOKE ALL ON FUNCTION academics.basic_exam_component_result_insert_guard()
 FROM PUBLIC,app_runtime,app_production_runtime;
CREATE TRIGGER basic_exam_component_locked_score_guard
 BEFORE INSERT OR UPDATE OF tenant_id,assessment_id,student_profile_id ON gradebook.assessment_result FOR EACH ROW
 EXECUTE FUNCTION academics.basic_exam_component_result_insert_guard();

-- Private SECURITY INVOKER helper: never directly exposed to the runtime login.
-- Future authenticated Gradebook publisher may call this under scoped SECURITY DEFINER.
CREATE FUNCTION academics.basic_exam_subject_grade_preview(
 p_tenant uuid,p_exam uuid,p_subject uuid,p_student uuid
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path=pg_catalog,academics,gradebook,pg_temp AS $preview$
DECLARE
 chosen_policy uuid; policy gradebook.grading_policy_version%ROWTYPE;
 config jsonb; component jsonb; code text; label text;
 actual_category gradebook.assessment_category%ROWTYPE;
 assessment gradebook.assessment%ROWTYPE;
 score_state text; score numeric; score_comment text; score_version bigint;
 minimum_pass numeric; normal numeric; weighted numeric:=0; percent numeric;
 missing_codes text[]:=ARRAY[]::text[]; failed_codes text[]:=ARRAY[]::text[];
 percentages jsonb:='{}'::jsonb; evidence jsonb:='{}'::jsonb;
 band gradebook.grade_scale_level%ROWTYPE; pass boolean;
 total_weight numeric:=0; components_count integer:=0;
 seen_codes text[]:=ARRAY[]::text[];
BEGIN
 IF NOT EXISTS(
  SELECT 1 FROM academics.basic_exam_subject b
  JOIN academics.basic_exam e ON e.tenant_id=b.tenant_id AND e.exam_id=b.exam_id
  JOIN academics.basic_exam_candidate x ON x.tenant_id=e.tenant_id AND x.exam_id=e.exam_id
  WHERE e.tenant_id=p_tenant AND e.exam_id=p_exam AND b.subject_id=p_subject
   AND x.student_profile_id=p_student AND e.state='published'
 ) THEN RETURN jsonb_build_object('status','scope-not-found'); END IF;
 SELECT s.policy_version_id INTO chosen_policy
 FROM academics.basic_exam_grading_policy_selection s
 WHERE s.tenant_id=p_tenant AND s.exam_id=p_exam;
 IF chosen_policy IS NULL THEN RETURN jsonb_build_object('status','not-configured'); END IF;
 SELECT v.* INTO policy FROM gradebook.grading_policy_version v
 WHERE v.tenant_id=p_tenant AND v.policy_version_id=chosen_policy
 AND v.publication_state='published' AND v.policy_key LIKE 'school-config:%';
 SELECT c.config INTO config FROM gradebook.school_grading_policy_config c
 WHERE c.tenant_id=p_tenant AND c.policy_version_id=chosen_policy;
 IF policy.policy_version_id IS NULL OR jsonb_typeof(config->'components') IS DISTINCT FROM 'array'
 THEN RETURN jsonb_build_object('status','invalid-policy'); END IF;
 IF jsonb_array_length(config->'components') NOT BETWEEN 1 AND 8
  OR COALESCE(config->>'missing','') NOT IN ('zero','incomplete')
  OR COALESCE(config->>'mode','') NOT IN ('numeric','qualitative')
  OR (config->>'mode'='numeric' AND policy.calculation_mode<>'traditional')
  OR (config->>'mode'='qualitative' AND policy.calculation_mode<>'standards')
  OR policy.rounding_decimals NOT BETWEEN 0 AND 2
 THEN RETURN jsonb_build_object('status','invalid-policy'); END IF;
 IF (SELECT count(*) FROM gradebook.assessment_category c
     WHERE c.tenant_id=p_tenant AND c.policy_version_id=chosen_policy)
     <>jsonb_array_length(config->'components')
 THEN RETURN jsonb_build_object('status','invalid-policy'); END IF;
 FOR component IN SELECT value FROM jsonb_array_elements(config->'components') LOOP
  IF jsonb_typeof(component) IS DISTINCT FROM 'object'
   OR jsonb_typeof(component->'code') IS DISTINCT FROM 'string'
   OR jsonb_typeof(component->'minimumPass') IS DISTINCT FROM 'number'
   OR jsonb_typeof(component->'weight') IS DISTINCT FROM 'number'
  THEN RETURN jsonb_build_object('status','invalid-policy'); END IF;
  code:=component->>'code';label:=component->>'label';
  IF code='' OR code=ANY(seen_codes)
  THEN RETURN jsonb_build_object('status','invalid-policy'); END IF;
  seen_codes:=array_append(seen_codes,code);
  minimum_pass:=(component->>'minimumPass')::numeric;
  SELECT c.* INTO actual_category FROM gradebook.assessment_category c
  WHERE c.tenant_id=p_tenant AND c.policy_version_id=chosen_policy
    AND c.category_code=code;
  IF actual_category.category_id IS NULL
   OR actual_category.weight_percent IS DISTINCT FROM (component->>'weight')::numeric
   OR minimum_pass NOT BETWEEN 0 AND 100
   OR actual_category.weight_percent NOT BETWEEN 0.01 AND 100
  THEN RETURN jsonb_build_object('status','invalid-policy'); END IF;
  total_weight:=total_weight+actual_category.weight_percent;
  components_count:=components_count+1;
  SELECT a.* INTO assessment FROM academics.basic_exam_component_assessment map
   JOIN gradebook.assessment a ON a.tenant_id=map.tenant_id
       AND a.assessment_id=map.assessment_id
  WHERE map.tenant_id=p_tenant AND map.subject_id=p_subject
   AND map.category_id=actual_category.category_id;
  IF assessment.assessment_id IS NULL THEN
   missing_codes:=array_append(missing_codes,code);
   CONTINUE;
  END IF;
  score_state:=NULL;score:=NULL;score_comment:=NULL;score_version:=NULL;
  SELECT r.result_state,r.raw_score,r.comment,r.version
  INTO score_state,score,score_comment,score_version
  FROM gradebook.assessment_result r
  WHERE r.tenant_id=p_tenant AND r.assessment_id=assessment.assessment_id
   AND r.student_profile_id=p_student;
  IF score_state IN('scored','late') THEN
   IF score IS NULL OR score<0 OR score>assessment.maximum_points
    THEN RETURN jsonb_build_object('status','invalid-score'); END IF;
   normal:=score*100/assessment.maximum_points;
  ELSIF score_state='missing' AND score_comment='Absent in examination'
      AND config->>'missing'='zero' THEN
   normal:=0;
  ELSE
   missing_codes:=array_append(missing_codes,code);
   CONTINUE;
  END IF;
  percentages:=percentages||jsonb_build_object(code,round(normal,4));
  evidence:=evidence||jsonb_build_object(code,jsonb_build_object(
    'assessmentId',assessment.assessment_id,
    'assessmentVersion',assessment.version,
    'resultVersion',score_version,
    'resultState',score_state,'rawScore',score,
    'maximumPoints',assessment.maximum_points,
    'normalizedPercent',round(normal,4)));
  weighted:=weighted+(normal*actual_category.weight_percent/100);
  IF normal<minimum_pass THEN failed_codes:=array_append(failed_codes,code); END IF;
 END LOOP;
 IF total_weight<>100 OR components_count<>jsonb_array_length(config->'components')
 THEN RETURN jsonb_build_object('status','invalid-policy'); END IF;
 IF cardinality(missing_codes)>0
 THEN RETURN jsonb_build_object('status','incomplete','missing',to_jsonb(missing_codes)); END IF;
 percent:=round(weighted,policy.rounding_decimals);
 SELECT g.* INTO band FROM gradebook.grade_scale_level g
 WHERE g.tenant_id=p_tenant AND g.policy_version_id=chosen_policy
  AND g.minimum_percent<=percent ORDER BY g.minimum_percent DESC LIMIT 1;
 IF band.scale_level_id IS NULL THEN RETURN jsonb_build_object('status','invalid-policy'); END IF;
 pass:=band.passing AND cardinality(failed_codes)=0;
 -- A high total percent cannot show A+/A/B while a required component fails.
 IF NOT pass AND band.passing THEN
  SELECT failing.* INTO band FROM gradebook.grade_scale_level failing
  WHERE failing.tenant_id=p_tenant AND failing.policy_version_id=chosen_policy
   AND NOT failing.passing
  ORDER BY failing.minimum_percent ASC,failing.scale_level_id LIMIT 1;
  IF band.scale_level_id IS NULL THEN
   RETURN jsonb_build_object('status','invalid-policy'); END IF;
 END IF;
 RETURN jsonb_build_object('status','graded',
  'policyId',chosen_policy,'subjectId',p_subject,'studentId',p_student,
  'percent',percent,'label',band.level_label,'passing',pass,
  'gradePoint',band.grade_point,
  'componentFailures',to_jsonb(failed_codes),
  'componentPercentages',percentages,'inputEvidence',evidence,
  'mode',config->>'mode');
 EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range
 THEN RETURN jsonb_build_object('status','invalid-score');
END $preview$;
REVOKE ALL ON FUNCTION academics.basic_exam_subject_grade_preview(uuid,uuid,uuid,uuid)
 FROM PUBLIC,app_runtime,app_production_runtime;

INSERT INTO platform.schema_migration(migration_id,stream_id,description)
VALUES('202612060005_BASIC-30_component_grade_preview','BASIC-30',
 'Canonical gradebook assessment component mapping and private read-only subject grade preview')
ON CONFLICT(migration_id) DO NOTHING;
