-- BASIC-31: signed component assessment preparation, teacher-scoped score writer and read/preview.
-- NO finalization, GPA or publication. Reuses the canonical gradebook assessment/result.
-- Source is a candidate stacked on BASIC-29/30; never run ahead of its prerequisites.
CREATE FUNCTION academics.basic_exam_raw_mode_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,academics,pg_temp AS $guard$
BEGIN
 IF NEW.assessment_id IS DISTINCT FROM OLD.assessment_id AND NEW.assessment_id IS NOT NULL
 AND EXISTS(SELECT 1 FROM academics.basic_exam_grading_policy_selection x
  WHERE x.tenant_id=NEW.tenant_id AND x.exam_id=NEW.exam_id)
 THEN RAISE EXCEPTION 'component-policy-requires-component-preparation'; END IF;
 RETURN NEW;
END $guard$;
REVOKE ALL ON FUNCTION academics.basic_exam_raw_mode_guard()
 FROM PUBLIC,app_runtime,app_production_runtime;
CREATE TRIGGER basic_exam_raw_component_mode_guard
 BEFORE UPDATE OF assessment_id ON academics.basic_exam_subject
 FOR EACH ROW EXECUTE FUNCTION academics.basic_exam_raw_mode_guard();

DO $receipt$ DECLARE check_def text; old_expr text; BEGIN
 SELECT pg_get_constraintdef(oid) INTO check_def FROM pg_constraint
 WHERE conrelid='platform.operator_domain_command_receipt'::regclass
 AND conname='operator_domain_command_receipt_command_type_check' AND contype='c';
 IF check_def IS NULL OR check_def NOT LIKE 'CHECK (%'
 THEN RAISE EXCEPTION 'operator receipt constraint missing'; END IF;
 IF check_def LIKE '%academics.component.prepare%' AND check_def LIKE '%academics.component.save%' THEN RETURN; END IF;
 old_expr:=substring(check_def FROM 8 FOR length(check_def)-8);
 EXECUTE 'ALTER TABLE platform.operator_domain_command_receipt DROP CONSTRAINT operator_domain_command_receipt_command_type_check';
 EXECUTE format('ALTER TABLE platform.operator_domain_command_receipt ADD CONSTRAINT operator_domain_command_receipt_command_type_check CHECK ((%s) OR command_type IN (%L,%L))',old_expr,
   'academics.component.prepare','academics.component.save');
END $receipt$;

