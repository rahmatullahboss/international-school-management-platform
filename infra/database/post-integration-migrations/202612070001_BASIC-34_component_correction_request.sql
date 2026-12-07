-- BASIC-34 (candidate): canonical component score correction REQUESTS only.
-- No published score, gradebook lock, released GPA or old snapshot can be changed.
-- Private SECURITY INVOKER helper; NO new runtime-executable function.
CREATE TABLE academics.basic_exam_component_correction_link (
 tenant_id uuid NOT NULL,
 request_id uuid NOT NULL,
 exam_id uuid NOT NULL,
 subject_id uuid NOT NULL,
 student_profile_id uuid NOT NULL,
 assessment_id uuid NOT NULL,
 source_result_version bigint NOT NULL CHECK(source_result_version>0),
 component_code text NOT NULL,
 release_hash text NOT NULL CHECK(release_hash ~ '^[0-9a-f]{64}$'),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,request_id),
 FOREIGN KEY(tenant_id,request_id) REFERENCES gradebook.grade_change_request(tenant_id,request_id),
 FOREIGN KEY(tenant_id,exam_id,student_profile_id)
   REFERENCES academics.basic_exam_candidate(tenant_id,exam_id,student_profile_id),
 FOREIGN KEY(tenant_id,subject_id) REFERENCES academics.basic_exam_subject(tenant_id,subject_id),
 FOREIGN KEY(tenant_id,assessment_id) REFERENCES gradebook.assessment(tenant_id,assessment_id)
);
CREATE INDEX basic_component_correction_scope_idx ON academics.basic_exam_component_correction_link
 (tenant_id,exam_id,subject_id,student_profile_id,assessment_id);
