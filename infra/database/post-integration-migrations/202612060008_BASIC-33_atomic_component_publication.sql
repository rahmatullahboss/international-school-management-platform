-- BASIC-33 source candidate: private signed-session atomic publication.
-- No HTTP/UI exposure in this slice. Runtime EXECUTE count remains 56.
-- Existing canonical snapshots/inputs/publication remain the source of subject grades.
-- Bridges carry exam identity and immutable overall GPA evidence, never duplicate marks.
CREATE TABLE academics.basic_exam_result_release (
 tenant_id uuid NOT NULL,
 exam_id uuid NOT NULL,
 evidence_hash text NOT NULL CHECK(evidence_hash ~ '^[0-9a-f]{64}$'),
 policy_version_id uuid NOT NULL,
 approved_by uuid NOT NULL,
 approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,exam_id),
 FOREIGN KEY(tenant_id,exam_id) REFERENCES academics.basic_exam(tenant_id,exam_id),
 FOREIGN KEY(tenant_id,policy_version_id) REFERENCES gradebook.grading_policy_version(tenant_id,policy_version_id)
);
CREATE TABLE academics.basic_exam_result_student (
 tenant_id uuid NOT NULL, exam_id uuid NOT NULL, student_profile_id uuid NOT NULL,
 gpa_evidence jsonb NOT NULL CHECK(jsonb_typeof(gpa_evidence)='object'),
 PRIMARY KEY(tenant_id,exam_id,student_profile_id),
 FOREIGN KEY(tenant_id,exam_id) REFERENCES academics.basic_exam_result_release(tenant_id,exam_id),
 FOREIGN KEY(tenant_id,exam_id,student_profile_id)
  REFERENCES academics.basic_exam_candidate(tenant_id,exam_id,student_profile_id)
);
CREATE TABLE academics.basic_exam_result_subject (
 tenant_id uuid NOT NULL, exam_id uuid NOT NULL, student_profile_id uuid NOT NULL,
 subject_id uuid NOT NULL, snapshot_id uuid NOT NULL,
 passing boolean NOT NULL, component_failures jsonb NOT NULL CHECK(jsonb_typeof(component_failures)='array'),
 input_versions jsonb NOT NULL CHECK(jsonb_typeof(input_versions)='object'),
 PRIMARY KEY(tenant_id,exam_id,student_profile_id,subject_id),
 UNIQUE(tenant_id,snapshot_id),
 FOREIGN KEY(tenant_id,exam_id,student_profile_id)
  REFERENCES academics.basic_exam_result_student(tenant_id,exam_id,student_profile_id),
 FOREIGN KEY(tenant_id,subject_id) REFERENCES academics.basic_exam_subject(tenant_id,subject_id),
 FOREIGN KEY(tenant_id,snapshot_id) REFERENCES gradebook.grade_calculation_snapshot(tenant_id,snapshot_id)
);
DO $guards$
DECLARE tab text;
BEGIN
 FOREACH tab IN ARRAY ARRAY['basic_exam_result_release','basic_exam_result_student','basic_exam_result_subject'] LOOP
  EXECUTE format('ALTER TABLE academics.%I ENABLE ROW LEVEL SECURITY',tab);
  EXECUTE format('ALTER TABLE academics.%I FORCE ROW LEVEL SECURITY',tab);
  EXECUTE format('CREATE POLICY result_tenant ON academics.%I USING(tenant_id=NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid) WITH CHECK(tenant_id=NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid)',tab);
  EXECUTE format('REVOKE ALL ON academics.%I FROM PUBLIC,app_runtime,app_production_runtime',tab);
  EXECUTE format('CREATE TRIGGER result_append_only BEFORE UPDATE OR DELETE ON academics.%I FOR EACH ROW EXECUTE FUNCTION academics.basic_grade_course_revision_immutable()',tab);
 END LOOP;
END $guards$;