CREATE FUNCTION platform.basic_exam_component_marks(
 p_session uuid,p_action text,p_payload jsonb,p_key text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,platform,iam,academics,gradebook,records,hr,people,tenancy,audit,pg_temp AS $fn$
DECLARE
 ctx record; zone text; today date; staff_value uuid;
 can_approve boolean; can_write boolean; exam_value uuid; subject_value uuid;
 student_value uuid; e academics.basic_exam%ROWTYPE; sub academics.basic_exam_subject%ROWTYPE;
 a gradebook.assessment%ROWTYPE; category gradebook.assessment_category%ROWTYPE;
 selected uuid; policy gradebook.grading_policy_version%ROWTYPE; config jsonb;
 period_value uuid; earliest date; latest date; weight numeric; maximum_points numeric;
 assessment_value uuid; code_value text; expected_version bigint; comp jsonb;
 previous platform.operator_domain_command_receipt%ROWTYPE; cmd text; digest_value text;
 line jsonb; score_value numeric; state_value text; rows_value jsonb; components_value jsonb;
 result jsonb; corr uuid:=gen_random_uuid(); visible boolean; counter integer;
 approval_total bigint; approval_incomplete bigint; approval_invalid bigint;
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 SELECT time_zone INTO zone FROM tenancy.campus
 WHERE tenant_id=ctx.tenant_id AND campus_id=ctx.campus_id;
 IF zone IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 today:=(clock_timestamp() AT TIME ZONE zone)::date;
 can_approve:=ctx.assurance_level='aal2' AND
 COALESCE((iam.evaluate_browser_permission(p_session,'academics.marks.approve')->>'allowed')::boolean,false);
 can_write:=COALESCE((iam.evaluate_browser_permission(p_session,'academics.marks.write')->>'allowed')::boolean,false);
 IF can_write THEN
  SELECT h.staff_id INTO staff_value
  FROM iam.person_link l JOIN hr.staff_profile h ON h.tenant_id=l.tenant_id
  AND h.person_ref=l.person_id::text
  JOIN people.person p ON p.tenant_id=l.tenant_id AND p.person_id=l.person_id
  WHERE l.tenant_id=ctx.tenant_id AND l.account_id=ctx.account_id
   AND h.campus_id=ctx.campus_id AND h.employment_status='active' AND p.status='active';
 END IF;
 can_write:=can_write AND staff_value IS NOT NULL;
 IF NOT(can_approve OR can_write) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 IF p_action IS NULL OR p_action NOT IN ('mode','prepare','save','detail','preview','approval-preview','release-plan','finalize','published-result') OR
 jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 IF jsonb_typeof(p_payload->'examId') IS DISTINCT FROM 'string'
 OR (p_payload->>'examId') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 exam_value:=(p_payload->>'examId')::uuid;
 SELECT ex.* INTO e FROM academics.basic_exam ex
 JOIN academics.class_section sec USING(tenant_id,section_id)
 WHERE ex.tenant_id=ctx.tenant_id AND ex.exam_id=exam_value
 AND sec.campus_id=ctx.campus_id AND ex.state='published'
 FOR UPDATE OF ex;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 IF NOT(can_approve OR EXISTS(
  SELECT 1 FROM academics.basic_exam_subject b
  JOIN academics.staff_assignment sa ON sa.tenant_id=b.tenant_id
    AND sa.section_id=e.section_id AND sa.staff_profile_id=b.teacher_staff_id
  WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=exam_value
   AND b.teacher_staff_id=staff_value
   AND sa.assignment_role IN('teacher','co-teacher')
   AND sa.effective_from<=today
   AND (sa.effective_to IS NULL OR sa.effective_to>=today)
 )) THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 SELECT sel.policy_version_id INTO selected
 FROM academics.basic_exam_grading_policy_selection sel
 WHERE sel.tenant_id=ctx.tenant_id AND sel.exam_id=exam_value;
 IF p_action='mode' THEN
  IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>1 OR
    NOT(p_payload ? 'examId')
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
  RETURN jsonb_build_object('ok',true,'examId',exam_value,
    'mode',CASE WHEN selected IS NULL THEN 'legacy' ELSE 'component' END,
    'prepared',e.reporting_period_id IS NOT NULL,'examVersion',e.version,
    'canApprove',can_approve,'final',EXISTS(SELECT 1 FROM gradebook.gradebook_lock l WHERE l.tenant_id=ctx.tenant_id AND l.section_id=e.section_id AND l.reporting_period_id=e.reporting_period_id AND l.lock_state='locked'));
 END IF;
 IF selected IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','not-configured'); END IF;
 SELECT v.* INTO policy FROM gradebook.grading_policy_version v
 WHERE v.tenant_id=ctx.tenant_id AND v.policy_version_id=selected
  AND v.publication_state='published' AND v.policy_key LIKE 'school-config:%';
 SELECT s.config INTO config FROM gradebook.school_grading_policy_config s
 WHERE s.tenant_id=ctx.tenant_id AND s.policy_version_id=selected;
 IF policy.policy_version_id IS NULL OR jsonb_typeof(config->'components') IS DISTINCT FROM 'array'
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid-policy'); END IF;
 IF jsonb_array_length(config->'components') NOT BETWEEN 1 AND 8
 OR (SELECT count(*) FROM gradebook.assessment_category ca
  WHERE ca.tenant_id=ctx.tenant_id AND ca.policy_version_id=selected)
   <>jsonb_array_length(config->'components')
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid-policy'); END IF;

 -- BASIC-33 private helpers are installed by the later candidate migration.
 -- Never expose a separate unsigned writer or direct table privileges.
 IF p_action IN('release-plan','finalize','published-result') THEN
  IF NOT can_approve THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
  IF p_action='release-plan' THEN
   IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>1 THEN
    RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   RETURN academics.basic_exam_component_release_plan(p_session,exam_value);
  ELSIF p_action='finalize' THEN
   IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>2
    OR jsonb_typeof(p_payload->'evidenceHash') IS DISTINCT FROM 'string'
    OR (p_payload->>'evidenceHash') !~ '^[0-9a-f]{64}
 -- Finalization must recompute these checks inside its own locked transaction.
 IF p_action='approval-preview' THEN
  IF NOT can_approve THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>1
   OR NOT(p_payload ? 'examId')
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
  IF e.reporting_period_id IS NULL OR EXISTS(
   SELECT 1 FROM academics.basic_exam_subject b WHERE b.tenant_id=ctx.tenant_id
    AND b.exam_id=exam_value AND (b.assessment_id IS NOT NULL OR b.exam_date>today)
  ) OR EXISTS(
   SELECT 1 FROM gradebook.gradebook_lock l WHERE l.tenant_id=ctx.tenant_id
    AND l.section_id=e.section_id AND l.reporting_period_id=e.reporting_period_id
    AND l.lock_state='locked'
  ) THEN RETURN jsonb_build_object('ok',true,'ready',false,'reason','not-ready',
    'examVersion',e.version,'snapshotPublished',false); END IF;
  -- Historical writers remain ineligible even after another user overwrites scores.
  IF EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt cr
   WHERE cr.tenant_id=ctx.tenant_id AND cr.campus_id=ctx.campus_id
    AND cr.command_type='academics.component.save' AND cr.domain_evidence_id=exam_value
    AND cr.actor_account_id=ctx.account_id)
  OR EXISTS(SELECT 1 FROM gradebook.assessment_result ar
   JOIN academics.basic_exam_component_assessment m ON m.tenant_id=ar.tenant_id AND m.assessment_id=ar.assessment_id
   JOIN academics.basic_exam_subject b ON b.tenant_id=m.tenant_id AND b.subject_id=m.subject_id
   WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=exam_value AND ar.entered_by=ctx.account_id)
  THEN RETURN jsonb_build_object('ok',true,'ready',false,'reason','independent-approval-required',
    'examVersion',e.version,'snapshotPublished',false); END IF;
  SELECT count(*),count(*) FILTER(WHERE status='incomplete'),
   count(*) FILTER(WHERE status IS DISTINCT FROM 'graded' AND status IS DISTINCT FROM 'incomplete')
  INTO approval_total,approval_incomplete,approval_invalid
  FROM (
   SELECT academics.basic_exam_subject_grade_preview(ctx.tenant_id,exam_value,b.subject_id,x.student_profile_id)->>'status' AS status
   FROM academics.basic_exam_subject b
   JOIN academics.basic_exam_candidate x ON x.tenant_id=b.tenant_id AND x.exam_id=b.exam_id
   WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=exam_value
  ) checked;
  RETURN jsonb_build_object('ok',true,'ready',approval_total>0 AND approval_incomplete=0 AND approval_invalid=0,
   'examVersion',e.version,'subjectCandidateCount',approval_total,'incompleteCount',approval_incomplete,
   'invalidCount',approval_invalid,'snapshotPublished',false);
 END IF;

 IF p_action='prepare' THEN
  IF NOT can_approve THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>2 OR
  NOT (p_payload ?& ARRAY['examId','expectedVersion']) OR
  jsonb_typeof(p_payload->'expectedVersion') IS DISTINCT FROM 'number' OR
  (p_payload->>'expectedVersion') !~ '^(0|[1-9][0-9]{0,11})$'
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
  expected_version:=(p_payload->>'expectedVersion')::bigint;
 ELSIF p_action='save' THEN
  IF NOT can_write THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>5 OR
   NOT(p_payload ?& ARRAY['examId','subjectId','code','version','lines']) OR
   jsonb_typeof(p_payload->'subjectId') IS DISTINCT FROM 'string' OR
   (p_payload->>'subjectId') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
   OR jsonb_typeof(p_payload->'code') IS DISTINCT FROM 'string' OR
   (p_payload->>'code') !~ '^[A-Z][A-Z0-9_-]{1,19}$' OR
   jsonb_typeof(p_payload->'version') IS DISTINCT FROM 'number' OR
   (p_payload->>'version') !~ '^[1-9][0-9]{0,11}$' OR
   jsonb_typeof(p_payload->'lines') IS DISTINCT FROM 'array' OR
   jsonb_array_length(p_payload->'lines') NOT BETWEEN 1 AND 500
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 ELSIF p_action='detail' THEN
  IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>2 OR
    NOT(p_payload ?& ARRAY['examId','subjectId'])
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 ELSIF p_action='preview' THEN
  IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>3 OR
    NOT(p_payload ?& ARRAY['examId','subjectId','studentId'])
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 END IF;
 IF p_action IN('save','detail','preview') THEN
  IF jsonb_typeof(p_payload->'subjectId') IS DISTINCT FROM 'string' OR
   (p_payload->>'subjectId') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
  subject_value:=(p_payload->>'subjectId')::uuid;
  SELECT b.* INTO sub FROM academics.basic_exam_subject b
  WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=exam_value
   AND b.subject_id=subject_value
   AND (can_approve OR (can_write AND b.teacher_staff_id=staff_value));
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 END IF;
 IF p_action='preview' THEN
  IF jsonb_typeof(p_payload->'studentId') IS DISTINCT FROM 'string' OR
   (p_payload->>'studentId') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
  student_value:=(p_payload->>'studentId')::uuid;
  IF NOT EXISTS(SELECT 1 FROM academics.basic_exam_candidate x
  WHERE x.tenant_id=ctx.tenant_id AND x.exam_id=exam_value
   AND x.student_profile_id=student_value)
  THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
  result:=academics.basic_exam_subject_grade_preview(
   ctx.tenant_id,exam_value,subject_value,student_value);
  RETURN jsonb_build_object('ok',true,'examId',exam_value,'subjectId',subject_value,
   'studentId',student_value,'preview',result,'snapshotPublished',false);
 END IF;
 IF p_action='detail' THEN
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
   'code',ca.category_code,'label',ca.category_label,'weight',ca.weight_percent,
   'assessmentId',detail_assessment.assessment_id,'maxMarks',detail_assessment.maximum_points,'version',detail_assessment.version,
   'rows',COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
       'studentId',x.student_profile_id,'name',x.student_name,'roll',x.roll,
       'state',r.result_state,'score',r.raw_score,
       'absent',r.result_state='missing' AND r.comment='Absent in examination',
       'resultVersion',r.version)
       ORDER BY x.roll)
      FROM academics.basic_exam_candidate x
      LEFT JOIN gradebook.assessment_result r ON r.tenant_id=x.tenant_id
       AND r.assessment_id=detail_assessment.assessment_id AND r.student_profile_id=x.student_profile_id
      WHERE x.tenant_id=ctx.tenant_id AND x.exam_id=exam_value
   ),'[]'::jsonb)
  ) ORDER BY ca.category_code),'[]'::jsonb)
  INTO components_value
  FROM academics.basic_exam_component_assessment m
  JOIN gradebook.assessment detail_assessment ON detail_assessment.tenant_id=m.tenant_id AND detail_assessment.assessment_id=m.assessment_id
  JOIN gradebook.assessment_category ca ON ca.tenant_id=m.tenant_id
   AND ca.category_id=m.category_id
  WHERE m.tenant_id=ctx.tenant_id AND m.subject_id=subject_value;
  RETURN jsonb_build_object('ok',true,'mode','component','examId',exam_value,
   'subjectId',subject_value,'subject',(
    SELECT cv.course_title FROM academics.course_version cv
    WHERE cv.tenant_id=ctx.tenant_id AND cv.course_version_id=sub.course_version_id),
   'prepared',e.reporting_period_id IS NOT NULL,'final',EXISTS(
    SELECT 1 FROM gradebook.gradebook_lock l WHERE l.tenant_id=ctx.tenant_id
    AND l.section_id=e.section_id AND l.reporting_period_id=e.reporting_period_id
    AND l.lock_state='locked'),'components',components_value);
 END IF;
 cmd:=CASE p_action WHEN 'prepare' THEN 'academics.component.prepare'
                     WHEN 'save' THEN 'academics.component.save' END;
 IF cmd IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$'
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 digest_value:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
 SELECT * INTO previous FROM platform.operator_domain_command_receipt cr
 WHERE cr.tenant_id=ctx.tenant_id AND cr.membership_id=ctx.membership_id
 AND cr.campus_id=ctx.campus_id AND cr.command_type=cmd AND cr.idempotency_key=p_key;
 IF FOUND THEN
  IF previous.request_hash<>digest_value
  THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
  RETURN previous.response_body||jsonb_build_object('replayed',true);
 END IF;

 IF p_action='prepare' THEN
  IF e.reporting_period_id IS NOT NULL OR e.version<>expected_version OR
   EXISTS(SELECT 1 FROM academics.basic_exam_subject b WHERE b.tenant_id=ctx.tenant_id
    AND b.exam_id=exam_value AND b.assessment_id IS NOT NULL)
  THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
  SELECT min(b.exam_date),max(b.exam_date) INTO earliest,latest
  FROM academics.basic_exam_subject b WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=exam_value;
  IF earliest IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','incomplete'); END IF;
  -- Prevalidate the entire cross-product to avoid partially prepared exams.
  IF EXISTS(
   SELECT 1 FROM academics.basic_exam_subject b
   CROSS JOIN jsonb_array_elements(config->'components') AS rule(value)
   LEFT JOIN gradebook.assessment_category ca ON ca.tenant_id=ctx.tenant_id
    AND ca.policy_version_id=selected AND ca.category_code=rule.value->>'code'
   WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=exam_value
   AND (b.teacher_staff_id IS NULL OR ca.category_id IS NULL OR
    ca.weight_percent IS DISTINCT FROM (rule.value->>'weight')::numeric OR
    round(b.max_marks*ca.weight_percent/100,4)<=0)
  ) THEN RETURN jsonb_build_object('ok',false,'reason','invalid-policy'); END IF;
  INSERT INTO records.reporting_period(
   tenant_id,academic_year_id,term_id,period_code,period_name,starts_on,ends_on
  ) SELECT ctx.tenant_id,s.academic_year_id,s.term_id,
    'BASIC-EXAM-'||exam_value::text,e.title,earliest,latest
    FROM academics.class_section s WHERE s.tenant_id=ctx.tenant_id
    AND s.section_id=e.section_id
  RETURNING reporting_period_id INTO period_value;
  UPDATE academics.basic_exam SET reporting_period_id=period_value,version=version+1
  WHERE tenant_id=ctx.tenant_id AND exam_id=exam_value;
  FOR sub IN SELECT * FROM academics.basic_exam_subject
   WHERE tenant_id=ctx.tenant_id AND exam_id=exam_value LOOP
   FOR comp IN SELECT value FROM jsonb_array_elements(config->'components') LOOP
    code_value:=comp->>'code';
    SELECT ca.* INTO category FROM gradebook.assessment_category ca
    WHERE ca.tenant_id=ctx.tenant_id AND ca.policy_version_id=selected
    AND ca.category_code=code_value;
    maximum_points:=round(sub.max_marks*category.weight_percent/100,4);
    INSERT INTO gradebook.assessment(
      tenant_id,section_id,reporting_period_id,policy_version_id,category_id,
      assessment_title,maximum_points,due_at,assessment_state
    ) VALUES(ctx.tenant_id,e.section_id,period_value,selected,category.category_id,
      e.title||' · '||code_value,maximum_points,
      (sub.exam_date+sub.ends_at) AT TIME ZONE zone,'published')
    RETURNING assessment_id INTO assessment_value;
    INSERT INTO academics.basic_exam_component_assessment(
      tenant_id,subject_id,category_id,assessment_id
    ) VALUES(ctx.tenant_id,sub.subject_id,category.category_id,assessment_value);
   END LOOP;
  END LOOP;
  result:=jsonb_build_object('ok',true,'examId',exam_value,'mode','component',
    'prepared',true,'examVersion',e.version+1,'replayed',false);
 ELSE
  IF e.reporting_period_id IS NULL OR EXISTS(
   SELECT 1 FROM gradebook.gradebook_lock l WHERE l.tenant_id=ctx.tenant_id
   AND l.section_id=e.section_id AND l.reporting_period_id=e.reporting_period_id
   AND l.lock_state='locked'
  ) THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
  IF sub.teacher_staff_id IS DISTINCT FROM staff_value OR sub.exam_date>today
  THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
  code_value:=p_payload->>'code';
  SELECT ca.* INTO category FROM gradebook.assessment_category ca
  WHERE ca.tenant_id=ctx.tenant_id AND ca.policy_version_id=selected
   AND ca.category_code=code_value;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
  SELECT a1.* INTO a FROM academics.basic_exam_component_assessment m
  JOIN gradebook.assessment a1 ON a1.tenant_id=m.tenant_id
   AND a1.assessment_id=m.assessment_id
  WHERE m.tenant_id=ctx.tenant_id AND m.subject_id=subject_value
    AND m.category_id=category.category_id FOR UPDATE OF a1;
  IF NOT FOUND OR a.assessment_state<>'published' OR
   a.version IS DISTINCT FROM (p_payload->>'version')::bigint
  THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
  rows_value:=p_payload->'lines';
  IF (SELECT count(DISTINCT lower(line_value->>'studentId'))
      FROM jsonb_array_elements(rows_value) AS lines(line_value))
   <>jsonb_array_length(rows_value)
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
  -- Verify every row BEFORE any score write, including exact fields and bounds.
  FOR line IN SELECT value FROM jsonb_array_elements(rows_value) LOOP
   IF jsonb_typeof(line) IS DISTINCT FROM 'object'
   THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   IF (SELECT count(*) FROM jsonb_object_keys(line))<>3 OR
      NOT (line ?& ARRAY['studentId','state','score']) OR
      jsonb_typeof(line->'studentId') IS DISTINCT FROM 'string' OR
      (line->>'studentId') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
   THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   student_value:=(line->>'studentId')::uuid;
   IF NOT EXISTS(SELECT 1 FROM academics.basic_exam_candidate x
    WHERE x.tenant_id=ctx.tenant_id AND x.exam_id=exam_value
     AND x.student_profile_id=student_value)
   THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
   state_value:=line->>'state';
   IF state_value='absent' AND jsonb_typeof(line->'score')='null' THEN NULL;
   ELSIF state_value='scored' AND jsonb_typeof(line->'score')='number' AND
     (line->>'score') ~ '^(0|[1-9][0-9]{0,7})(\.[0-9]{1,2})?$' AND
     (line->>'score')::numeric BETWEEN 0 AND a.maximum_points
   THEN NULL;
   ELSE RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
  END LOOP;
  FOR line IN SELECT value FROM jsonb_array_elements(rows_value) LOOP
   INSERT INTO gradebook.assessment_result(
    tenant_id,assessment_id,student_profile_id,result_state,raw_score,comment,entered_by
   ) VALUES(ctx.tenant_id,a.assessment_id,(line->>'studentId')::uuid,
     CASE WHEN line->>'state'='absent' THEN 'missing' ELSE 'scored' END,
     (line->>'score')::numeric,
     CASE WHEN line->>'state'='absent' THEN 'Absent in examination' END,ctx.account_id)
   ON CONFLICT(tenant_id,assessment_id,student_profile_id)
   DO UPDATE SET result_state=EXCLUDED.result_state,raw_score=EXCLUDED.raw_score,
    comment=EXCLUDED.comment,entered_by=EXCLUDED.entered_by,
    entered_at=clock_timestamp(),version=gradebook.assessment_result.version+1;
  END LOOP;
  UPDATE gradebook.assessment SET version=version+1
  WHERE tenant_id=ctx.tenant_id AND assessment_id=a.assessment_id;
  result:=jsonb_build_object('ok',true,'examId',exam_value,
    'subjectId',subject_value,'component',code_value,
    'version',a.version+1,'replayed',false);
 END IF;
 INSERT INTO platform.operator_domain_command_receipt(
  tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,
  idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id
 ) VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,
  cmd,p_key,digest_value,exam_value,result,corr);
 INSERT INTO audit.audit_event(
  tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata
 ) VALUES(ctx.tenant_id,ctx.account_id,cmd,'exam',exam_value::text,corr::text,
   jsonb_build_object('mode','component','subjectId',subject_value,'code',code_value,
    'lineCount',CASE WHEN p_action='save' THEN jsonb_array_length(rows_value) ELSE NULL END,
    'policyId',selected));
 RETURN result;
 EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range
 OR invalid_datetime_format OR datetime_field_overflow
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid');
 WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