ALTER TABLE academics.basic_exam_component_correction_link ENABLE ROW LEVEL SECURITY;
ALTER TABLE academics.basic_exam_component_correction_link FORCE ROW LEVEL SECURITY;
CREATE POLICY basic_component_correction_tenant ON academics.basic_exam_component_correction_link
 USING(tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK(tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
REVOKE ALL ON academics.basic_exam_component_correction_link FROM PUBLIC,app_runtime,app_production_runtime;
CREATE TRIGGER component_correction_link_immutable BEFORE UPDATE OR DELETE
 ON academics.basic_exam_component_correction_link FOR EACH ROW
 EXECUTE FUNCTION academics.basic_grade_course_revision_immutable();

-- Only canonical evidence for this exact released subject/student/assessment
-- may be bridged to a correction. Tenant-scoped FKs alone are insufficient:
-- subject, source score, release hash, and frozen publication must all agree.
CREATE FUNCTION academics.basic_exam_component_correction_source_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,academics,gradebook,pg_temp AS $source$
BEGIN
 IF NOT EXISTS (
  SELECT 1
  FROM gradebook.grade_change_request req
  JOIN gradebook.assessment_result ar ON ar.tenant_id=req.tenant_id
   AND ar.assessment_result_id=req.assessment_result_id
  JOIN academics.basic_exam_component_assessment mapping ON
   mapping.tenant_id=ar.tenant_id AND mapping.assessment_id=ar.assessment_id
  JOIN academics.basic_exam_subject sub ON sub.tenant_id=mapping.tenant_id
   AND sub.subject_id=mapping.subject_id
  JOIN academics.basic_exam_candidate candidate ON candidate.tenant_id=sub.tenant_id
   AND candidate.exam_id=sub.exam_id AND candidate.student_profile_id=ar.student_profile_id
  JOIN gradebook.assessment_category category ON category.tenant_id=mapping.tenant_id
   AND category.category_id=mapping.category_id
  JOIN academics.basic_exam_result_release released ON released.tenant_id=sub.tenant_id
   AND released.exam_id=sub.exam_id
  JOIN academics.basic_exam_result_subject snapshot ON snapshot.tenant_id=sub.tenant_id
   AND snapshot.exam_id=sub.exam_id AND snapshot.subject_id=sub.subject_id
   AND snapshot.student_profile_id=ar.student_profile_id
  JOIN gradebook.grade_calculation_input evidence ON evidence.tenant_id=snapshot.tenant_id
   AND evidence.snapshot_id=snapshot.snapshot_id
   AND evidence.assessment_id=ar.assessment_id
  WHERE req.tenant_id=NEW.tenant_id AND req.request_id=NEW.request_id
   AND req.request_status='pending'
   AND sub.exam_id=NEW.exam_id AND sub.subject_id=NEW.subject_id
   AND ar.student_profile_id=NEW.student_profile_id
   AND ar.assessment_id=NEW.assessment_id
   AND ar.version=NEW.source_result_version
   AND category.category_code=NEW.component_code
   AND released.evidence_hash=NEW.release_hash
   AND (snapshot.input_versions->NEW.component_code->>'resultVersion')::bigint=ar.version
   AND (snapshot.input_versions->NEW.component_code->>'assessmentId')::uuid=ar.assessment_id
 ) THEN RAISE EXCEPTION 'component correction source mismatch'; END IF;
 RETURN NEW;
END $source$;
REVOKE ALL ON FUNCTION academics.basic_exam_component_correction_source_guard()
 FROM PUBLIC,app_runtime,app_production_runtime;
CREATE TRIGGER component_correction_link_source_guard BEFORE INSERT
 ON academics.basic_exam_component_correction_link FOR EACH ROW
 EXECUTE FUNCTION academics.basic_exam_component_correction_source_guard();

-- The legacy correction command must not modify a component correction request.
-- A later atomic revision publisher must use an explicitly reviewed transition.
CREATE FUNCTION academics.basic_exam_component_correction_hold()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,academics,pg_temp AS $hold$
BEGIN
 IF EXISTS(SELECT 1 FROM academics.basic_exam_component_correction_link l
   WHERE l.tenant_id=OLD.tenant_id AND l.request_id=OLD.request_id)
 THEN RAISE EXCEPTION 'component correction decision requires atomic revised publication'; END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $hold$;
REVOKE ALL ON FUNCTION academics.basic_exam_component_correction_hold()
 FROM PUBLIC,app_runtime,app_production_runtime;
CREATE TRIGGER component_correction_request_hold BEFORE UPDATE OR DELETE
 ON gradebook.grade_change_request FOR EACH ROW
 EXECUTE FUNCTION academics.basic_exam_component_correction_hold();

-- Legacy decision insertion is a separate write path from request_status;
-- protect BOTH so a component correction cannot be approved/rejected out of band.
CREATE FUNCTION academics.basic_exam_component_decision_hold()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,academics,pg_temp AS $hold$
BEGIN
 IF TG_OP IN('UPDATE','DELETE') AND EXISTS(
  SELECT 1 FROM academics.basic_exam_component_correction_link link
  WHERE link.tenant_id=OLD.tenant_id AND link.request_id=OLD.request_id
 ) THEN
  RAISE EXCEPTION 'component correction decision requires atomic revised publication';
 END IF;
 IF TG_OP IN('INSERT','UPDATE') AND EXISTS(
  SELECT 1 FROM academics.basic_exam_component_correction_link link
  WHERE link.tenant_id=NEW.tenant_id AND link.request_id=NEW.request_id
 ) THEN
  RAISE EXCEPTION 'component correction decision requires atomic revised publication';
 END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $hold$;
REVOKE ALL ON FUNCTION academics.basic_exam_component_decision_hold()
 FROM PUBLIC,app_runtime,app_production_runtime;
CREATE TRIGGER component_correction_decision_hold BEFORE INSERT OR UPDATE OR DELETE
 ON gradebook.grade_change_decision FOR EACH ROW
 EXECUTE FUNCTION academics.basic_exam_component_decision_hold();

-- Extend existing idempotency receipt allowlist without dropping other commands.
DO $receipt$ DECLARE def text; expr text; BEGIN
 SELECT pg_get_constraintdef(oid) INTO def FROM pg_constraint
 WHERE conrelid='platform.operator_domain_command_receipt'::regclass
 AND conname='operator_domain_command_receipt_command_type_check' AND contype='c';
 IF def IS NULL OR def NOT LIKE 'CHECK (%' THEN RAISE EXCEPTION 'operator receipt constraint missing'; END IF;
 IF def LIKE '%academics.component.correct.request%' THEN RETURN; END IF;
 expr:=substring(def FROM 8 FOR length(def)-8);
 EXECUTE 'ALTER TABLE platform.operator_domain_command_receipt DROP CONSTRAINT operator_domain_command_receipt_command_type_check';
 EXECUTE format('ALTER TABLE platform.operator_domain_command_receipt ADD CONSTRAINT operator_domain_command_receipt_command_type_check CHECK ((%s) OR command_type=%L)',expr,'academics.component.correct.request');
END $receipt$;

-- For a future signed dispatcher only. No direct runtime or browser EXECUTE.
CREATE FUNCTION academics.basic_exam_component_correction_request(
 p_session uuid,p_payload jsonb,p_key text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog,platform,iam,academics,gradebook,records,hr,people,tenancy,audit,pg_temp AS $request$
DECLARE
 ctx record; eid uuid; sid uuid; stud uuid; staff uuid; e academics.basic_exam%ROWTYPE;
 assessor uuid; ar gradebook.assessment_result%ROWTYPE; released academics.basic_exam_result_release%ROWTYPE;
 input_version bigint; component text; new_state text; amount numeric; reason_text text;
 expect_version bigint; original jsonb; req_id uuid; corr uuid:=gen_random_uuid();
 previous platform.operator_domain_command_receipt%ROWTYPE; req_hash text; response jsonb;
 today date; zone text;
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 IF NOT COALESCE((iam.evaluate_browser_permission(p_session,'academics.marks.write')->>'allowed')::boolean,false)
 THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
 OR (SELECT count(*) FROM jsonb_object_keys(p_payload))<>9
 OR NOT (p_payload ?& ARRAY['examId','subjectId','studentId','code','state','score','reason','expectedVersion','releaseHash'])
 OR jsonb_typeof(p_payload->'examId') IS DISTINCT FROM 'string'
 OR jsonb_typeof(p_payload->'subjectId') IS DISTINCT FROM 'string'
 OR jsonb_typeof(p_payload->'studentId') IS DISTINCT FROM 'string'
 OR (p_payload->>'examId') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
 OR (p_payload->>'subjectId') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
 OR (p_payload->>'studentId') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
 OR jsonb_typeof(p_payload->'state') IS DISTINCT FROM 'string'
 OR jsonb_typeof(p_payload->'code') IS DISTINCT FROM 'string'
 OR (p_payload->>'code') !~ '^[A-Z][A-Z0-9_-]{1,19}$'
 OR jsonb_typeof(p_payload->'expectedVersion') IS DISTINCT FROM 'number'
 OR (p_payload->>'expectedVersion') !~ '^[1-9][0-9]{0,11}$'
 OR jsonb_typeof(p_payload->'reason') IS DISTINCT FROM 'string'
 OR length(btrim(p_payload->>'reason')) NOT BETWEEN 8 AND 500
 OR jsonb_typeof(p_payload->'releaseHash') IS DISTINCT FROM 'string'
 OR (p_payload->>'releaseHash') !~ '^[0-9a-f]{64}$'
 OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$'
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 new_state:=p_payload->>'state';
 IF new_state NOT IN('scored','absent')
 OR (new_state='absent' AND jsonb_typeof(p_payload->'score') IS DISTINCT FROM 'null')
 OR (new_state='scored' AND (jsonb_typeof(p_payload->'score') IS DISTINCT FROM 'number'
 OR (p_payload->>'score') !~ '^(0|[1-9][0-9]{0,7})(\.[0-9]{1,2})?$'))
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 SELECT c.time_zone INTO zone FROM tenancy.campus c
 WHERE c.tenant_id=ctx.tenant_id AND c.campus_id=ctx.campus_id;
 IF zone IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 today:=(clock_timestamp() AT TIME ZONE zone)::date;
 SELECT CASE WHEN count(*)=1 THEN min(h.staff_id::text)::uuid END INTO staff
 FROM iam.person_link l JOIN people.person p USING(tenant_id,person_id)
 JOIN hr.staff_profile h ON h.tenant_id=l.tenant_id AND h.person_ref=l.person_id::text
 WHERE l.tenant_id=ctx.tenant_id AND l.account_id=ctx.account_id
 AND p.status='active' AND h.campus_id=ctx.campus_id AND h.employment_status='active';
 IF staff IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 eid:=(p_payload->>'examId')::uuid;
 sid:=(p_payload->>'subjectId')::uuid;
 stud:=(p_payload->>'studentId')::uuid;
 component:=p_payload->>'code';
 amount:=(p_payload->>'score')::numeric;
 expect_version:=(p_payload->>'expectedVersion')::bigint;
 reason_text:=btrim(p_payload->>'reason');
 SELECT ex.* INTO e FROM academics.basic_exam ex JOIN academics.class_section sec USING(tenant_id,section_id)
 WHERE ex.tenant_id=ctx.tenant_id AND ex.exam_id=eid AND ex.state='published'
 AND sec.campus_id=ctx.campus_id FOR UPDATE OF ex;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 IF NOT EXISTS(SELECT 1 FROM academics.basic_exam_candidate x WHERE x.tenant_id=ctx.tenant_id
 AND x.exam_id=eid AND x.student_profile_id=stud)
 OR NOT EXISTS(SELECT 1 FROM academics.basic_exam_subject sub
 JOIN academics.staff_assignment sa ON sa.tenant_id=sub.tenant_id
 AND sa.section_id=e.section_id AND sa.staff_profile_id=sub.teacher_staff_id
 WHERE sub.tenant_id=ctx.tenant_id AND sub.exam_id=eid AND sub.subject_id=sid
 AND sub.teacher_staff_id=staff AND sub.exam_date<=today
 AND sa.assignment_role IN('teacher','co-teacher') AND sa.effective_from<=today
 AND (sa.effective_to IS NULL OR sa.effective_to>=today))
 THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 SELECT * INTO released FROM academics.basic_exam_result_release q
 WHERE q.tenant_id=ctx.tenant_id AND q.exam_id=eid;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','not-released'); END IF;
 IF released.evidence_hash IS DISTINCT FROM p_payload->>'releaseHash'
 THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 IF e.reporting_period_id IS NULL OR NOT EXISTS(SELECT 1 FROM gradebook.gradebook_lock l
 WHERE l.tenant_id=ctx.tenant_id AND l.section_id=e.section_id
 AND l.reporting_period_id=e.reporting_period_id AND l.lock_state='locked')
 THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 SELECT r.* INTO ar FROM academics.basic_exam_component_assessment m
 JOIN gradebook.assessment a ON a.tenant_id=m.tenant_id AND a.assessment_id=m.assessment_id
 JOIN gradebook.assessment_category ca ON ca.tenant_id=m.tenant_id AND ca.category_id=m.category_id
 JOIN gradebook.assessment_result r ON r.tenant_id=a.tenant_id
 AND r.assessment_id=a.assessment_id AND r.student_profile_id=stud
 WHERE m.tenant_id=ctx.tenant_id AND m.subject_id=sid AND ca.category_code=component
 AND a.section_id=e.section_id AND a.reporting_period_id=e.reporting_period_id;
 IF ar.assessment_result_id IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 assessor:=ar.assessment_id;
 IF ar.version IS DISTINCT FROM expect_version
 THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 SELECT m.input_versions->component INTO original
 FROM academics.basic_exam_result_subject m
 JOIN gradebook.grade_calculation_input gi ON gi.tenant_id=m.tenant_id AND gi.snapshot_id=m.snapshot_id
 AND gi.assessment_id=assessor
 WHERE m.tenant_id=ctx.tenant_id AND m.exam_id=eid AND m.subject_id=sid
 AND m.student_profile_id=stud;
 IF original IS NULL OR jsonb_typeof(original->'maximumPoints') IS DISTINCT FROM 'number'
 OR (original->>'resultVersion')::bigint IS DISTINCT FROM ar.version
 OR (original->>'assessmentId')::uuid IS DISTINCT FROM assessor
 THEN RETURN jsonb_build_object('ok',false,'reason','grade-publication-review'); END IF;
 IF new_state='scored' AND (amount<0 OR amount>(original->>'maximumPoints')::numeric)
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 IF (new_state='scored' AND ar.result_state='scored' AND ar.raw_score IS NOT DISTINCT FROM amount)
 OR (new_state='absent' AND ar.result_state='missing' AND ar.comment='Absent in examination')
 THEN RETURN jsonb_build_object('ok',false,'reason','no-change'); END IF;
 req_hash:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
 SELECT * INTO previous FROM platform.operator_domain_command_receipt cr
 WHERE cr.tenant_id=ctx.tenant_id AND cr.membership_id=ctx.membership_id AND cr.campus_id=ctx.campus_id
 AND cr.command_type='academics.component.correct.request' AND cr.idempotency_key=p_key;
 IF FOUND THEN
  IF previous.request_hash<>req_hash OR previous.actor_account_id<>ctx.account_id
  THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
  RETURN previous.response_body||jsonb_build_object('replayed',true);
 END IF;
 IF EXISTS(SELECT 1 FROM academics.basic_exam_component_correction_decision d
  WHERE d.tenant_id=ctx.tenant_id AND d.exam_id=eid
   AND d.subject_id=sid AND d.student_profile_id=stud AND d.decision='approved')
 THEN RETURN jsonb_build_object('ok',false,'reason','already-revised'); END IF;
 IF EXISTS(SELECT 1 FROM academics.basic_exam_component_correction_link link
 JOIN gradebook.grade_change_request g ON g.tenant_id=link.tenant_id AND g.request_id=link.request_id
 WHERE link.tenant_id=ctx.tenant_id AND link.exam_id=eid AND link.assessment_id=assessor
 AND link.student_profile_id=stud AND g.request_status='pending')
 THEN RETURN jsonb_build_object('ok',false,'reason','pending-correction'); END IF;
 INSERT INTO gradebook.grade_change_request(tenant_id,assessment_result_id,requested_raw_score,
 requested_state,reason,requested_by)
 VALUES(ctx.tenant_id,ar.assessment_result_id,CASE WHEN new_state='absent' THEN NULL ELSE amount END,
 CASE WHEN new_state='absent' THEN 'missing' ELSE 'scored' END,reason_text,ctx.account_id)
 RETURNING request_id INTO req_id;
 INSERT INTO academics.basic_exam_component_correction_link(tenant_id,request_id,exam_id,
 subject_id,student_profile_id,assessment_id,source_result_version,component_code,release_hash)
 VALUES(ctx.tenant_id,req_id,eid,sid,stud,assessor,ar.version,component,released.evidence_hash);
 response:=jsonb_build_object('ok',true,'requestId',req_id,'status','pending',
 'examId',eid,'subjectId',sid,'studentId',stud,'component',component,'replayed',false,
 'snapshotPublished',false);
 INSERT INTO platform.operator_domain_command_receipt(tenant_id,membership_id,campus_id,
 session_id,actor_account_id,command_type,idempotency_key,request_hash,domain_evidence_id,
 response_body,correlation_id)
 VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,
 'academics.component.correct.request',p_key,req_hash,req_id,response,corr);
 INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,
 correlation_id,metadata)
 VALUES(ctx.tenant_id,ctx.account_id,'academics.component.correct.request','grade-change',
 req_id::text,corr::text,jsonb_build_object('examId',eid,'subjectId',sid,'assessmentId',assessor,
 'studentId',stud,'component',component,'sourceVersion',ar.version,'releaseHash',released.evidence_hash));
 RETURN response;
 EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid');
 WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
END $request$;
REVOKE ALL ON FUNCTION academics.basic_exam_component_correction_request(uuid,jsonb,text)
 FROM PUBLIC,app_runtime,app_production_runtime;
INSERT INTO platform.schema_migration(migration_id,stream_id,description)
VALUES('202612070001_BASIC-34_component_correction_request','BASIC-34','Canonical component grade-change request evidence and immutable review hold; no correction publication')
ON CONFLICT(migration_id) DO NOTHING;
