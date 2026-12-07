-- BASIC-35 candidate: atomic decision of one canonical component correction.
-- Original assessment_result, release, snapshot and GPA evidence remain unchanged.
-- This first revision contract intentionally permits at most ONE approved correction
-- per (exam, student, subject); subsequent subject revisions require later design.
CREATE TABLE academics.basic_exam_component_correction_decision (
 tenant_id uuid NOT NULL,
 request_id uuid NOT NULL,
 exam_id uuid NOT NULL,
 student_profile_id uuid NOT NULL,
 subject_id uuid NOT NULL,
 decision text NOT NULL CHECK(decision IN('approved','rejected')),
 decision_note text NOT NULL CHECK(length(btrim(decision_note)) BETWEEN 8 AND 500),
 prior_release_hash text NOT NULL CHECK(prior_release_hash ~ '^[0-9a-f]{64}$'),
 revised_snapshot_id uuid,
 revised_passing boolean,
 revised_component_failures jsonb,
 revised_gpa jsonb,
 revision_hash text,
 revision_seq integer,
 decided_by uuid NOT NULL,
 decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,request_id),
 FOREIGN KEY(tenant_id,request_id) REFERENCES academics.basic_exam_component_correction_link(tenant_id,request_id),
 FOREIGN KEY(tenant_id,exam_id,student_profile_id)
  REFERENCES academics.basic_exam_candidate(tenant_id,exam_id,student_profile_id),
 FOREIGN KEY(tenant_id,subject_id) REFERENCES academics.basic_exam_subject(tenant_id,subject_id),
 FOREIGN KEY(tenant_id,revised_snapshot_id) REFERENCES gradebook.grade_calculation_snapshot(tenant_id,snapshot_id),
 CHECK(
  (decision='rejected' AND revised_snapshot_id IS NULL AND revised_passing IS NULL
   AND revised_component_failures IS NULL AND revised_gpa IS NULL
   AND revision_hash IS NULL AND revision_seq IS NULL)
  OR
  (decision='approved' AND revised_snapshot_id IS NOT NULL AND revised_passing IS NOT NULL
   AND revised_component_failures IS NOT NULL
   AND jsonb_typeof(revised_component_failures)='array'
   AND revised_gpa IS NOT NULL AND jsonb_typeof(revised_gpa)='object'
   AND revision_hash IS NOT NULL AND revision_hash ~ '^[0-9a-f]{64}
 )
);
CREATE UNIQUE INDEX basic_component_one_approved_subject
 ON academics.basic_exam_component_correction_decision
 (tenant_id,exam_id,student_profile_id,subject_id)
 WHERE decision='approved';
CREATE UNIQUE INDEX basic_component_revision_student_sequence
 ON academics.basic_exam_component_correction_decision
 (tenant_id,exam_id,student_profile_id,revision_seq)
 WHERE revision_seq IS NOT NULL;