END $fn$;
REVOKE ALL ON FUNCTION platform.basic_exam_component_marks(uuid,text,jsonb,text)
 FROM PUBLIC,app_runtime;
GRANT EXECUTE ON FUNCTION platform.basic_exam_component_marks(uuid,text,jsonb,text)
 TO app_production_runtime;
-- Reviewed SECURITY DEFINER count: new component command 55 -> 56.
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

  IF executable_security_definer_count <> 56 THEN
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
VALUES('202612060006_BASIC-31_component_marks_commands','BASIC-31',
 'Signed component assessment preparation and teacher-scoped score saves; no calculated publication')
ON CONFLICT(migration_id) DO NOTHING;

   THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   RETURN academics.basic_exam_component_finalize(p_session,exam_value,p_payload->>'evidenceHash',p_key);
  ELSE
   IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>2
    OR jsonb_typeof(p_payload->'studentId') IS DISTINCT FROM 'string'
    OR (p_payload->>'studentId') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}
 -- Finalization must recompute these checks inside its own locked transaction.
 IF p_action='approval-preview' THEN
  IF NOT can_approve THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>1
   OR NOT(p_payload ? 'examId')
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
  IF e.reporting_period_id IS NULL OR EXISTS(
   SELECT 1 FROM academics.basic_exam_subject b WHERE b.tenant_id=ctx.tenant_id
    AND b.exam_id=exam_value AND (b.assessment_id IS NOT NULL OR b.exam_date>today)
  ) OR EXISTS(
   SELECT 1 FROM gradebook.gradebook_lock l WHERE l.tenant_id=ctx.tenant_id
    AND l.section_id=e.section_id AND l.reporting_period_id=e.reporting_period_id
    AND l.lock_state='locked'
  ) THEN RETURN jsonb_build_object('ok',true,'ready',false,'reason','not-ready',
    'examVersion',e.version,'snapshotPublished',false); END IF;
  -- Historical writers remain ineligible even after another user overwrites scores.
  IF EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt cr
   WHERE cr.tenant_id=ctx.tenant_id AND cr.campus_id=ctx.campus_id
    AND cr.command_type='academics.component.save' AND cr.domain_evidence_id=exam_value
    AND cr.actor_account_id=ctx.account_id)
  OR EXISTS(SELECT 1 FROM gradebook.assessment_result ar
   JOIN academics.basic_exam_component_assessment m ON m.tenant_id=ar.tenant_id AND m.assessment_id=ar.assessment_id
   JOIN academics.basic_exam_subject b ON b.tenant_id=m.tenant_id AND b.subject_id=m.subject_id
   WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=exam_value AND ar.entered_by=ctx.account_id)
  THEN RETURN jsonb_build_object('ok',true,'ready',false,'reason','independent-approval-required',
    'examVersion',e.version,'snapshotPublished',false); END IF;
  SELECT count(*),count(*) FILTER(WHERE status='incomplete'),
   count(*) FILTER(WHERE status IS DISTINCT FROM 'graded' AND status IS DISTINCT FROM 'incomplete')
  INTO approval_total,approval_incomplete,approval_invalid
  FROM (
   SELECT academics.basic_exam_subject_grade_preview(ctx.tenant_id,exam_value,b.subject_id,x.student_profile_id)->>'status' AS status
   FROM academics.basic_exam_subject b
   JOIN academics.basic_exam_candidate x ON x.tenant_id=b.tenant_id AND x.exam_id=b.exam_id
   WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=exam_value
  ) checked;
  RETURN jsonb_build_object('ok',true,'ready',approval_total>0 AND approval_incomplete=0 AND approval_invalid=0,
   'examVersion',e.version,'subjectCandidateCount',approval_total,'incompleteCount',approval_incomplete,
   'invalidCount',approval_invalid,'snapshotPublished',false);
 END IF;

 IF p_action='prepare' THEN
  IF NOT can_approve THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>2 OR
  NOT (p_payload ?& ARRAY['examId','expectedVersion']) OR
  jsonb_typeof(p_payload->'expectedVersion') IS DISTINCT FROM 'number' OR
  (p_payload->>'expectedVersion') !~ '^(0|[1-9][0-9]{0,11})$'
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
  expected_version:=(p_payload->>'expectedVersion')::bigint;
 ELSIF p_action='save' THEN
  IF NOT can_write THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>5 OR
   NOT(p_payload ?& ARRAY['examId','subjectId','code','version','lines']) OR
   jsonb_typeof(p_payload->'subjectId') IS DISTINCT FROM 'string' OR
   (p_payload->>'subjectId') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
   OR jsonb_typeof(p_payload->'code') IS DISTINCT FROM 'string' OR
   (p_payload->>'code') !~ '^[A-Z][A-Z0-9_-]{1,19}$' OR
   jsonb_typeof(p_payload->'version') IS DISTINCT FROM 'number' OR
   (p_payload->>'version') !~ '^[1-9][0-9]{0,11}$' OR
   jsonb_typeof(p_payload->'lines') IS DISTINCT FROM 'array' OR
   jsonb_array_length(p_payload->'lines') NOT BETWEEN 1 AND 500
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 ELSIF p_action='detail' THEN
  IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>2 OR
    NOT(p_payload ?& ARRAY['examId','subjectId'])
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 ELSIF p_action='preview' THEN
  IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>3 OR
    NOT(p_payload ?& ARRAY['examId','subjectId','studentId'])
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 END IF;
 IF p_action IN('save','detail','preview') THEN
  IF jsonb_typeof(p_payload->'subjectId') IS DISTINCT FROM 'string' OR
   (p_payload->>'subjectId') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
  subject_value:=(p_payload->>'subjectId')::uuid;
  SELECT b.* INTO sub FROM academics.basic_exam_subject b
  WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=exam_value
   AND b.subject_id=subject_value
   AND (can_approve OR (can_write AND b.teacher_staff_id=staff_value));
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 END IF;
 IF p_action='preview' THEN
  IF jsonb_typeof(p_payload->'studentId') IS DISTINCT FROM 'string' OR
   (p_payload->>'studentId') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
  student_value:=(p_payload->>'studentId')::uuid;
  IF NOT EXISTS(SELECT 1 FROM academics.basic_exam_candidate x
  WHERE x.tenant_id=ctx.tenant_id AND x.exam_id=exam_value
   AND x.student_profile_id=student_value)
  THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
  result:=academics.basic_exam_subject_grade_preview(
   ctx.tenant_id,exam_value,subject_value,student_value);
  RETURN jsonb_build_object('ok',true,'examId',exam_value,'subjectId',subject_value,
   'studentId',student_value,'preview',result,'snapshotPublished',false);
 END IF;
 IF p_action='detail' THEN
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
   'code',ca.category_code,'label',ca.category_label,'weight',ca.weight_percent,
   'assessmentId',detail_assessment.assessment_id,'maxMarks',detail_assessment.maximum_points,'version',detail_assessment.version,
   'rows',COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
       'studentId',x.student_profile_id,'name',x.student_name,'roll',x.roll,
       'state',r.result_state,'score',r.raw_score,
       'absent',r.result_state='missing' AND r.comment='Absent in examination',
       'resultVersion',r.version)
       ORDER BY x.roll)
      FROM academics.basic_exam_candidate x
      LEFT JOIN gradebook.assessment_result r ON r.tenant_id=x.tenant_id
       AND r.assessment_id=detail_assessment.assessment_id AND r.student_profile_id=x.student_profile_id
      WHERE x.tenant_id=ctx.tenant_id AND x.exam_id=exam_value
   ),'[]'::jsonb)
  ) ORDER BY ca.category_code),'[]'::jsonb)
  INTO components_value
  FROM academics.basic_exam_component_assessment m
  JOIN gradebook.assessment detail_assessment ON detail_assessment.tenant_id=m.tenant_id AND detail_assessment.assessment_id=m.assessment_id
  JOIN gradebook.assessment_category ca ON ca.tenant_id=m.tenant_id
   AND ca.category_id=m.category_id
  WHERE m.tenant_id=ctx.tenant_id AND m.subject_id=subject_value;
  RETURN jsonb_build_object('ok',true,'mode','component','examId',exam_value,
   'subjectId',subject_value,'subject',(
    SELECT cv.course_title FROM academics.course_version cv
    WHERE cv.tenant_id=ctx.tenant_id AND cv.course_version_id=sub.course_version_id),
   'prepared',e.reporting_period_id IS NOT NULL,'final',EXISTS(
    SELECT 1 FROM gradebook.gradebook_lock l WHERE l.tenant_id=ctx.tenant_id
    AND l.section_id=e.section_id AND l.reporting_period_id=e.reporting_period_id
    AND l.lock_state='locked'),'components',components_value);
 END IF;
 cmd:=CASE p_action WHEN 'prepare' THEN 'academics.component.prepare'
                     WHEN 'save' THEN 'academics.component.save' END;
 IF cmd IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$'
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 digest_value:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
 SELECT * INTO previous FROM platform.operator_domain_command_receipt cr
 WHERE cr.tenant_id=ctx.tenant_id AND cr.membership_id=ctx.membership_id
 AND cr.campus_id=ctx.campus_id AND cr.command_type=cmd AND cr.idempotency_key=p_key;
 IF FOUND THEN
  IF previous.request_hash<>digest_value
  THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
  RETURN previous.response_body||jsonb_build_object('replayed',true);
 END IF;

 IF p_action='prepare' THEN
  IF e.reporting_period_id IS NOT NULL OR e.version<>expected_version OR
   EXISTS(SELECT 1 FROM academics.basic_exam_subject b WHERE b.tenant_id=ctx.tenant_id
    AND b.exam_id=exam_value AND b.assessment_id IS NOT NULL)
  THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
  SELECT min(b.exam_date),max(b.exam_date) INTO earliest,latest
  FROM academics.basic_exam_subject b WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=exam_value;
  IF earliest IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','incomplete'); END IF;
  -- Prevalidate the entire cross-product to avoid partially prepared exams.
  IF EXISTS(
   SELECT 1 FROM academics.basic_exam_subject b
   CROSS JOIN jsonb_array_elements(config->'components') AS rule(value)
   LEFT JOIN gradebook.assessment_category ca ON ca.tenant_id=ctx.tenant_id
    AND ca.policy_version_id=selected AND ca.category_code=rule.value->>'code'
   WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=exam_value
   AND (b.teacher_staff_id IS NULL OR ca.category_id IS NULL OR
    ca.weight_percent IS DISTINCT FROM (rule.value->>'weight')::numeric OR
    round(b.max_marks*ca.weight_percent/100,4)<=0)
  ) THEN RETURN jsonb_build_object('ok',false,'reason','invalid-policy'); END IF;
  INSERT INTO records.reporting_period(
   tenant_id,academic_year_id,term_id,period_code,period_name,starts_on,ends_on
  ) SELECT ctx.tenant_id,s.academic_year_id,s.term_id,
    'BASIC-EXAM-'||exam_value::text,e.title,earliest,latest
    FROM academics.class_section s WHERE s.tenant_id=ctx.tenant_id
    AND s.section_id=e.section_id
  RETURNING reporting_period_id INTO period_value;
  UPDATE academics.basic_exam SET reporting_period_id=period_value,version=version+1
  WHERE tenant_id=ctx.tenant_id AND exam_id=exam_value;
  FOR sub IN SELECT * FROM academics.basic_exam_subject
   WHERE tenant_id=ctx.tenant_id AND exam_id=exam_value LOOP
   FOR comp IN SELECT value FROM jsonb_array_elements(config->'components') LOOP
    code_value:=comp->>'code';
    SELECT ca.* INTO category FROM gradebook.assessment_category ca
    WHERE ca.tenant_id=ctx.tenant_id AND ca.policy_version_id=selected
    AND ca.category_code=code_value;
    maximum_points:=round(sub.max_marks*category.weight_percent/100,4);
    INSERT INTO gradebook.assessment(
      tenant_id,section_id,reporting_period_id,policy_version_id,category_id,
      assessment_title,maximum_points,due_at,assessment_state
    ) VALUES(ctx.tenant_id,e.section_id,period_value,selected,category.category_id,
      e.title||' · '||code_value,maximum_points,
      (sub.exam_date+sub.ends_at) AT TIME ZONE zone,'published')
    RETURNING assessment_id INTO assessment_value;
    INSERT INTO academics.basic_exam_component_assessment(
      tenant_id,subject_id,category_id,assessment_id
    ) VALUES(ctx.tenant_id,sub.subject_id,category.category_id,assessment_value);
   END LOOP;
  END LOOP;
  result:=jsonb_build_object('ok',true,'examId',exam_value,'mode','component',
    'prepared',true,'examVersion',e.version+1,'replayed',false);
 ELSE
  IF e.reporting_period_id IS NULL OR EXISTS(
   SELECT 1 FROM gradebook.gradebook_lock l WHERE l.tenant_id=ctx.tenant_id
   AND l.section_id=e.section_id AND l.reporting_period_id=e.reporting_period_id
   AND l.lock_state='locked'
  ) THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
  IF sub.teacher_staff_id IS DISTINCT FROM staff_value OR sub.exam_date>today
  THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
  code_value:=p_payload->>'code';
  SELECT ca.* INTO category FROM gradebook.assessment_category ca
  WHERE ca.tenant_id=ctx.tenant_id AND ca.policy_version_id=selected
   AND ca.category_code=code_value;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
  SELECT a1.* INTO a FROM academics.basic_exam_component_assessment m
  JOIN gradebook.assessment a1 ON a1.tenant_id=m.tenant_id
   AND a1.assessment_id=m.assessment_id
  WHERE m.tenant_id=ctx.tenant_id AND m.subject_id=subject_value
    AND m.category_id=category.category_id FOR UPDATE OF a1;
  IF NOT FOUND OR a.assessment_state<>'published' OR
   a.version IS DISTINCT FROM (p_payload->>'version')::bigint
  THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
  rows_value:=p_payload->'lines';
  IF (SELECT count(DISTINCT lower(line_value->>'studentId'))
      FROM jsonb_array_elements(rows_value) AS lines(line_value))
   <>jsonb_array_length(rows_value)
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
  -- Verify every row BEFORE any score write, including exact fields and bounds.
  FOR line IN SELECT value FROM jsonb_array_elements(rows_value) LOOP
   IF jsonb_typeof(line) IS DISTINCT FROM 'object'
   THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   IF (SELECT count(*) FROM jsonb_object_keys(line))<>3 OR
      NOT (line ?& ARRAY['studentId','state','score']) OR
      jsonb_typeof(line->'studentId') IS DISTINCT FROM 'string' OR
      (line->>'studentId') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
   THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   student_value:=(line->>'studentId')::uuid;
   IF NOT EXISTS(SELECT 1 FROM academics.basic_exam_candidate x
    WHERE x.tenant_id=ctx.tenant_id AND x.exam_id=exam_value
     AND x.student_profile_id=student_value)
   THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
   state_value:=line->>'state';
   IF state_value='absent' AND jsonb_typeof(line->'score')='null' THEN NULL;
   ELSIF state_value='scored' AND jsonb_typeof(line->'score')='number' AND
     (line->>'score') ~ '^(0|[1-9][0-9]{0,7})(\.[0-9]{1,2})?$' AND
     (line->>'score')::numeric BETWEEN 0 AND a.maximum_points
   THEN NULL;
   ELSE RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
  END LOOP;
  FOR line IN SELECT value FROM jsonb_array_elements(rows_value) LOOP
   INSERT INTO gradebook.assessment_result(
    tenant_id,assessment_id,student_profile_id,result_state,raw_score,comment,entered_by
   ) VALUES(ctx.tenant_id,a.assessment_id,(line->>'studentId')::uuid,
     CASE WHEN line->>'state'='absent' THEN 'missing' ELSE 'scored' END,
     (line->>'score')::numeric,
     CASE WHEN line->>'state'='absent' THEN 'Absent in examination' END,ctx.account_id)
   ON CONFLICT(tenant_id,assessment_id,student_profile_id)
   DO UPDATE SET result_state=EXCLUDED.result_state,raw_score=EXCLUDED.raw_score,
    comment=EXCLUDED.comment,entered_by=EXCLUDED.entered_by,
    entered_at=clock_timestamp(),version=gradebook.assessment_result.version+1;
  END LOOP;
  UPDATE gradebook.assessment SET version=version+1
  WHERE tenant_id=ctx.tenant_id AND assessment_id=a.assessment_id;
  result:=jsonb_build_object('ok',true,'examId',exam_value,
    'subjectId',subject_value,'component',code_value,
    'version',a.version+1,'replayed',false);
 END IF;
 INSERT INTO platform.operator_domain_command_receipt(
  tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,
  idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id
 ) VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,
  cmd,p_key,digest_value,exam_value,result,corr);
 INSERT INTO audit.audit_event(
  tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata
 ) VALUES(ctx.tenant_id,ctx.account_id,cmd,'exam',exam_value::text,corr::text,
   jsonb_build_object('mode','component','subjectId',subject_value,'code',code_value,
    'lineCount',CASE WHEN p_action='save' THEN jsonb_array_length(rows_value) ELSE NULL END,
    'policyId',selected));
 RETURN result;
 EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range
 OR invalid_datetime_format OR datetime_field_overflow
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid');
 WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