DO $receipt$ DECLARE def text; expr text; BEGIN
 SELECT pg_get_constraintdef(oid) INTO def FROM pg_constraint
 WHERE conrelid='platform.operator_domain_command_receipt'::regclass
  AND conname='operator_domain_command_receipt_command_type_check' AND contype='c';
 IF def IS NULL OR def NOT LIKE 'CHECK (%' THEN RAISE EXCEPTION 'operator receipt constraint missing'; END IF;
 IF def LIKE '%academics.component.finalize%' THEN RETURN; END IF;
 expr:=substring(def FROM 8 FOR length(def)-8);
 EXECUTE 'ALTER TABLE platform.operator_domain_command_receipt DROP CONSTRAINT operator_domain_command_receipt_command_type_check';
 EXECUTE format('ALTER TABLE platform.operator_domain_command_receipt ADD CONSTRAINT operator_domain_command_receipt_command_type_check CHECK ((%s) OR command_type=%L)',expr,'academics.component.finalize');
END $receipt$;

-- Internal deterministic plan. The existing signed preflight obtains the exam row
-- lock and verifies independent approver/tenant/campus before this is called.
CREATE FUNCTION academics.basic_exam_component_release_plan(p_session uuid,p_exam uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog,platform,academics,gradebook,pg_temp AS $plan$
DECLARE ctx record; gate jsonb; e academics.basic_exam%ROWTYPE;
 selected uuid; mode_value text; subjects jsonb; students jsonb; evidence jsonb;
BEGIN
 gate:=platform.basic_exam_component_marks(p_session,'approval-preview',jsonb_build_object('examId',p_exam),'');
 IF gate->>'ok' IS DISTINCT FROM 'true' THEN RETURN gate; END IF;
 IF gate->>'ready' IS DISTINCT FROM 'true' THEN
  RETURN jsonb_build_object('ok',false,'reason',COALESCE(gate->>'reason','incomplete'),'preflight',gate);
 END IF;
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 SELECT * INTO e FROM academics.basic_exam WHERE tenant_id=ctx.tenant_id AND exam_id=p_exam;
 SELECT s.policy_version_id,c.config->>'mode' INTO selected,mode_value
 FROM academics.basic_exam_grading_policy_selection s
 JOIN gradebook.school_grading_policy_config c USING(tenant_id,policy_version_id)
 WHERE s.tenant_id=ctx.tenant_id AND s.exam_id=p_exam;
 IF mode_value NOT IN('numeric','qualitative') OR mode_value IS NULL
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid-policy'); END IF;
 -- Refuse mixed periods and existing unrelated/historical canonical snapshots.
 IF EXISTS(SELECT 1 FROM gradebook.assessment a WHERE a.tenant_id=ctx.tenant_id
  AND a.section_id=e.section_id AND a.reporting_period_id=e.reporting_period_id
  AND (a.assessment_state<>'published' OR NOT EXISTS(
   SELECT 1 FROM academics.basic_exam_component_assessment m
   JOIN academics.basic_exam_subject b ON b.tenant_id=m.tenant_id AND b.subject_id=m.subject_id
   WHERE m.tenant_id=a.tenant_id AND m.assessment_id=a.assessment_id AND b.exam_id=p_exam)))
 OR EXISTS(SELECT 1 FROM gradebook.grade_calculation_snapshot z WHERE z.tenant_id=ctx.tenant_id
  AND z.section_id=e.section_id AND z.reporting_period_id=e.reporting_period_id)
 OR EXISTS(SELECT 1 FROM gradebook.gradebook_lock l WHERE l.tenant_id=ctx.tenant_id
  AND l.section_id=e.section_id AND l.reporting_period_id=e.reporting_period_id)
 OR EXISTS(SELECT 1 FROM academics.basic_exam_result_release q WHERE q.tenant_id=ctx.tenant_id AND q.exam_id=p_exam)
 THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 SELECT jsonb_agg(jsonb_build_object('subjectId',b.subject_id,'studentId',x.student_profile_id,
  'grade',academics.basic_exam_subject_grade_preview(ctx.tenant_id,p_exam,b.subject_id,x.student_profile_id))
  ORDER BY b.subject_id,x.student_profile_id) INTO subjects
 FROM academics.basic_exam_subject b JOIN academics.basic_exam_candidate x USING(tenant_id,exam_id)
 WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=p_exam;
 SELECT jsonb_agg(jsonb_build_object('studentId',x.student_profile_id,
  'gpa',academics.basic_exam_student_gpa_preview(ctx.tenant_id,p_exam,x.student_profile_id))
  ORDER BY x.student_profile_id) INTO students
 FROM academics.basic_exam_candidate x WHERE x.tenant_id=ctx.tenant_id AND x.exam_id=p_exam;
 IF subjects IS NULL OR students IS NULL OR EXISTS(SELECT 1 FROM jsonb_array_elements(subjects) q(v)
  WHERE v->'grade'->>'status' IS DISTINCT FROM 'graded')
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(students) q(v)
  WHERE COALESCE(v->'gpa'->>'status','') NOT IN('calculated','failed','not-applicable'))
 THEN RETURN jsonb_build_object('ok',false,'reason','incomplete'); END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(subjects) q(v)
  JOIN gradebook.grade_scale_level g ON g.tenant_id=ctx.tenant_id AND g.policy_version_id=selected
   AND g.level_label=v->'grade'->>'label'
  WHERE (v->'grade'->>'passing')::boolean=false AND g.passing)
  AND NOT EXISTS(SELECT 1 FROM gradebook.grade_scale_level
   WHERE tenant_id=ctx.tenant_id AND policy_version_id=selected AND NOT passing)
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid-policy'); END IF;
 evidence:=jsonb_build_object('examId',p_exam,'examVersion',e.version,
  'policyId',selected,'sectionId',e.section_id,'periodId',e.reporting_period_id,
  'mode',mode_value,'subjects',subjects,'students',students);
 RETURN jsonb_build_object('ok',true,'evidence',evidence,
  'evidenceHash',encode(public.digest(convert_to(evidence::text,'UTF8'),'sha256'),'hex'),
  'snapshotPublished',false);