ALTER TABLE academics.basic_exam_component_correction_decision ENABLE ROW LEVEL SECURITY;
ALTER TABLE academics.basic_exam_component_correction_decision FORCE ROW LEVEL SECURITY;
CREATE POLICY basic_component_correction_decision_tenant ON academics.basic_exam_component_correction_decision
 USING(tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK(tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
REVOKE ALL ON academics.basic_exam_component_correction_decision FROM PUBLIC,app_runtime,app_production_runtime;
CREATE TRIGGER basic_component_decision_append_only BEFORE UPDATE OR DELETE
 ON academics.basic_exam_component_correction_decision FOR EACH ROW
 EXECUTE FUNCTION academics.basic_grade_course_revision_immutable();

-- An authoritative outcome receipt is inserted before changing the canonical
-- grade_change_request / grade_change_decision. Both live in ONE transaction.
-- No app role can insert the receipt or mutate either underlying gradebook table.
CREATE OR REPLACE FUNCTION academics.basic_exam_component_correction_hold()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,academics,pg_temp AS $hold$
BEGIN
 IF TG_OP='DELETE' AND EXISTS(SELECT 1 FROM academics.basic_exam_component_correction_link l
  WHERE l.tenant_id=OLD.tenant_id AND l.request_id=OLD.request_id)
 THEN RAISE EXCEPTION 'component correction history is immutable'; END IF;
 IF TG_OP='UPDATE' AND EXISTS(SELECT 1 FROM academics.basic_exam_component_correction_link l
  WHERE l.tenant_id=OLD.tenant_id AND l.request_id=OLD.request_id)
 AND NOT (
  OLD.request_status='pending' AND NEW.request_status IN('approved','rejected')
  AND (OLD.tenant_id,OLD.request_id,OLD.assessment_result_id,OLD.requested_raw_score,
       OLD.requested_state,OLD.reason,OLD.requested_by,OLD.requested_at)
      IS NOT DISTINCT FROM
      (NEW.tenant_id,NEW.request_id,NEW.assessment_result_id,NEW.requested_raw_score,
       NEW.requested_state,NEW.reason,NEW.requested_by,NEW.requested_at)
  AND EXISTS(SELECT 1 FROM academics.basic_exam_component_correction_decision d
    WHERE d.tenant_id=NEW.tenant_id AND d.request_id=NEW.request_id
      AND d.decision=NEW.request_status)
 )
 THEN RAISE EXCEPTION 'component correction decision requires atomic revised publication'; END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $hold$;

CREATE OR REPLACE FUNCTION academics.basic_exam_component_decision_hold()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,academics,pg_temp AS $hold$
BEGIN
 IF TG_OP IN('UPDATE','DELETE') AND EXISTS(SELECT 1
  FROM academics.basic_exam_component_correction_link l
  WHERE l.tenant_id=OLD.tenant_id AND l.request_id=OLD.request_id)
 THEN RAISE EXCEPTION 'component correction decision history is immutable'; END IF;
 IF TG_OP='INSERT' AND EXISTS(SELECT 1
  FROM academics.basic_exam_component_correction_link l
  WHERE l.tenant_id=NEW.tenant_id AND l.request_id=NEW.request_id)
 AND NOT EXISTS(SELECT 1 FROM academics.basic_exam_component_correction_decision d
  WHERE d.tenant_id=NEW.tenant_id AND d.request_id=NEW.request_id
   AND d.decision=NEW.decision AND d.decided_by=NEW.decided_by AND d.decision_note=NEW.decision_note)
 THEN RAISE EXCEPTION 'component correction decision requires atomic revised publication'; END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $hold$;

-- Guard future correction requests against already-approved revisions in this
-- frozen-source V1 contract. No new request may silently target the old grade.
CREATE FUNCTION academics.basic_exam_component_correction_once()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,academics,pg_temp AS $once$
BEGIN
 IF EXISTS(SELECT 1 FROM academics.basic_exam_component_correction_decision d
   WHERE d.tenant_id=NEW.tenant_id AND d.exam_id=NEW.exam_id
    AND d.subject_id=NEW.subject_id AND d.student_profile_id=NEW.student_profile_id
    AND d.decision='approved')
 THEN RAISE EXCEPTION 'component grade already revised; new source version required'; END IF;
 RETURN NEW;
END $once$;
REVOKE ALL ON FUNCTION academics.basic_exam_component_correction_once()
 FROM PUBLIC,app_runtime,app_production_runtime;
CREATE TRIGGER basic_component_correction_one_revision BEFORE INSERT
 ON academics.basic_exam_component_correction_link FOR EACH ROW
 EXECUTE FUNCTION academics.basic_exam_component_correction_once();

DO $receipt$ DECLARE def text; expr text; BEGIN
 SELECT pg_get_constraintdef(oid) INTO def FROM pg_constraint
 WHERE conrelid='platform.operator_domain_command_receipt'::regclass
 AND conname='operator_domain_command_receipt_command_type_check' AND contype='c';
 IF def IS NULL OR def NOT LIKE 'CHECK (%' THEN RAISE EXCEPTION 'operator receipt constraint missing'; END IF;
 IF def LIKE '%academics.component.correct.decide%' THEN RETURN; END IF;
 expr:=substring(def FROM 8 FOR length(def)-8);
 EXECUTE 'ALTER TABLE platform.operator_domain_command_receipt DROP CONSTRAINT operator_domain_command_receipt_command_type_check';
 EXECUTE format('ALTER TABLE platform.operator_domain_command_receipt ADD CONSTRAINT operator_domain_command_receipt_command_type_check CHECK ((%s) OR command_type=%L)',expr,'academics.component.correct.decide');
END $receipt$;

CREATE FUNCTION academics.basic_exam_component_correction_decide(
 p_session uuid,p_payload jsonb,p_key text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog,platform,iam,academics,gradebook,records,audit,pg_temp AS $decide$
DECLARE
 ctx record; req gradebook.grade_change_request%ROWTYPE;
 link academics.basic_exam_component_correction_link%ROWTYPE;
 e academics.basic_exam%ROWTYPE; orig academics.basic_exam_result_subject%ROWTYPE;
 released academics.basic_exam_result_release%ROWTYPE;
 base_snapshot gradebook.grade_calculation_snapshot%ROWTYPE;
 cfg jsonb;  old_input record; subject_value uuid; revision_value uuid;
 old_previous platform.operator_domain_command_receipt%ROWTYPE;
 request_hash text; decision_value text; reason_value text; req_value uuid; expect_hash text;
 now_at timestamptz:=clock_timestamp(); corr uuid:=gen_random_uuid();
 pct numeric:=0; total_weight numeric:=0; rounded numeric; normal numeric; min_pass numeric;
 adjusted_score numeric; adjusted_state text; has_failed boolean:=false; passed boolean;
 grade gradebook.grade_scale_level%ROWTYPE; failed_codes text[]:=ARRAY[]::text[];
 normalized jsonb:='{}'::jsonb; input_rows jsonb:='[]'::jsonb; source_input jsonb;
 revision_data jsonb; revision_hash_value text; revised_gpa jsonb;
 gpa_inputs jsonb:='[]'::jsonb; gpa_item jsonb; assignment jsonb; frozen jsonb;
 role_value text; course_value uuid; chosen_subject uuid; grade_point_value numeric;
 pass_value boolean; p_seq integer; response jsonb;
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 IF ctx.assurance_level IS DISTINCT FROM 'aal2'
  OR NOT COALESCE((iam.evaluate_browser_permission(p_session,'academics.marks.approve')->>'allowed')::boolean,false)
 THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
  OR (SELECT count(*) FROM jsonb_object_keys(p_payload))<>5
  OR NOT(p_payload ?& ARRAY['examId','requestId','decision','note','expectedReleaseHash'])
  OR jsonb_typeof(p_payload->'examId') IS DISTINCT FROM 'string'
  OR (p_payload->>'examId') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
  OR jsonb_typeof(p_payload->'requestId') IS DISTINCT FROM 'string'
  OR (p_payload->>'requestId') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
  OR jsonb_typeof(p_payload->'decision') IS DISTINCT FROM 'string'
  OR COALESCE(p_payload->>'decision','') NOT IN('approved','rejected')
  OR jsonb_typeof(p_payload->'note') IS DISTINCT FROM 'string'
  OR length(btrim(p_payload->>'note')) NOT BETWEEN 8 AND 500
  OR jsonb_typeof(p_payload->'expectedReleaseHash') IS DISTINCT FROM 'string'
  OR (p_payload->>'expectedReleaseHash') !~ '^[0-9a-f]{64}$'
  OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$'
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 req_value:=(p_payload->>'requestId')::uuid;
 decision_value:=p_payload->>'decision';reason_value:=btrim(p_payload->>'note');
 expect_hash:=p_payload->>'expectedReleaseHash';
 -- Same exam row serializes all correction decisions and concurrent component writes.
 SELECT x.* INTO link FROM academics.basic_exam_component_correction_link x
 JOIN academics.basic_exam e ON e.tenant_id=x.tenant_id AND e.exam_id=x.exam_id
 JOIN academics.class_section s ON s.tenant_id=e.tenant_id AND s.section_id=e.section_id
 WHERE x.tenant_id=ctx.tenant_id AND x.request_id=req_value AND s.campus_id=ctx.campus_id;
 IF link.request_id IS NULL OR link.exam_id IS DISTINCT FROM (p_payload->>'examId')::uuid THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 SELECT * INTO e FROM academics.basic_exam WHERE tenant_id=ctx.tenant_id AND exam_id=link.exam_id FOR UPDATE;
 SELECT * INTO released FROM academics.basic_exam_result_release
 WHERE tenant_id=ctx.tenant_id AND exam_id=link.exam_id;
 IF released.evidence_hash IS DISTINCT FROM expect_hash
  OR link.release_hash IS DISTINCT FROM expect_hash
 THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 request_hash:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
 SELECT * INTO old_previous FROM platform.operator_domain_command_receipt cr
 WHERE cr.tenant_id=ctx.tenant_id AND cr.membership_id=ctx.membership_id AND cr.campus_id=ctx.campus_id
  AND cr.command_type='academics.component.correct.decide' AND cr.idempotency_key=p_key;
 IF FOUND THEN
  IF old_previous.request_hash<>request_hash OR old_previous.actor_account_id<>ctx.account_id
  THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
  RETURN old_previous.response_body||jsonb_build_object('replayed',true);
 END IF;
 SELECT * INTO req FROM gradebook.grade_change_request
 WHERE tenant_id=ctx.tenant_id AND request_id=req_value FOR UPDATE;
 IF req.request_id IS NULL OR req.request_status<>'pending'
 THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 IF req.requested_by=ctx.account_id OR EXISTS(
  SELECT 1 FROM gradebook.assessment_result a
  WHERE a.tenant_id=req.tenant_id AND a.assessment_result_id=req.assessment_result_id
    AND a.entered_by=ctx.account_id)
 THEN RETURN jsonb_build_object('ok',false,'reason','independent-approval-required'); END IF;
 IF EXISTS(SELECT 1 FROM academics.basic_exam_component_correction_decision x
  WHERE x.tenant_id=ctx.tenant_id AND x.request_id=req_value)
 THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 SELECT * INTO orig FROM academics.basic_exam_result_subject
 WHERE tenant_id=ctx.tenant_id AND exam_id=link.exam_id
  AND subject_id=link.subject_id AND student_profile_id=link.student_profile_id;
 SELECT * INTO base_snapshot FROM gradebook.grade_calculation_snapshot
 WHERE tenant_id=ctx.tenant_id AND snapshot_id=orig.snapshot_id;
 IF NOT EXISTS(
  SELECT 1 FROM gradebook.assessment_result ar
  JOIN gradebook.grade_calculation_input frozen ON frozen.tenant_id=ar.tenant_id
   AND frozen.assessment_id=ar.assessment_id AND frozen.snapshot_id=orig.snapshot_id
  WHERE ar.tenant_id=ctx.tenant_id AND ar.assessment_result_id=req.assessment_result_id
   AND ar.student_profile_id=link.student_profile_id AND ar.assessment_id=link.assessment_id
   AND ar.version=link.source_result_version
   AND ar.result_state=frozen.result_state
   AND ar.raw_score IS NOT DISTINCT FROM frozen.raw_score
 ) THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 IF orig.snapshot_id IS NULL OR base_snapshot.snapshot_id IS NULL
 OR EXISTS(SELECT 1 FROM gradebook.gradebook_lock l
    WHERE l.tenant_id=ctx.tenant_id AND l.section_id=e.section_id
    AND l.reporting_period_id=e.reporting_period_id AND l.lock_state<>'locked')
 OR NOT EXISTS(SELECT 1 FROM gradebook.gradebook_lock l
    WHERE l.tenant_id=ctx.tenant_id AND l.section_id=e.section_id
    AND l.reporting_period_id=e.reporting_period_id AND l.lock_state='locked')
 THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 IF decision_value='approved' AND EXISTS(SELECT 1
  FROM academics.basic_exam_component_correction_decision d
  WHERE d.tenant_id=ctx.tenant_id AND d.exam_id=link.exam_id
   AND d.student_profile_id=link.student_profile_id AND d.subject_id=link.subject_id
   AND d.decision='approved')
 THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 IF decision_value='approved' THEN
  SELECT c.config INTO cfg FROM gradebook.school_grading_policy_config c
   WHERE c.tenant_id=ctx.tenant_id AND c.policy_version_id=released.policy_version_id;
  IF jsonb_typeof(cfg->'components') IS DISTINCT FROM 'array'
   OR COALESCE(cfg->>'missing','') NOT IN('zero','incomplete')
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid-policy'); END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(cfg->'components') c(v)
    WHERE jsonb_typeof(v->'code') IS DISTINCT FROM 'string'
     OR jsonb_typeof(v->'minimumPass') IS DISTINCT FROM 'number'
     OR jsonb_typeof(v->'weight') IS DISTINCT FROM 'number')
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid-policy'); END IF;
  -- Recompute solely from the immutable original calculation inputs plus this
  -- approved correction. Do not update the locked assessment_result.
  FOR old_input IN SELECT i.*,cat.category_code,cat.weight_percent
   FROM gradebook.grade_calculation_input i
   JOIN gradebook.assessment_category cat ON cat.tenant_id=i.tenant_id
    AND cat.category_id=i.category_id
   WHERE i.tenant_id=ctx.tenant_id AND i.snapshot_id=orig.snapshot_id
   ORDER BY cat.category_code LOOP
   SELECT (c->>'minimumPass')::numeric INTO min_pass
    FROM jsonb_array_elements(cfg->'components') c
    WHERE c->>'code'=old_input.category_code;
   IF min_pass IS NULL OR min_pass NOT BETWEEN 0 AND 100
    OR old_input.weight_percent<=0 OR NOT old_input.included
    OR old_input.maximum_points<=0
   THEN RETURN jsonb_build_object('ok',false,'reason','invalid-policy'); END IF;
   adjusted_score:=CASE WHEN old_input.assessment_id=link.assessment_id
     THEN req.requested_raw_score ELSE old_input.raw_score END;
   adjusted_state:=CASE WHEN old_input.assessment_id=link.assessment_id
     THEN req.requested_state ELSE old_input.result_state END;
   IF adjusted_state IN('scored','late') AND adjusted_score IS NOT NULL
     AND adjusted_score BETWEEN 0 AND old_input.maximum_points
   THEN normal:=adjusted_score*100/old_input.maximum_points;
   ELSIF adjusted_state='missing' AND adjusted_score IS NULL
      AND cfg->>'missing'='zero'
   THEN normal:=0;
   ELSE RETURN jsonb_build_object('ok',false,'reason','invalid-score'); END IF;
   IF normal<min_pass THEN failed_codes:=array_append(failed_codes,old_input.category_code); END IF;
   normalized:=normalized||jsonb_build_object(old_input.category_code,round(normal,4));
   total_weight:=total_weight+old_input.weight_percent;
   pct:=pct+normal*old_input.weight_percent/100;
   input_rows:=input_rows||jsonb_build_array(jsonb_build_object('assessmentId',old_input.assessment_id,
    'categoryId',old_input.category_id,'state',adjusted_state,'score',adjusted_score,
    'maxMarks',old_input.maximum_points,'percent',round(normal,4)));
  END LOOP;
  IF total_weight<>100 OR jsonb_array_length(input_rows)<>jsonb_array_length(cfg->'components')
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid-policy'); END IF;
   -- Numeric rounding is taken from the frozen original grade policy.
  SELECT round(pct,v.rounding_decimals) INTO rounded
  FROM gradebook.grading_policy_version v WHERE v.tenant_id=ctx.tenant_id
    AND v.policy_version_id=released.policy_version_id;
  IF rounded IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','invalid-policy'); END IF;
  SELECT * INTO grade FROM gradebook.grade_scale_level g
  WHERE g.tenant_id=ctx.tenant_id AND g.policy_version_id=released.policy_version_id
   AND g.minimum_percent<=rounded ORDER BY g.minimum_percent DESC,g.scale_level_id LIMIT 1;
  IF grade.scale_level_id IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','invalid-policy'); END IF;
  passed:=grade.passing AND cardinality(failed_codes)=0;
  IF NOT passed AND grade.passing THEN
    SELECT * INTO grade FROM gradebook.grade_scale_level g
    WHERE g.tenant_id=ctx.tenant_id AND g.policy_version_id=released.policy_version_id
      AND NOT g.passing ORDER BY g.minimum_percent ASC,g.scale_level_id LIMIT 1;
    IF grade.scale_level_id IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','invalid-policy'); END IF;
  END IF;

  IF cfg->>'mode'='qualitative' THEN
   revised_gpa:=jsonb_build_object('status','not-applicable');
  ELSE
   SELECT r.assignments INTO frozen FROM academics.basic_exam_grade_course_binding b
   JOIN academics.basic_grade_course_policy_revision r ON r.tenant_id=b.tenant_id
    AND r.policy_id=b.policy_id AND r.revision=b.revision
   WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=link.exam_id;
   IF jsonb_typeof(frozen) IS DISTINCT FROM 'array'
   THEN RETURN jsonb_build_object('ok',false,'reason','allocation-not-configured'); END IF;
   FOR assignment IN SELECT value FROM jsonb_array_elements(frozen) LOOP
    role_value:=assignment->>'requirement';
    IF role_value NOT IN('required','fourth') THEN CONTINUE; END IF;
    course_value:=(assignment->>'courseId')::uuid;
    SELECT s.subject_id INTO chosen_subject FROM academics.basic_exam_subject s
     WHERE s.tenant_id=ctx.tenant_id AND s.exam_id=link.exam_id
       AND s.course_version_id=course_value;
    IF chosen_subject IS NULL THEN
     RETURN jsonb_build_object('ok',false,'reason','invalid-allocation'); END IF;
    IF chosen_subject=link.subject_id THEN
     grade_point_value:=grade.grade_point;pass_value:=passed;
    ELSE
     SELECT COALESCE(dz.grade_point,z.grade_point),
       COALESCE(d.revised_passing,original.passing)
      INTO grade_point_value,pass_value
     FROM academics.basic_exam_result_subject original
     JOIN gradebook.grade_calculation_snapshot z ON z.tenant_id=original.tenant_id
      AND z.snapshot_id=original.snapshot_id
     LEFT JOIN academics.basic_exam_component_correction_decision d ON d.tenant_id=original.tenant_id
      AND d.exam_id=original.exam_id AND d.subject_id=original.subject_id
      AND d.student_profile_id=original.student_profile_id AND d.decision='approved'
     LEFT JOIN gradebook.grade_calculation_snapshot dz ON dz.tenant_id=d.tenant_id
      AND dz.snapshot_id=d.revised_snapshot_id
     WHERE original.tenant_id=ctx.tenant_id AND original.exam_id=link.exam_id
      AND original.student_profile_id=link.student_profile_id AND original.subject_id=chosen_subject;
     IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','invalid-allocation'); END IF;
    END IF;
    gpa_inputs:=gpa_inputs||jsonb_build_array(jsonb_build_object('role',role_value,
      'outcome',jsonb_build_object('status','graded','passing',pass_value,
       'gradePoint',grade_point_value)));
   END LOOP;
   revised_gpa:=academics.basic_exam_gpa_aggregate(cfg,gpa_inputs);
   IF COALESCE(revised_gpa->>'status','') NOT IN('calculated','failed')
   THEN RETURN jsonb_build_object('ok',false,'reason','invalid-allocation'); END IF;
  END IF;
  INSERT INTO gradebook.grade_calculation_snapshot(tenant_id,section_id,reporting_period_id,
   student_profile_id,policy_version_id,category_percentages,calculated_percent,displayed_grade,
   grade_point,formula,calculated_at)
  VALUES(ctx.tenant_id,e.section_id,e.reporting_period_id,link.student_profile_id,
   released.policy_version_id,normalized,rounded,grade.level_label,grade.grade_point,
   'basic-component-correction-v1',now_at)
  RETURNING snapshot_id INTO revision_value;
  FOR source_input IN SELECT value FROM jsonb_array_elements(input_rows) LOOP
   INSERT INTO gradebook.grade_calculation_input(tenant_id,snapshot_id,assessment_id,category_id,
     result_state,raw_score,maximum_points,included,normalized_percent)
   VALUES(ctx.tenant_id,revision_value,(source_input->>'assessmentId')::uuid,
    (source_input->>'categoryId')::uuid,source_input->>'state',(source_input->>'score')::numeric,
    (source_input->>'maxMarks')::numeric,true,(source_input->>'percent')::numeric);
  END LOOP;
  INSERT INTO gradebook.grade_publication(tenant_id,snapshot_id,available_from,published_by,published_at)
  VALUES(ctx.tenant_id,revision_value,now_at,ctx.account_id,now_at);

  SELECT COALESCE(max(d.revision_seq),0)+1 INTO p_seq
   FROM academics.basic_exam_component_correction_decision d
   WHERE d.tenant_id=ctx.tenant_id AND d.exam_id=link.exam_id
    AND d.student_profile_id=link.student_profile_id;
  revision_data:=jsonb_build_object('requestId',req_value,'sourceReleaseHash',expect_hash,
   'sourceSnapshotId',orig.snapshot_id,'newSnapshotId',revision_value,
   'newPercent',rounded,'newGrade',grade.level_label,'newPoint',grade.grade_point,
   'newPassing',passed,'componentFailures',failed_codes,'gpa',revised_gpa,
   'revisionSequence',p_seq);
  revision_hash_value:=encode(public.digest(convert_to(revision_data::text,'UTF8'),'sha256'),'hex');
 END IF;
 INSERT INTO academics.basic_exam_component_correction_decision(
  tenant_id,request_id,exam_id,student_profile_id,subject_id,decision,decision_note,
  prior_release_hash,revised_snapshot_id,revised_passing,revised_component_failures,revised_gpa,
  revision_hash,revision_seq,decided_by,decided_at)
 VALUES(ctx.tenant_id,req_value,link.exam_id,link.student_profile_id,link.subject_id,
  decision_value,reason_value,expect_hash,CASE WHEN decision_value='approved' THEN revision_value END,
  CASE WHEN decision_value='approved' THEN passed END,
  CASE WHEN decision_value='approved' THEN to_jsonb(failed_codes) END,
  CASE WHEN decision_value='approved' THEN revised_gpa END,
  CASE WHEN decision_value='approved' THEN revision_hash_value END,
  CASE WHEN decision_value='approved' THEN p_seq END,ctx.account_id,now_at);
 INSERT INTO gradebook.grade_change_decision(tenant_id,request_id,decision,decision_note,decided_by,decided_at)
 VALUES(ctx.tenant_id,req_value,decision_value,reason_value,ctx.account_id,now_at);
 UPDATE gradebook.grade_change_request SET request_status=decision_value
 WHERE tenant_id=ctx.tenant_id AND request_id=req_value;
 response:=jsonb_build_object('ok',true,'requestId',req_value,'decision',decision_value,
  'snapshotPublished',decision_value='approved','revisionHash',revision_hash_value,
  'revision',p_seq,'replayed',false);
 INSERT INTO platform.operator_domain_command_receipt(tenant_id,membership_id,campus_id,session_id,actor_account_id,
  command_type,idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id)
 VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,
  'academics.component.correct.decide',p_key,request_hash,req_value,response,corr);
 INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata)
 VALUES(ctx.tenant_id,ctx.account_id,'academics.component.correct.decide','grade-change',
  req_value::text,corr::text,jsonb_build_object('decision',decision_value,
   'examId',link.exam_id,'studentId',link.student_profile_id,
   'subjectId',link.subject_id,'revisionHash',revision_hash_value));
 RETURN response;
 EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid');
 WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