END $fn$;
REVOKE ALL ON FUNCTION platform.basic_exam_component_marks(uuid,text,jsonb,text)
 FROM PUBLIC,app_runtime;
GRANT EXECUTE ON FUNCTION platform.basic_exam_component_marks(uuid,text,jsonb,text)
 TO app_production_runtime;
-- Reviewed SECURITY DEFINER count: new component command 55 -> 56.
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

  IF executable_security_definer_count <> 56 THEN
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
VALUES('202612060006_BASIC-31_component_marks_commands','BASIC-31',
 'Signed component assessment preparation and teacher-scoped score saves; no calculated publication')
ON CONFLICT(migration_id) DO NOTHING;

   THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   RETURN academics.basic_exam_published_result_read(p_session,exam_value,(p_payload->>'studentId')::uuid);
  END IF;
 END IF;

 -- Read-only approval preflight; not a publication or authorization token.
 -- Finalization must recompute these checks inside its own locked transaction.
 IF p_action='approval-preview' THEN
  IF NOT can_approve THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>1
   OR NOT(p_payload ? 'examId')
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
  IF e.reporting_period_id IS NULL OR EXISTS(
   SELECT 1 FROM academics.basic_exam_subject b WHERE b.tenant_id=ctx.tenant_id
    AND b.exam_id=exam_value AND (b.assessment_id IS NOT NULL OR b.exam_date>today)
  ) OR EXISTS(
   SELECT 1 FROM gradebook.gradebook_lock l WHERE l.tenant_id=ctx.tenant_id
    AND l.section_id=e.section_id AND l.reporting_period_id=e.reporting_period_id
    AND l.lock_state='locked'
  ) THEN RETURN jsonb_build_object('ok',true,'ready',false,'reason','not-ready',
    'examVersion',e.version,'snapshotPublished',false); END IF;
  -- Historical writers remain ineligible even after another user overwrites scores.
  IF EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt cr
   WHERE cr.tenant_id=ctx.tenant_id AND cr.campus_id=ctx.campus_id
    AND cr.command_type='academics.component.save' AND cr.domain_evidence_id=exam_value
    AND cr.actor_account_id=ctx.account_id)
  OR EXISTS(SELECT 1 FROM gradebook.assessment_result ar
   JOIN academics.basic_exam_component_assessment m ON m.tenant_id=ar.tenant_id AND m.assessment_id=ar.assessment_id
   JOIN academics.basic_exam_subject b ON b.tenant_id=m.tenant_id AND b.subject_id=m.subject_id
   WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=exam_value AND ar.entered_by=ctx.account_id)
  THEN RETURN jsonb_build_object('ok',true,'ready',false,'reason','independent-approval-required',
    'examVersion',e.version,'snapshotPublished',false); END IF;
  SELECT count(*),count(*) FILTER(WHERE status='incomplete'),
   count(*) FILTER(WHERE status IS DISTINCT FROM 'graded' AND status IS DISTINCT FROM 'incomplete')
  INTO approval_total,approval_incomplete,approval_invalid
  FROM (
   SELECT academics.basic_exam_subject_grade_preview(ctx.tenant_id,exam_value,b.subject_id,x.student_profile_id)->>'status' AS status
   FROM academics.basic_exam_subject b
   JOIN academics.basic_exam_candidate x ON x.tenant_id=b.tenant_id AND x.exam_id=b.exam_id
   WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=exam_value
  ) checked;
  RETURN jsonb_build_object('ok',true,'ready',approval_total>0 AND approval_incomplete=0 AND approval_invalid=0,
   'examVersion',e.version,'subjectCandidateCount',approval_total,'incompleteCount',approval_incomplete,
   'invalidCount',approval_invalid,'snapshotPublished',false);
 END IF;

 IF p_action='prepare' THEN
  IF NOT can_approve THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>2 OR
  NOT (p_payload ?& ARRAY['examId','expectedVersion']) OR
  jsonb_typeof(p_payload->'expectedVersion') IS DISTINCT FROM 'number' OR
  (p_payload->>'expectedVersion') !~ '^(0|[1-9][0-9]{0,11})$'
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
  expected_version:=(p_payload->>'expectedVersion')::bigint;
 ELSIF p_action='save' THEN
  IF NOT can_write THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>5 OR
   NOT(p_payload ?& ARRAY['examId','subjectId','code','version','lines']) OR
   jsonb_typeof(p_payload->'subjectId') IS DISTINCT FROM 'string' OR
   (p_payload->>'subjectId') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
   OR jsonb_typeof(p_payload->'code') IS DISTINCT FROM 'string' OR
   (p_payload->>'code') !~ '^[A-Z][A-Z0-9_-]{1,19}$' OR
   jsonb_typeof(p_payload->'version') IS DISTINCT FROM 'number' OR
   (p_payload->>'version') !~ '^[1-9][0-9]{0,11}$' OR
   jsonb_typeof(p_payload->'lines') IS DISTINCT FROM 'array' OR
   jsonb_array_length(p_payload->'lines') NOT BETWEEN 1 AND 500
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 ELSIF p_action='detail' THEN
  IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>2 OR
    NOT(p_payload ?& ARRAY['examId','subjectId'])
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 ELSIF p_action='preview' THEN
  IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>3 OR
    NOT(p_payload ?& ARRAY['examId','subjectId','studentId'])
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 END IF;
 IF p_action IN('save','detail','preview') THEN
  IF jsonb_typeof(p_payload->'subjectId') IS DISTINCT FROM 'string' OR
   (p_payload->>'subjectId') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
  subject_value:=(p_payload->>'subjectId')::uuid;
  SELECT b.* INTO sub FROM academics.basic_exam_subject b
  WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=exam_value
   AND b.subject_id=subject_value
   AND (can_approve OR (can_write AND b.teacher_staff_id=staff_value));
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 END IF;
 IF p_action='preview' THEN
  IF jsonb_typeof(p_payload->'studentId') IS DISTINCT FROM 'string' OR
   (p_payload->>'studentId') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
  student_value:=(p_payload->>'studentId')::uuid;
  IF NOT EXISTS(SELECT 1 FROM academics.basic_exam_candidate x
  WHERE x.tenant_id=ctx.tenant_id AND x.exam_id=exam_value
   AND x.student_profile_id=student_value)
  THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
  result:=academics.basic_exam_subject_grade_preview(
   ctx.tenant_id,exam_value,subject_value,student_value);
  RETURN jsonb_build_object('ok',true,'examId',exam_value,'subjectId',subject_value,
   'studentId',student_value,'preview',result,'snapshotPublished',false);
 END IF;
 IF p_action='detail' THEN
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
   'code',ca.category_code,'label',ca.category_label,'weight',ca.weight_percent,
   'assessmentId',detail_assessment.assessment_id,'maxMarks',detail_assessment.maximum_points,'version',detail_assessment.version,
   'rows',COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
       'studentId',x.student_profile_id,'name',x.student_name,'roll',x.roll,
       'state',r.result_state,'score',r.raw_score,
       'absent',r.result_state='missing' AND r.comment='Absent in examination',
       'resultVersion',r.version)
       ORDER BY x.roll)
      FROM academics.basic_exam_candidate x
      LEFT JOIN gradebook.assessment_result r ON r.tenant_id=x.tenant_id
       AND r.assessment_id=detail_assessment.assessment_id AND r.student_profile_id=x.student_profile_id
      WHERE x.tenant_id=ctx.tenant_id AND x.exam_id=exam_value
   ),'[]'::jsonb)
  ) ORDER BY ca.category_code),'[]'::jsonb)
  INTO components_value
  FROM academics.basic_exam_component_assessment m
  JOIN gradebook.assessment detail_assessment ON detail_assessment.tenant_id=m.tenant_id AND detail_assessment.assessment_id=m.assessment_id
  JOIN gradebook.assessment_category ca ON ca.tenant_id=m.tenant_id
   AND ca.category_id=m.category_id
  WHERE m.tenant_id=ctx.tenant_id AND m.subject_id=subject_value;
  RETURN jsonb_build_object('ok',true,'mode','component','examId',exam_value,
   'subjectId',subject_value,'subject',(
    SELECT cv.course_title FROM academics.course_version cv
    WHERE cv.tenant_id=ctx.tenant_id AND cv.course_version_id=sub.course_version_id),
   'prepared',e.reporting_period_id IS NOT NULL,'final',EXISTS(
    SELECT 1 FROM gradebook.gradebook_lock l WHERE l.tenant_id=ctx.tenant_id
    AND l.section_id=e.section_id AND l.reporting_period_id=e.reporting_period_id
    AND l.lock_state='locked'),'components',components_value);
 END IF;
 cmd:=CASE p_action WHEN 'prepare' THEN 'academics.component.prepare'
                     WHEN 'save' THEN 'academics.component.save' END;
 IF cmd IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$'
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 digest_value:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
 SELECT * INTO previous FROM platform.operator_domain_command_receipt cr
 WHERE cr.tenant_id=ctx.tenant_id AND cr.membership_id=ctx.membership_id
 AND cr.campus_id=ctx.campus_id AND cr.command_type=cmd AND cr.idempotency_key=p_key;
 IF FOUND THEN
  IF previous.request_hash<>digest_value
  THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
  RETURN previous.response_body||jsonb_build_object('replayed',true);
 END IF;

 IF p_action='prepare' THEN
  IF e.reporting_period_id IS NOT NULL OR e.version<>expected_version OR
   EXISTS(SELECT 1 FROM academics.basic_exam_subject b WHERE b.tenant_id=ctx.tenant_id
    AND b.exam_id=exam_value AND b.assessment_id IS NOT NULL)
  THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
  SELECT min(b.exam_date),max(b.exam_date) INTO earliest,latest
  FROM academics.basic_exam_subject b WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=exam_value;
  IF earliest IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','incomplete'); END IF;
  -- Prevalidate the entire cross-product to avoid partially prepared exams.
  IF EXISTS(
   SELECT 1 FROM academics.basic_exam_subject b
   CROSS JOIN jsonb_array_elements(config->'components') AS rule(value)
   LEFT JOIN gradebook.assessment_category ca ON ca.tenant_id=ctx.tenant_id
    AND ca.policy_version_id=selected AND ca.category_code=rule.value->>'code'
   WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=exam_value
   AND (b.teacher_staff_id IS NULL OR ca.category_id IS NULL OR
    ca.weight_percent IS DISTINCT FROM (rule.value->>'weight')::numeric OR
    round(b.max_marks*ca.weight_percent/100,4)<=0)
  ) THEN RETURN jsonb_build_object('ok',false,'reason','invalid-policy'); END IF;
  INSERT INTO records.reporting_period(
   tenant_id,academic_year_id,term_id,period_code,period_name,starts_on,ends_on
  ) SELECT ctx.tenant_id,s.academic_year_id,s.term_id,
    'BASIC-EXAM-'||exam_value::text,e.title,earliest,latest
    FROM academics.class_section s WHERE s.tenant_id=ctx.tenant_id
    AND s.section_id=e.section_id
  RETURNING reporting_period_id INTO period_value;
  UPDATE academics.basic_exam SET reporting_period_id=period_value,version=version+1
  WHERE tenant_id=ctx.tenant_id AND exam_id=exam_value;
  FOR sub IN SELECT * FROM academics.basic_exam_subject
   WHERE tenant_id=ctx.tenant_id AND exam_id=exam_value LOOP
   FOR comp IN SELECT value FROM jsonb_array_elements(config->'components') LOOP
    code_value:=comp->>'code';
    SELECT ca.* INTO category FROM gradebook.assessment_category ca
    WHERE ca.tenant_id=ctx.tenant_id AND ca.policy_version_id=selected
    AND ca.category_code=code_value;
    maximum_points:=round(sub.max_marks*category.weight_percent/100,4);
    INSERT INTO gradebook.assessment(
      tenant_id,section_id,reporting_period_id,policy_version_id,category_id,
      assessment_title,maximum_points,due_at,assessment_state
    ) VALUES(ctx.tenant_id,e.section_id,period_value,selected,category.category_id,
      e.title||' · '||code_value,maximum_points,
      (sub.exam_date+sub.ends_at) AT TIME ZONE zone,'published')
    RETURNING assessment_id INTO assessment_value;
    INSERT INTO academics.basic_exam_component_assessment(
      tenant_id,subject_id,category_id,assessment_id
    ) VALUES(ctx.tenant_id,sub.subject_id,category.category_id,assessment_value);
   END LOOP;
  END LOOP;
  result:=jsonb_build_object('ok',true,'examId',exam_value,'mode','component',
    'prepared',true,'examVersion',e.version+1,'replayed',false);
 ELSE
  IF e.reporting_period_id IS NULL OR EXISTS(
   SELECT 1 FROM gradebook.gradebook_lock l WHERE l.tenant_id=ctx.tenant_id
   AND l.section_id=e.section_id AND l.reporting_period_id=e.reporting_period_id
   AND l.lock_state='locked'
  ) THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
  IF sub.teacher_staff_id IS DISTINCT FROM staff_value OR sub.exam_date>today
  THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
  code_value:=p_payload->>'code';
  SELECT ca.* INTO category FROM gradebook.assessment_category ca
  WHERE ca.tenant_id=ctx.tenant_id AND ca.policy_version_id=selected
   AND ca.category_code=code_value;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
  SELECT a1.* INTO a FROM academics.basic_exam_component_assessment m
  JOIN gradebook.assessment a1 ON a1.tenant_id=m.tenant_id
   AND a1.assessment_id=m.assessment_id
  WHERE m.tenant_id=ctx.tenant_id AND m.subject_id=subject_value
    AND m.category_id=category.category_id FOR UPDATE OF a1;
  IF NOT FOUND OR a.assessment_state<>'published' OR
   a.version IS DISTINCT FROM (p_payload->>'version')::bigint
  THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
  rows_value:=p_payload->'lines';
  IF (SELECT count(DISTINCT lower(line_value->>'studentId'))
      FROM jsonb_array_elements(rows_value) AS lines(line_value))
   <>jsonb_array_length(rows_value)
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
  -- Verify every row BEFORE any score write, including exact fields and bounds.
  FOR line IN SELECT value FROM jsonb_array_elements(rows_value) LOOP
   IF jsonb_typeof(line) IS DISTINCT FROM 'object'
   THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   IF (SELECT count(*) FROM jsonb_object_keys(line))<>3 OR
      NOT (line ?& ARRAY['studentId','state','score']) OR
      jsonb_typeof(line->'studentId') IS DISTINCT FROM 'string' OR
      (line->>'studentId') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
   THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   student_value:=(line->>'studentId')::uuid;
   IF NOT EXISTS(SELECT 1 FROM academics.basic_exam_candidate x
    WHERE x.tenant_id=ctx.tenant_id AND x.exam_id=exam_value
     AND x.student_profile_id=student_value)
   THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
   state_value:=line->>'state';
   IF state_value='absent' AND jsonb_typeof(line->'score')='null' THEN NULL;
   ELSIF state_value='scored' AND jsonb_typeof(line->'score')='number' AND
     (line->>'score') ~ '^(0|[1-9][0-9]{0,7})(\.[0-9]{1,2})?$' AND
     (line->>'score')::numeric BETWEEN 0 AND a.maximum_points
   THEN NULL;
   ELSE RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
  END LOOP;
  FOR line IN SELECT value FROM jsonb_array_elements(rows_value) LOOP
   INSERT INTO gradebook.assessment_result(
    tenant_id,assessment_id,student_profile_id,result_state,raw_score,comment,entered_by
   ) VALUES(ctx.tenant_id,a.assessment_id,(line->>'studentId')::uuid,
     CASE WHEN line->>'state'='absent' THEN 'missing' ELSE 'scored' END,
     (line->>'score')::numeric,
     CASE WHEN line->>'state'='absent' THEN 'Absent in examination' END,ctx.account_id)
   ON CONFLICT(tenant_id,assessment_id,student_profile_id)
   DO UPDATE SET result_state=EXCLUDED.result_state,raw_score=EXCLUDED.raw_score,
    comment=EXCLUDED.comment,entered_by=EXCLUDED.entered_by,
    entered_at=clock_timestamp(),version=gradebook.assessment_result.version+1;
  END LOOP;
  UPDATE gradebook.assessment SET version=version+1
  WHERE tenant_id=ctx.tenant_id AND assessment_id=a.assessment_id;
  result:=jsonb_build_object('ok',true,'examId',exam_value,
    'subjectId',subject_value,'component',code_value,
    'version',a.version+1,'replayed',false);
 END IF;
 INSERT INTO platform.operator_domain_command_receipt(
  tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,
  idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id
 ) VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,
  cmd,p_key,digest_value,exam_value,result,corr);
 INSERT INTO audit.audit_event(
  tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata
 ) VALUES(ctx.tenant_id,ctx.account_id,cmd,'exam',exam_value::text,corr::text,
   jsonb_build_object('mode','component','subjectId',subject_value,'code',code_value,
    'lineCount',CASE WHEN p_action='save' THEN jsonb_array_length(rows_value) ELSE NULL END,
    'policyId',selected));
 RETURN result;
 EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range
 OR invalid_datetime_format OR datetime_field_overflow
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid');
 WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
END $fn$;
REVOKE ALL ON FUNCTION platform.basic_exam_component_marks(uuid,text,jsonb,text)
 FROM PUBLIC,app_runtime;
GRANT EXECUTE ON FUNCTION platform.basic_exam_component_marks(uuid,text,jsonb,text)
 TO app_production_runtime;
-- Reviewed SECURITY DEFINER count: new component command 55 -> 56.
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

  IF executable_security_definer_count <> 56 THEN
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
VALUES('202612060006_BASIC-31_component_marks_commands','BASIC-31',
 'Signed component assessment preparation and teacher-scoped score saves; no calculated publication')
ON CONFLICT(migration_id) DO NOTHING;