END $plan$;
REVOKE ALL ON FUNCTION academics.basic_exam_component_release_plan(uuid,uuid)
 FROM PUBLIC,app_runtime,app_production_runtime;

-- Private writer: authorized by signed session, not by caller-supplied tenant.
-- A stale evidence hash cannot approve a newer marks revision. Every failure
-- before writes returns a rejection; unexpected write failure aborts transaction.
CREATE FUNCTION academics.basic_exam_component_finalize(p_session uuid,p_exam uuid,p_hash text,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog,platform,iam,academics,gradebook,records,tenancy,audit,pg_temp AS $publish$
DECLARE ctx record; e academics.basic_exam%ROWTYPE; plan jsonb; evidence jsonb;
 entry jsonb; grade jsonb; input record; snap uuid; category_value uuid; subject_value uuid;
 student_value uuid; selected uuid; label_value text; corr uuid:=gen_random_uuid();
 previous platform.operator_domain_command_receipt%ROWTYPE; req_hash text; result jsonb;
 publication_time timestamptz:=clock_timestamp();
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 -- Keep the marks.approve role grant. Only the original verified native
 -- Owner can use an AAL1 session; independent Admin/Staff must meet AAL2.
 IF NOT ((ctx.assurance_level IS NOT DISTINCT FROM 'aal2' AND COALESCE((iam.evaluate_browser_permission(p_session,'academics.marks.approve')->>'allowed')::boolean,false))
  OR (ctx.assurance_level='aal1' AND iam.is_native_school_owner_session(p_session)
   AND (iam.evaluate_browser_permission(p_session,'academics.marks.approve')->>'reason') IS NOT DISTINCT FROM 'step-up-required'))
 THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 IF p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' OR p_key IS NULL
  OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$'
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 SELECT ex.* INTO e FROM academics.basic_exam ex JOIN academics.class_section s USING(tenant_id,section_id)
 WHERE ex.tenant_id=ctx.tenant_id AND ex.exam_id=p_exam AND s.campus_id=ctx.campus_id AND ex.state='published'
 FOR UPDATE OF ex;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 req_hash:=encode(public.digest(convert_to(jsonb_build_object('examId',p_exam,'evidenceHash',p_hash)::text,'UTF8'),'sha256'),'hex');
 SELECT * INTO previous FROM platform.operator_domain_command_receipt cr
 WHERE cr.tenant_id=ctx.tenant_id AND cr.membership_id=ctx.membership_id AND cr.campus_id=ctx.campus_id
  AND cr.command_type='academics.component.finalize' AND cr.idempotency_key=p_key;
 IF FOUND THEN
  IF previous.request_hash<>req_hash OR previous.actor_account_id<>ctx.account_id
  THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
  RETURN previous.response_body||jsonb_build_object('replayed',true);
 END IF;
 -- Serialize with existing component Save (same exam row) and lock canonical
 -- assessment/result rows against concurrent mutation before recalculating.
 PERFORM a.assessment_id FROM gradebook.assessment a
 WHERE a.tenant_id=ctx.tenant_id AND a.section_id=e.section_id AND a.reporting_period_id=e.reporting_period_id
 ORDER BY a.assessment_id FOR UPDATE;
 PERFORM ar.assessment_result_id FROM gradebook.assessment_result ar
 JOIN gradebook.assessment a USING(tenant_id,assessment_id)
 WHERE a.tenant_id=ctx.tenant_id AND a.section_id=e.section_id AND a.reporting_period_id=e.reporting_period_id
 ORDER BY ar.assessment_result_id FOR UPDATE OF ar;
 plan:=academics.basic_exam_component_release_plan(p_session,p_exam);
 IF plan->>'ok' IS DISTINCT FROM 'true' THEN RETURN plan; END IF;
 IF plan->>'evidenceHash' IS DISTINCT FROM p_hash
 THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 evidence:=plan->'evidence'; selected:=(evidence->>'policyId')::uuid;
 -- Canonical close and lock in the same transaction as every snapshot/publication.
 UPDATE gradebook.assessment SET assessment_state='closed',moderated_by=ctx.account_id,moderated_at=publication_time
 WHERE tenant_id=ctx.tenant_id AND section_id=e.section_id AND reporting_period_id=e.reporting_period_id;
 INSERT INTO gradebook.gradebook_lock(tenant_id,section_id,reporting_period_id,lock_state,locked_by,locked_at)
 VALUES(ctx.tenant_id,e.section_id,e.reporting_period_id,'locked',ctx.account_id,publication_time);
 UPDATE records.reporting_period SET period_state='closed',version=version+1
 WHERE tenant_id=ctx.tenant_id AND reporting_period_id=e.reporting_period_id;
 INSERT INTO academics.basic_exam_result_release(tenant_id,exam_id,evidence_hash,policy_version_id,approved_by,approved_at)
 VALUES(ctx.tenant_id,p_exam,p_hash,selected,ctx.account_id,publication_time);
 FOR entry IN SELECT value FROM jsonb_array_elements(evidence->'students') LOOP
  INSERT INTO academics.basic_exam_result_student(tenant_id,exam_id,student_profile_id,gpa_evidence)
  VALUES(ctx.tenant_id,p_exam,(entry->>'studentId')::uuid,(entry->'gpa')-'snapshotPublished');
 END LOOP;
 FOR entry IN SELECT value FROM jsonb_array_elements(evidence->'subjects') LOOP
  grade:=entry->'grade'; subject_value:=(entry->>'subjectId')::uuid; student_value:=(entry->>'studentId')::uuid;
  label_value:=grade->>'label';
  -- Snapshot label/point must already match the independently reviewed
  -- preview. Never silently replace only the grade label at publication.
  IF NOT (grade->>'passing')::boolean AND EXISTS(
   SELECT 1 FROM gradebook.grade_scale_level g
   WHERE g.tenant_id=ctx.tenant_id AND g.policy_version_id=selected
    AND g.level_label=label_value AND g.passing)
  THEN RAISE EXCEPTION 'component grade publication mismatch'; END IF;
  INSERT INTO gradebook.grade_calculation_snapshot(tenant_id,section_id,reporting_period_id,student_profile_id,
   policy_version_id,category_percentages,calculated_percent,displayed_grade,grade_point,formula,calculated_at)
  VALUES(ctx.tenant_id,e.section_id,e.reporting_period_id,student_value,selected,grade->'componentPercentages',
   (grade->>'percent')::numeric,label_value,(grade->>'gradePoint')::numeric,'basic-component-v1',publication_time)
  RETURNING snapshot_id INTO snap;
  FOR input IN SELECT key,value FROM jsonb_each(grade->'inputEvidence') LOOP
   SELECT m.category_id INTO STRICT category_value FROM academics.basic_exam_component_assessment m
   WHERE m.tenant_id=ctx.tenant_id AND m.subject_id=subject_value
     AND m.assessment_id=(input.value->>'assessmentId')::uuid;
   INSERT INTO gradebook.grade_calculation_input(tenant_id,snapshot_id,assessment_id,category_id,result_state,
    raw_score,maximum_points,included,normalized_percent)
   VALUES(ctx.tenant_id,snap,(input.value->>'assessmentId')::uuid,category_value,input.value->>'resultState',
    (input.value->>'rawScore')::numeric,(input.value->>'maximumPoints')::numeric,true,(input.value->>'normalizedPercent')::numeric);
  END LOOP;
  INSERT INTO academics.basic_exam_result_subject(tenant_id,exam_id,student_profile_id,subject_id,snapshot_id,passing,component_failures,input_versions)
  VALUES(ctx.tenant_id,p_exam,student_value,subject_value,snap,(grade->>'passing')::boolean,
   grade->'componentFailures',grade->'inputEvidence');
  INSERT INTO gradebook.grade_publication(tenant_id,snapshot_id,available_from,published_by,published_at)
  VALUES(ctx.tenant_id,snap,publication_time,ctx.account_id,publication_time);
 END LOOP;
 UPDATE academics.basic_exam SET version=version+1 WHERE tenant_id=ctx.tenant_id AND exam_id=p_exam;
 result:=jsonb_build_object('ok',true,'examId',p_exam,'evidenceHash',p_hash,'snapshotPublished',true,
  'studentCount',jsonb_array_length(evidence->'students'),'subjectSnapshotCount',jsonb_array_length(evidence->'subjects'),'replayed',false);
 INSERT INTO platform.operator_domain_command_receipt(tenant_id,membership_id,campus_id,session_id,actor_account_id,
  command_type,idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id)
 VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,'academics.component.finalize',p_key,req_hash,p_exam,result,corr);
 INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata)
 VALUES(ctx.tenant_id,ctx.account_id,'academics.component.finalize','exam',p_exam::text,corr::text,
  jsonb_build_object('evidenceHash',p_hash,'policyId',selected,'studentCount',jsonb_array_length(evidence->'students'),
   'subjectSnapshotCount',jsonb_array_length(evidence->'subjects')));
 RETURN result;
 EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