END $decide$;
REVOKE ALL ON FUNCTION academics.basic_exam_component_correction_decide(uuid,jsonb,text)
 FROM PUBLIC,app_runtime,app_production_runtime;


-- Prefer the latest authorized immutable revision while preserving all original
-- result/history rows. Rejected requests never change the published report.
CREATE FUNCTION academics.basic_exam_component_revision_readback(
 p_session uuid,p_exam uuid,p_student uuid
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path=pg_catalog,platform,iam,academics,gradebook,pg_temp AS $read$
DECLARE
 base jsonb; ctx record; new_subjects jsonb; newest record; source_count integer;
BEGIN
 -- Existing read checks AAL2 approver, campus, exam, student, original release
 -- and every canonical original published component.
 base:=academics.basic_exam_published_result_read(p_session,p_exam,p_student);
 IF base->>'ok' IS DISTINCT FROM 'true' THEN RETURN base; END IF;
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 SELECT d.revised_gpa,d.revision_seq,d.revision_hash,d.decided_at
 INTO newest
 FROM academics.basic_exam_component_correction_decision d
 WHERE d.tenant_id=ctx.tenant_id AND d.exam_id=p_exam
   AND d.student_profile_id=p_student AND d.decision='approved'
 ORDER BY d.revision_seq DESC LIMIT 1;
 IF NOT FOUND THEN
  RETURN base||jsonb_build_object('revised',false,'revision',0);
 END IF;
 SELECT count(*) INTO source_count FROM academics.basic_exam_component_correction_decision d
 WHERE d.tenant_id=ctx.tenant_id AND d.exam_id=p_exam
  AND d.student_profile_id=p_student AND d.decision='approved';
 IF newest.revision_seq IS DISTINCT FROM source_count
 THEN RETURN jsonb_build_object('ok',false,'reason','grade-publication-review'); END IF;
 SELECT jsonb_agg(
   CASE WHEN d.request_id IS NULL THEN subject.v
   ELSE subject.v||jsonb_build_object(
     'percent',snap.calculated_percent,'label',snap.displayed_grade,
     'gradePoint',snap.grade_point,'passing',d.revised_passing,
     'componentFailures',d.revised_component_failures,
     'revisionHash',d.revision_hash,
     'components',COALESCE((
       SELECT jsonb_agg(jsonb_build_object('code',cat.category_code,'label',cat.category_label,
        'score',inp.raw_score,'maxMarks',inp.maximum_points,'state',inp.result_state)
        ORDER BY cat.category_code)
       FROM gradebook.grade_calculation_input inp
       JOIN gradebook.assessment_category cat
         ON cat.tenant_id=inp.tenant_id AND cat.category_id=inp.category_id
       WHERE inp.tenant_id=snap.tenant_id AND inp.snapshot_id=snap.snapshot_id
     ),'[]'::jsonb))
   END ORDER BY subject.ordinality
 ) INTO new_subjects
 FROM jsonb_array_elements(base->'subjects') WITH ORDINALITY AS subject(v,ordinality)
 LEFT JOIN academics.basic_exam_component_correction_decision d
  ON d.tenant_id=ctx.tenant_id AND d.exam_id=p_exam AND d.student_profile_id=p_student
   AND d.subject_id=(subject.v->>'subjectId')::uuid AND d.decision='approved'
 LEFT JOIN gradebook.grade_calculation_snapshot snap
  ON snap.tenant_id=d.tenant_id AND snap.snapshot_id=d.revised_snapshot_id;
 IF new_subjects IS NULL OR jsonb_array_length(new_subjects)<>jsonb_array_length(base->'subjects')
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(new_subjects) s(v)
  WHERE jsonb_typeof(v->'components') IS DISTINCT FROM 'array'
    OR jsonb_array_length(v->'components')=0)
 THEN RETURN jsonb_build_object('ok',false,'reason','grade-publication-review'); END IF;
 RETURN base||jsonb_build_object('revised',true,'revision',newest.revision_seq,
  'revisionHash',newest.revision_hash,'revisedAt',newest.decided_at,
  'gpa',newest.revised_gpa,'subjects',new_subjects);
END $read$;
REVOKE ALL ON FUNCTION academics.basic_exam_component_revision_readback(uuid,uuid,uuid)
 FROM PUBLIC,app_runtime,app_production_runtime;

INSERT INTO platform.schema_migration(migration_id,stream_id,description)
VALUES('202612070002_BASIC-35_component_correction_decision','BASIC-35',
 'Independent signed canonical grade-change decisions and append-only first revised snapshot/GPA publication')
ON CONFLICT(migration_id) DO NOTHING;

   AND revision_seq IS NOT NULL AND revision_seq>0)
 )
);
CREATE UNIQUE INDEX basic_component_one_approved_subject
 ON academics.basic_exam_component_correction_decision
 (tenant_id,exam_id,student_profile_id,subject_id)
 WHERE decision='approved';
CREATE UNIQUE INDEX basic_component_revision_student_sequence
 ON academics.basic_exam_component_correction_decision
 (tenant_id,exam_id,student_profile_id,revision_seq)
 WHERE revision_seq IS NOT NULL;
ALTER TABLE academics.basic_exam_component_correction_decision ENABLE ROW LEVEL SECURITY;
ALTER TABLE academics.basic_exam_component_correction_decision FORCE ROW LEVEL SECURITY;
CREATE POLICY basic_component_correction_decision_tenant ON academics.basic_exam_component_correction_decision
 USING(tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK(tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
REVOKE ALL ON academics.basic_exam_component_correction_decision FROM PUBLIC,app_runtime,app_production_runtime;
CREATE TRIGGER basic_component_decision_append_only BEFORE UPDATE OR DELETE
 ON academics.basic_exam_component_correction_decision FOR EACH ROW
 EXECUTE FUNCTION academics.basic_grade_course_revision_immutable();

-- An authoritative outcome receipt is inserted before changing the canonical
-- grade_change_request / grade_change_decision. Both live in ONE transaction.
-- No app role can insert the receipt or mutate either underlying gradebook table.
CREATE OR REPLACE FUNCTION academics.basic_exam_component_correction_hold()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,academics,pg_temp AS $hold$
BEGIN
 IF TG_OP='DELETE' AND EXISTS(SELECT 1 FROM academics.basic_exam_component_correction_link l
  WHERE l.tenant_id=OLD.tenant_id AND l.request_id=OLD.request_id)
 THEN RAISE EXCEPTION 'component correction history is immutable'; END IF;
 IF TG_OP='UPDATE' AND EXISTS(SELECT 1 FROM academics.basic_exam_component_correction_link l
  WHERE l.tenant_id=OLD.tenant_id AND l.request_id=OLD.request_id)
 AND NOT (
  OLD.request_status='pending' AND NEW.request_status IN('approved','rejected')
  AND (OLD.tenant_id,OLD.request_id,OLD.assessment_result_id,OLD.requested_raw_score,
       OLD.requested_state,OLD.reason,OLD.requested_by,OLD.requested_at)
      IS NOT DISTINCT FROM
      (NEW.tenant_id,NEW.request_id,NEW.assessment_result_id,NEW.requested_raw_score,
       NEW.requested_state,NEW.reason,NEW.requested_by,NEW.requested_at)
  AND EXISTS(SELECT 1 FROM academics.basic_exam_component_correction_decision d
    WHERE d.tenant_id=NEW.tenant_id AND d.request_id=NEW.request_id
      AND d.decision=NEW.request_status)
 )
 THEN RAISE EXCEPTION 'component correction decision requires atomic revised publication'; END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $hold$;

CREATE OR REPLACE FUNCTION academics.basic_exam_component_decision_hold()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,academics,pg_temp AS $hold$
BEGIN
 IF TG_OP IN('UPDATE','DELETE') AND EXISTS(SELECT 1
  FROM academics.basic_exam_component_correction_link l
  WHERE l.tenant_id=OLD.tenant_id AND l.request_id=OLD.request_id)
 THEN RAISE EXCEPTION 'component correction decision history is immutable'; END IF;
 IF TG_OP='INSERT' AND EXISTS(SELECT 1
  FROM academics.basic_exam_component_correction_link l
  WHERE l.tenant_id=NEW.tenant_id AND l.request_id=NEW.request_id)
 AND NOT EXISTS(SELECT 1 FROM academics.basic_exam_component_correction_decision d
  WHERE d.tenant_id=NEW.tenant_id AND d.request_id=NEW.request_id
   AND d.decision=NEW.decision AND d.decided_by=NEW.decided_by AND d.decision_note=NEW.decision_note)
 THEN RAISE EXCEPTION 'component correction decision requires atomic revised publication'; END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $hold$;

-- Guard future correction requests against already-approved revisions in this
-- frozen-source V1 contract. No new request may silently target the old grade.
CREATE FUNCTION academics.basic_exam_component_correction_once()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,academics,pg_temp AS $once$
BEGIN
 IF EXISTS(SELECT 1 FROM academics.basic_exam_component_correction_decision d
   WHERE d.tenant_id=NEW.tenant_id AND d.exam_id=NEW.exam_id
    AND d.subject_id=NEW.subject_id AND d.student_profile_id=NEW.student_profile_id
    AND d.decision='approved')
 THEN RAISE EXCEPTION 'component grade already revised; new source version required'; END IF;
 RETURN NEW;
END $once$;
REVOKE ALL ON FUNCTION academics.basic_exam_component_correction_once()
 FROM PUBLIC,app_runtime,app_production_runtime;
CREATE TRIGGER basic_component_correction_one_revision BEFORE INSERT
 ON academics.basic_exam_component_correction_link FOR EACH ROW
 EXECUTE FUNCTION academics.basic_exam_component_correction_once();

DO $receipt$ DECLARE def text; expr text; BEGIN
 SELECT pg_get_constraintdef(oid) INTO def FROM pg_constraint
 WHERE conrelid='platform.operator_domain_command_receipt'::regclass
 AND conname='operator_domain_command_receipt_command_type_check' AND contype='c';
 IF def IS NULL OR def NOT LIKE 'CHECK (%' THEN RAISE EXCEPTION 'operator receipt constraint missing'; END IF;
 IF def LIKE '%academics.component.correct.decide%' THEN RETURN; END IF;
 expr:=substring(def FROM 8 FOR length(def)-8);
 EXECUTE 'ALTER TABLE platform.operator_domain_command_receipt DROP CONSTRAINT operator_domain_command_receipt_command_type_check';
 EXECUTE format('ALTER TABLE platform.operator_domain_command_receipt ADD CONSTRAINT operator_domain_command_receipt_command_type_check CHECK ((%s) OR command_type=%L)',expr,'academics.component.correct.decide');
END $receipt$;

CREATE FUNCTION academics.basic_exam_component_correction_decide(
 p_session uuid,p_payload jsonb,p_key text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog,platform,iam,academics,gradebook,records,audit,pg_temp AS $decide$
DECLARE
 ctx record; req gradebook.grade_change_request%ROWTYPE;
 link academics.basic_exam_component_correction_link%ROWTYPE;
 e academics.basic_exam%ROWTYPE; orig academics.basic_exam_result_subject%ROWTYPE;
 released academics.basic_exam_result_release%ROWTYPE;
 base_snapshot gradebook.grade_calculation_snapshot%ROWTYPE;
 cfg jsonb;  old_input record; subject_value uuid; revision_value uuid;
 old_previous platform.operator_domain_command_receipt%ROWTYPE;
 request_hash text; decision_value text; reason_value text; req_value uuid; expect_hash text;
 now_at timestamptz:=clock_timestamp(); corr uuid:=gen_random_uuid();
 pct numeric:=0; total_weight numeric:=0; rounded numeric; normal numeric; min_pass numeric;
 adjusted_score numeric; adjusted_state text; has_failed boolean:=false; passed boolean;
 grade gradebook.grade_scale_level%ROWTYPE; failed_codes text[]:=ARRAY[]::text[];
 normalized jsonb:='{}'::jsonb; input_rows jsonb:='[]'::jsonb; source_input jsonb;
 revision_data jsonb; revision_hash_value text; revised_gpa jsonb;
 gpa_inputs jsonb:='[]'::jsonb; gpa_item jsonb; assignment jsonb; frozen jsonb;
 role_value text; course_value uuid; chosen_subject uuid; grade_point_value numeric;
 pass_value boolean; p_seq integer; response jsonb;
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 IF ctx.assurance_level IS DISTINCT FROM 'aal2'
  OR NOT COALESCE((iam.evaluate_browser_permission(p_session,'academics.marks.approve')->>'allowed')::boolean,false)
 THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
  OR (SELECT count(*) FROM jsonb_object_keys(p_payload))<>5
  OR NOT(p_payload ?& ARRAY['examId','requestId','decision','note','expectedReleaseHash'])
  OR jsonb_typeof(p_payload->'examId') IS DISTINCT FROM 'string'
  OR (p_payload->>'examId') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
  OR jsonb_typeof(p_payload->'requestId') IS DISTINCT FROM 'string'
  OR (p_payload->>'requestId') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
  OR jsonb_typeof(p_payload->'decision') IS DISTINCT FROM 'string'
  OR COALESCE(p_payload->>'decision','') NOT IN('approved','rejected')
  OR jsonb_typeof(p_payload->'note') IS DISTINCT FROM 'string'
  OR length(btrim(p_payload->>'note')) NOT BETWEEN 8 AND 500
  OR jsonb_typeof(p_payload->'expectedReleaseHash') IS DISTINCT FROM 'string'
  OR (p_payload->>'expectedReleaseHash') !~ '^[0-9a-f]{64}$'
  OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$'
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 req_value:=(p_payload->>'requestId')::uuid;
 decision_value:=p_payload->>'decision';reason_value:=btrim(p_payload->>'note');
 expect_hash:=p_payload->>'expectedReleaseHash';
 -- Same exam row serializes all correction decisions and concurrent component writes.
 SELECT x.* INTO link FROM academics.basic_exam_component_correction_link x
 JOIN academics.basic_exam e ON e.tenant_id=x.tenant_id AND e.exam_id=x.exam_id
 JOIN academics.class_section s ON s.tenant_id=e.tenant_id AND s.section_id=e.section_id
 WHERE x.tenant_id=ctx.tenant_id AND x.request_id=req_value AND s.campus_id=ctx.campus_id;
 IF link.request_id IS NULL OR link.exam_id IS DISTINCT FROM (p_payload->>'examId')::uuid THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 SELECT * INTO e FROM academics.basic_exam WHERE tenant_id=ctx.tenant_id AND exam_id=link.exam_id FOR UPDATE;
 SELECT * INTO released FROM academics.basic_exam_result_release
 WHERE tenant_id=ctx.tenant_id AND exam_id=link.exam_id;
 IF released.evidence_hash IS DISTINCT FROM expect_hash
  OR link.release_hash IS DISTINCT FROM expect_hash
 THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 request_hash:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
 SELECT * INTO old_previous FROM platform.operator_domain_command_receipt cr
 WHERE cr.tenant_id=ctx.tenant_id AND cr.membership_id=ctx.membership_id AND cr.campus_id=ctx.campus_id
  AND cr.command_type='academics.component.correct.decide' AND cr.idempotency_key=p_key;
 IF FOUND THEN
  IF old_previous.request_hash<>request_hash OR old_previous.actor_account_id<>ctx.account_id
  THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
  RETURN old_previous.response_body||jsonb_build_object('replayed',true);
 END IF;
 SELECT * INTO req FROM gradebook.grade_change_request
 WHERE tenant_id=ctx.tenant_id AND request_id=req_value FOR UPDATE;
 IF req.request_id IS NULL OR req.request_status<>'pending'
 THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 IF req.requested_by=ctx.account_id OR EXISTS(
  SELECT 1 FROM gradebook.assessment_result a
  WHERE a.tenant_id=req.tenant_id AND a.assessment_result_id=req.assessment_result_id
    AND a.entered_by=ctx.account_id)
 THEN RETURN jsonb_build_object('ok',false,'reason','independent-approval-required'); END IF;
 IF EXISTS(SELECT 1 FROM academics.basic_exam_component_correction_decision x
  WHERE x.tenant_id=ctx.tenant_id AND x.request_id=req_value)
 THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 SELECT * INTO orig FROM academics.basic_exam_result_subject
 WHERE tenant_id=ctx.tenant_id AND exam_id=link.exam_id
  AND subject_id=link.subject_id AND student_profile_id=link.student_profile_id;
 SELECT * INTO base_snapshot FROM gradebook.grade_calculation_snapshot
 WHERE tenant_id=ctx.tenant_id AND snapshot_id=orig.snapshot_id;
 IF NOT EXISTS(
  SELECT 1 FROM gradebook.assessment_result ar
  JOIN gradebook.grade_calculation_input frozen ON frozen.tenant_id=ar.tenant_id
   AND frozen.assessment_id=ar.assessment_id AND frozen.snapshot_id=orig.snapshot_id
  WHERE ar.tenant_id=ctx.tenant_id AND ar.assessment_result_id=req.assessment_result_id
   AND ar.student_profile_id=link.student_profile_id AND ar.assessment_id=link.assessment_id
   AND ar.version=link.source_result_version
   AND ar.result_state=frozen.result_state
   AND ar.raw_score IS NOT DISTINCT FROM frozen.raw_score
 ) THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 IF orig.snapshot_id IS NULL OR base_snapshot.snapshot_id IS NULL
 OR EXISTS(SELECT 1 FROM gradebook.gradebook_lock l
    WHERE l.tenant_id=ctx.tenant_id AND l.section_id=e.section_id
    AND l.reporting_period_id=e.reporting_period_id AND l.lock_state<>'locked')
 OR NOT EXISTS(SELECT 1 FROM gradebook.gradebook_lock l
    WHERE l.tenant_id=ctx.tenant_id AND l.section_id=e.section_id
    AND l.reporting_period_id=e.reporting_period_id AND l.lock_state='locked')
 THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 IF decision_value='approved' AND EXISTS(SELECT 1
  FROM academics.basic_exam_component_correction_decision d
  WHERE d.tenant_id=ctx.tenant_id AND d.exam_id=link.exam_id
   AND d.student_profile_id=link.student_profile_id AND d.subject_id=link.subject_id
   AND d.decision='approved')
 THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 IF decision_value='approved' THEN
  SELECT c.config INTO cfg FROM gradebook.school_grading_policy_config c
   WHERE c.tenant_id=ctx.tenant_id AND c.policy_version_id=released.policy_version_id;
  IF jsonb_typeof(cfg->'components') IS DISTINCT FROM 'array'
   OR COALESCE(cfg->>'missing','') NOT IN('zero','incomplete')
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid-policy'); END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(cfg->'components') c(v)
    WHERE jsonb_typeof(v->'code') IS DISTINCT FROM 'string'
     OR jsonb_typeof(v->'minimumPass') IS DISTINCT FROM 'number'
     OR jsonb_typeof(v->'weight') IS DISTINCT FROM 'number')
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid-policy'); END IF;
  -- Recompute solely from the immutable original calculation inputs plus this
  -- approved correction. Do not update the locked assessment_result.
  FOR old_input IN SELECT i.*,cat.category_code,cat.weight_percent
   FROM gradebook.grade_calculation_input i
   JOIN gradebook.assessment_category cat ON cat.tenant_id=i.tenant_id
    AND cat.category_id=i.category_id
   WHERE i.tenant_id=ctx.tenant_id AND i.snapshot_id=orig.snapshot_id
   ORDER BY cat.category_code LOOP
   SELECT (c->>'minimumPass')::numeric INTO min_pass
    FROM jsonb_array_elements(cfg->'components') c
    WHERE c->>'code'=old_input.category_code;
   IF min_pass IS NULL OR min_pass NOT BETWEEN 0 AND 100
    OR old_input.weight_percent<=0 OR NOT old_input.included
    OR old_input.maximum_points<=0
   THEN RETURN jsonb_build_object('ok',false,'reason','invalid-policy'); END IF;
   adjusted_score:=CASE WHEN old_input.assessment_id=link.assessment_id
     THEN req.requested_raw_score ELSE old_input.raw_score END;
   adjusted_state:=CASE WHEN old_input.assessment_id=link.assessment_id
     THEN req.requested_state ELSE old_input.result_state END;
   IF adjusted_state IN('scored','late') AND adjusted_score IS NOT NULL
     AND adjusted_score BETWEEN 0 AND old_input.maximum_points
   THEN normal:=adjusted_score*100/old_input.maximum_points;
   ELSIF adjusted_state='missing' AND adjusted_score IS NULL
      AND cfg->>'missing'='zero'
   THEN normal:=0;
   ELSE RETURN jsonb_build_object('ok',false,'reason','invalid-score'); END IF;
   IF normal<min_pass THEN failed_codes:=array_append(failed_codes,old_input.category_code); END IF;
   normalized:=normalized||jsonb_build_object(old_input.category_code,round(normal,4));
   total_weight:=total_weight+old_input.weight_percent;
   pct:=pct+normal*old_input.weight_percent/100;
   input_rows:=input_rows||jsonb_build_array(jsonb_build_object('assessmentId',old_input.assessment_id,
    'categoryId',old_input.category_id,'state',adjusted_state,'score',adjusted_score,
    'maxMarks',old_input.maximum_points,'percent',round(normal,4)));
  END LOOP;
  IF total_weight<>100 OR jsonb_array_length(input_rows)<>jsonb_array_length(cfg->'components')
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid-policy'); END IF;
   -- Numeric rounding is taken from the frozen original grade policy.
  SELECT round(pct,v.rounding_decimals) INTO rounded
  FROM gradebook.grading_policy_version v WHERE v.tenant_id=ctx.tenant_id
    AND v.policy_version_id=released.policy_version_id;
  IF rounded IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','invalid-policy'); END IF;
  SELECT * INTO grade FROM gradebook.grade_scale_level g
  WHERE g.tenant_id=ctx.tenant_id AND g.policy_version_id=released.policy_version_id
   AND g.minimum_percent<=rounded ORDER BY g.minimum_percent DESC,g.scale_level_id LIMIT 1;
  IF grade.scale_level_id IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','invalid-policy'); END IF;
  passed:=grade.passing AND cardinality(failed_codes)=0;
  IF NOT passed AND grade.passing THEN
    SELECT * INTO grade FROM gradebook.grade_scale_level g
    WHERE g.tenant_id=ctx.tenant_id AND g.policy_version_id=released.policy_version_id
      AND NOT g.passing ORDER BY g.minimum_percent ASC,g.scale_level_id LIMIT 1;
    IF grade.scale_level_id IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','invalid-policy'); END IF;
  END IF;

  IF cfg->>'mode'='qualitative' THEN
   revised_gpa:=jsonb_build_object('status','not-applicable');
  ELSE
   SELECT r.assignments INTO frozen FROM academics.basic_exam_grade_course_binding b
   JOIN academics.basic_grade_course_policy_revision r ON r.tenant_id=b.tenant_id
    AND r.policy_id=b.policy_id AND r.revision=b.revision
   WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=link.exam_id;
   IF jsonb_typeof(frozen) IS DISTINCT FROM 'array'
   THEN RETURN jsonb_build_object('ok',false,'reason','allocation-not-configured'); END IF;
   FOR assignment IN SELECT value FROM jsonb_array_elements(frozen) LOOP
    role_value:=assignment->>'requirement';
    IF role_value NOT IN('required','fourth') THEN CONTINUE; END IF;
    course_value:=(assignment->>'courseId')::uuid;
    SELECT s.subject_id INTO chosen_subject FROM academics.basic_exam_subject s
     WHERE s.tenant_id=ctx.tenant_id AND s.exam_id=link.exam_id
       AND s.course_version_id=course_value;
    IF chosen_subject IS NULL THEN
     RETURN jsonb_build_object('ok',false,'reason','invalid-allocation'); END IF;
    IF chosen_subject=link.subject_id THEN
     grade_point_value:=grade.grade_point;pass_value:=passed;
    ELSE
     SELECT COALESCE(dz.grade_point,z.grade_point),
       COALESCE(d.revised_passing,original.passing)
      INTO grade_point_value,pass_value
     FROM academics.basic_exam_result_subject original
     JOIN gradebook.grade_calculation_snapshot z ON z.tenant_id=original.tenant_id
      AND z.snapshot_id=original.snapshot_id
     LEFT JOIN academics.basic_exam_component_correction_decision d ON d.tenant_id=original.tenant_id
      AND d.exam_id=original.exam_id AND d.subject_id=original.subject_id
      AND d.student_profile_id=original.student_profile_id AND d.decision='approved'
     LEFT JOIN gradebook.grade_calculation_snapshot dz ON dz.tenant_id=d.tenant_id
      AND dz.snapshot_id=d.revised_snapshot_id
     WHERE original.tenant_id=ctx.tenant_id AND original.exam_id=link.exam_id
      AND original.student_profile_id=link.student_profile_id AND original.subject_id=chosen_subject;
     IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','invalid-allocation'); END IF;
    END IF;
    gpa_inputs:=gpa_inputs||jsonb_build_array(jsonb_build_object('role',role_value,
      'outcome',jsonb_build_object('status','graded','passing',pass_value,
       'gradePoint',grade_point_value)));
   END LOOP;
   revised_gpa:=academics.basic_exam_gpa_aggregate(cfg,gpa_inputs);
   IF COALESCE(revised_gpa->>'status','') NOT IN('calculated','failed')
   THEN RETURN jsonb_build_object('ok',false,'reason','invalid-allocation'); END IF;
  END IF;
  INSERT INTO gradebook.grade_calculation_snapshot(tenant_id,section_id,reporting_period_id,
   student_profile_id,policy_version_id,category_percentages,calculated_percent,displayed_grade,
   grade_point,formula,calculated_at)
  VALUES(ctx.tenant_id,e.section_id,e.reporting_period_id,link.student_profile_id,
   released.policy_version_id,normalized,rounded,grade.level_label,grade.grade_point,
   'basic-component-correction-v1',now_at)
  RETURNING snapshot_id INTO revision_value;
  FOR source_input IN SELECT value FROM jsonb_array_elements(input_rows) LOOP
   INSERT INTO gradebook.grade_calculation_input(tenant_id,snapshot_id,assessment_id,category_id,
     result_state,raw_score,maximum_points,included,normalized_percent)
   VALUES(ctx.tenant_id,revision_value,(source_input->>'assessmentId')::uuid,
    (source_input->>'categoryId')::uuid,source_input->>'state',(source_input->>'score')::numeric,
    (source_input->>'maxMarks')::numeric,true,(source_input->>'percent')::numeric);
  END LOOP;
  INSERT INTO gradebook.grade_publication(tenant_id,snapshot_id,available_from,published_by,published_at)
  VALUES(ctx.tenant_id,revision_value,now_at,ctx.account_id,now_at);

  SELECT COALESCE(max(d.revision_seq),0)+1 INTO p_seq
   FROM academics.basic_exam_component_correction_decision d
   WHERE d.tenant_id=ctx.tenant_id AND d.exam_id=link.exam_id
    AND d.student_profile_id=link.student_profile_id;
  revision_data:=jsonb_build_object('requestId',req_value,'sourceReleaseHash',expect_hash,
   'sourceSnapshotId',orig.snapshot_id,'newSnapshotId',revision_value,
   'newPercent',rounded,'newGrade',grade.level_label,'newPoint',grade.grade_point,
   'newPassing',passed,'componentFailures',failed_codes,'gpa',revised_gpa,
   'revisionSequence',p_seq);
  revision_hash_value:=encode(public.digest(convert_to(revision_data::text,'UTF8'),'sha256'),'hex');
 END IF;
 INSERT INTO academics.basic_exam_component_correction_decision(
  tenant_id,request_id,exam_id,student_profile_id,subject_id,decision,decision_note,
  prior_release_hash,revised_snapshot_id,revised_passing,revised_component_failures,revised_gpa,
  revision_hash,revision_seq,decided_by,decided_at)
 VALUES(ctx.tenant_id,req_value,link.exam_id,link.student_profile_id,link.subject_id,
  decision_value,reason_value,expect_hash,CASE WHEN decision_value='approved' THEN revision_value END,
  CASE WHEN decision_value='approved' THEN passed END,
  CASE WHEN decision_value='approved' THEN to_jsonb(failed_codes) END,
  CASE WHEN decision_value='approved' THEN revised_gpa END,
  CASE WHEN decision_value='approved' THEN revision_hash_value END,
  CASE WHEN decision_value='approved' THEN p_seq END,ctx.account_id,now_at);
 INSERT INTO gradebook.grade_change_decision(tenant_id,request_id,decision,decision_note,decided_by,decided_at)
 VALUES(ctx.tenant_id,req_value,decision_value,reason_value,ctx.account_id,now_at);
 UPDATE gradebook.grade_change_request SET request_status=decision_value
 WHERE tenant_id=ctx.tenant_id AND request_id=req_value;
 response:=jsonb_build_object('ok',true,'requestId',req_value,'decision',decision_value,
  'snapshotPublished',decision_value='approved','revisionHash',revision_hash_value,
  'revision',p_seq,'replayed',false);
 INSERT INTO platform.operator_domain_command_receipt(tenant_id,membership_id,campus_id,session_id,actor_account_id,
  command_type,idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id)
 VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,
  'academics.component.correct.decide',p_key,request_hash,req_value,response,corr);
 INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata)
 VALUES(ctx.tenant_id,ctx.account_id,'academics.component.correct.decide','grade-change',
  req_value::text,corr::text,jsonb_build_object('decision',decision_value,
   'examId',link.exam_id,'studentId',link.student_profile_id,
   'subjectId',link.subject_id,'revisionHash',revision_hash_value));
 RETURN response;
 EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid');
 WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