END $publish$;
REVOKE ALL ON FUNCTION academics.basic_exam_component_finalize(uuid,uuid,text,text)
 FROM PUBLIC,app_runtime,app_production_runtime;

-- Read only immutable released evidence, never recalculate from editable live marks.
-- Approver scope only in this slice; student/guardian disclosure requires a
-- separately reviewed identity-linked authorization and publication policy.
CREATE FUNCTION academics.basic_exam_published_result_read(p_session uuid,p_exam uuid,p_student uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path=pg_catalog,platform,iam,academics,gradebook,pg_temp AS $read$
DECLARE ctx record; result jsonb; read_at timestamptz:=clock_timestamp();
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 -- Keep the marks.approve role grant. Only the original verified native
 -- Owner can use an AAL1 session; independent Admin/Staff must meet AAL2.
 IF NOT ((ctx.assurance_level IS NOT DISTINCT FROM 'aal2' AND COALESCE((iam.evaluate_browser_permission(p_session,'academics.marks.approve')->>'allowed')::boolean,false))
  OR (ctx.assurance_level='aal1' AND iam.is_native_school_owner_session(p_session)
   AND (iam.evaluate_browser_permission(p_session,'academics.marks.approve')->>'reason') IS NOT DISTINCT FROM 'step-up-required'))
 THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 SELECT jsonb_build_object('ok',true,'snapshotPublished',true,'examId',p_exam,'studentId',p_student,
  'exam',e.title,'section',sec.section_title,'student',x.student_name,'roll',x.roll,'studentNumber',x.student_number,
  'policyId',rel.policy_version_id,'publishedAt',rel.approved_at,'evidenceHash',rel.evidence_hash,'gpa',st.gpa_evidence-'subjectEvidence',
  'subjects',COALESCE((
    SELECT jsonb_agg(jsonb_build_object('subjectId',b.subject_id,'subject',cv.course_title,
     'percent',z.calculated_percent,'label',z.displayed_grade,'gradePoint',z.grade_point,
     'passing',m.passing,'componentPercentages',z.category_percentages,
     'componentFailures',m.component_failures,
     'components',COALESCE((
       SELECT jsonb_agg(jsonb_build_object('code',ca.category_code,'label',ca.category_label,
         'score',i.raw_score,'maxMarks',i.maximum_points,'state',i.result_state)
         ORDER BY ca.category_code)
       FROM gradebook.grade_calculation_input i
       JOIN gradebook.assessment_category ca ON ca.tenant_id=i.tenant_id AND ca.category_id=i.category_id
       WHERE i.tenant_id=z.tenant_id AND i.snapshot_id=z.snapshot_id
     ),'[]'::jsonb)) ORDER BY b.exam_date,b.starts_at,b.subject_id)
    FROM academics.basic_exam_result_subject m
    JOIN academics.basic_exam_subject b ON b.tenant_id=m.tenant_id AND b.subject_id=m.subject_id AND b.exam_id=m.exam_id
    JOIN academics.course_version cv ON cv.tenant_id=b.tenant_id AND cv.course_version_id=b.course_version_id
    JOIN gradebook.grade_calculation_snapshot z ON z.tenant_id=m.tenant_id AND z.snapshot_id=m.snapshot_id
     AND z.student_profile_id=m.student_profile_id AND z.policy_version_id=rel.policy_version_id
     AND z.section_id=e.section_id AND z.reporting_period_id=e.reporting_period_id
    JOIN gradebook.grade_publication pub ON pub.tenant_id=z.tenant_id AND pub.snapshot_id=z.snapshot_id
    WHERE m.tenant_id=st.tenant_id AND m.exam_id=st.exam_id AND m.student_profile_id=st.student_profile_id
     AND pub.available_from<=read_at
     AND (pub.available_to IS NULL OR pub.available_to>=read_at)
  ),'[]'::jsonb))
 INTO result
 FROM academics.basic_exam_result_student st
 JOIN academics.basic_exam_result_release rel USING(tenant_id,exam_id)
 JOIN academics.basic_exam e USING(tenant_id,exam_id)
 JOIN academics.class_section sec USING(tenant_id,section_id)
 JOIN academics.basic_exam_candidate x USING(tenant_id,exam_id,student_profile_id)
 WHERE st.tenant_id=ctx.tenant_id AND sec.campus_id=ctx.campus_id AND st.exam_id=p_exam AND st.student_profile_id=p_student;
 IF result IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(result->'subjects') s(v)
  WHERE jsonb_array_length(v->'components')=0 OR jsonb_array_length(v->'components')<>(
   SELECT count(*) FROM jsonb_object_keys(v->'componentPercentages')))
 THEN RETURN jsonb_build_object('ok',false,'reason','grade-publication-review'); END IF;
 IF jsonb_array_length(result->'subjects')=0 OR jsonb_array_length(result->'subjects')<>(
  SELECT count(*) FROM academics.basic_exam_subject b WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=p_exam)
 THEN RETURN jsonb_build_object('ok',false,'reason','grade-publication-review'); END IF;
 RETURN result;
END $read$;
REVOKE ALL ON FUNCTION academics.basic_exam_published_result_read(uuid,uuid,uuid)
 FROM PUBLIC,app_runtime,app_production_runtime;

INSERT INTO platform.schema_migration(migration_id,stream_id,description)
VALUES('202612060008_BASIC-33_atomic_component_publication','BASIC-33','Private signed-session atomic component grade release and immutable canonical snapshot bridges')
ON CONFLICT(migration_id) DO NOTHING;