END $decide$;
REVOKE ALL ON FUNCTION academics.basic_exam_component_correction_decide(uuid,jsonb,text)
 FROM PUBLIC,app_runtime,app_production_runtime;


-- Prefer the latest authorized immutable revision while preserving all original
-- result/history rows. Rejected requests never change the published report.
CREATE FUNCTION academics.basic_exam_component_revision_readback(
 p_session uuid,p_exam uuid,p_student uuid
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path=pg_catalog,platform,iam,academics,gradebook,pg_temp AS $read$
DECLARE
 base jsonb; ctx record; new_subjects jsonb; newest record; source_count integer;
BEGIN
 -- Existing read checks AAL2 approver, campus, exam, student, original release
 -- and every canonical original published component.
 base:=academics.basic_exam_published_result_read(p_session,p_exam,p_student);
 IF base->>'ok' IS DISTINCT FROM 'true' THEN RETURN base; END IF;
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 SELECT d.revised_gpa,d.revision_seq,d.revision_hash,d.decided_at
 INTO newest
 FROM academics.basic_exam_component_correction_decision d
 WHERE d.tenant_id=ctx.tenant_id AND d.exam_id=p_exam
   AND d.student_profile_id=p_student AND d.decision='approved'
 ORDER BY d.revision_seq DESC LIMIT 1;
 IF NOT FOUND THEN
  RETURN base||jsonb_build_object('revised',false,'revision',0);
 END IF;
 SELECT count(*) INTO source_count FROM academics.basic_exam_component_correction_decision d
 WHERE d.tenant_id=ctx.tenant_id AND d.exam_id=p_exam
  AND d.student_profile_id=p_student AND d.decision='approved';
 IF newest.revision_seq IS DISTINCT FROM source_count
 THEN RETURN jsonb_build_object('ok',false,'reason','grade-publication-review'); END IF;
 SELECT jsonb_agg(
   CASE WHEN d.request_id IS NULL THEN subject.v
   ELSE subject.v||jsonb_build_object(
     'percent',snap.calculated_percent,'label',snap.displayed_grade,
     'gradePoint',snap.grade_point,'passing',d.revised_passing,
     'componentFailures',d.revised_component_failures,
     'revisionHash',d.revision_hash,
     'components',COALESCE((
       SELECT jsonb_agg(jsonb_build_object('code',cat.category_code,'label',cat.category_label,
        'score',inp.raw_score,'maxMarks',inp.maximum_points,'state',inp.result_state)
        ORDER BY cat.category_code)
       FROM gradebook.grade_calculation_input inp
       JOIN gradebook.assessment_category cat
         ON cat.tenant_id=inp.tenant_id AND cat.category_id=inp.category_id
       WHERE inp.tenant_id=snap.tenant_id AND inp.snapshot_id=snap.snapshot_id
     ),'[]'::jsonb))
   END ORDER BY subject.ordinality
 ) INTO new_subjects
 FROM jsonb_array_elements(base->'subjects') WITH ORDINALITY AS subject(v,ordinality)
 LEFT JOIN academics.basic_exam_component_correction_decision d
  ON d.tenant_id=ctx.tenant_id AND d.exam_id=p_exam AND d.student_profile_id=p_student
   AND d.subject_id=(subject.v->>'subjectId')::uuid AND d.decision='approved'
 LEFT JOIN gradebook.grade_calculation_snapshot snap
  ON snap.tenant_id=d.tenant_id AND snap.snapshot_id=d.revised_snapshot_id;
 IF new_subjects IS NULL OR jsonb_array_length(new_subjects)<>jsonb_array_length(base->'subjects')
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(new_subjects) s(v)
  WHERE jsonb_typeof(v->'components') IS DISTINCT FROM 'array'
    OR jsonb_array_length(v->'components')=0)
 THEN RETURN jsonb_build_object('ok',false,'reason','grade-publication-review'); END IF;
 RETURN base||jsonb_build_object('revised',true,'revision',newest.revision_seq,
  'revisionHash',newest.revision_hash,'revisedAt',newest.decided_at,
  'gpa',newest.revised_gpa,'subjects',new_subjects);
END $read$;
REVOKE ALL ON FUNCTION academics.basic_exam_component_revision_readback(uuid,uuid,uuid)
 FROM PUBLIC,app_runtime,app_production_runtime;

INSERT INTO platform.schema_migration(migration_id,stream_id,description)
VALUES('202612070002_BASIC-35_component_correction_decision','BASIC-35',
 'Independent signed canonical grade-change decisions and append-only first revised snapshot/GPA publication')
ON CONFLICT(migration_id) DO NOTHING;
