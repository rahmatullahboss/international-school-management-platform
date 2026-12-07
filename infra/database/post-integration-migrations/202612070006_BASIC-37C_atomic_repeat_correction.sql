-- BASIC-37C: signed immutable repeat-correction, CAS against last publication.
-- Forward-only, requires BASIC-29 through BASIC-37B.
-- Replaces one-approved-subject constraint ONLY with verified source-level CAS.
DROP INDEX academics.basic_component_one_approved_subject;
CREATE UNIQUE INDEX basic_component_one_approved_per_source
 ON academics.basic_exam_component_correction_decision
 (tenant_id,exam_id,student_profile_id,subject_id,source_snapshot_id)
 WHERE decision='approved';


CREATE OR REPLACE FUNCTION academics.basic_exam_component_effective_source(
 p_tenant uuid,p_exam uuid,p_subject uuid,p_student uuid,p_component text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path=pg_catalog,academics,gradebook,pg_temp AS $effective$
DECLARE
 original record;
 latest record;
 effective_snapshot uuid;
 effective_hash text;
 effective_seq integer;
 current_input record;
 assessment_value uuid;
 source_version bigint;
 BEGIN
 IF p_tenant IS NULL OR p_exam IS NULL OR p_subject IS NULL OR p_student IS NULL
  OR p_component IS NULL OR p_component !~ '^[A-Z][A-Z0-9_-]{1,19}$'
 THEN RETURN NULL; END IF;
 SELECT orig.snapshot_id,release.evidence_hash,sub.exam_id,
  sub.subject_id,assessment.assessment_id,orig.input_versions,
  source_publication.available_from,source_publication.available_to
 INTO original
 FROM academics.basic_exam_result_subject orig
 JOIN academics.basic_exam_result_release release
  ON release.tenant_id=orig.tenant_id AND release.exam_id=orig.exam_id
 JOIN academics.basic_exam_subject sub
  ON sub.tenant_id=orig.tenant_id AND sub.exam_id=orig.exam_id
   AND sub.subject_id=orig.subject_id
 JOIN academics.basic_exam_component_assessment mapping
  ON mapping.tenant_id=sub.tenant_id AND mapping.subject_id=sub.subject_id
 JOIN gradebook.assessment_category category
  ON category.tenant_id=mapping.tenant_id AND category.category_id=mapping.category_id
 JOIN gradebook.assessment assessment
  ON assessment.tenant_id=mapping.tenant_id AND assessment.assessment_id=mapping.assessment_id
 JOIN gradebook.grade_publication source_publication
  ON source_publication.tenant_id=orig.tenant_id
   AND source_publication.snapshot_id=orig.snapshot_id
 WHERE orig.tenant_id=p_tenant AND orig.exam_id=p_exam
  AND orig.subject_id=p_subject AND orig.student_profile_id=p_student
  AND category.category_code=p_component;
 IF NOT FOUND OR original.available_from>clock_timestamp()
  OR (original.available_to IS NOT NULL AND original.available_to<clock_timestamp())
 THEN RETURN NULL; END IF;
 assessment_value:=original.assessment_id;
 IF jsonb_typeof(original.input_versions->p_component) IS DISTINCT FROM 'object'
  OR original.input_versions->p_component->>'assessmentId' IS DISTINCT FROM assessment_value::text
 THEN RETURN NULL; END IF;
 BEGIN
  source_version:=(original.input_versions->p_component->>'resultVersion')::bigint;
 EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range
 THEN RETURN NULL; END;
 IF source_version IS NULL OR source_version<=0 THEN RETURN NULL; END IF;

 SELECT d.revised_snapshot_id,d.revision_hash,d.revision_seq,
  publication.available_from,publication.available_to
 INTO latest
 FROM academics.basic_exam_component_correction_decision d
 LEFT JOIN gradebook.grade_publication publication
  ON publication.tenant_id=d.tenant_id AND publication.snapshot_id=d.revised_snapshot_id
 WHERE d.tenant_id=p_tenant AND d.exam_id=p_exam
  AND d.student_profile_id=p_student AND d.subject_id=p_subject
  AND d.decision='approved'
 ORDER BY d.revision_seq DESC LIMIT 1;
 IF latest.revised_snapshot_id IS NOT NULL AND
  (latest.available_from IS NULL OR latest.available_from>clock_timestamp()
   OR (latest.available_to IS NOT NULL AND latest.available_to<clock_timestamp()))
 THEN RETURN NULL; END IF;
 effective_snapshot:=COALESCE(latest.revised_snapshot_id,original.snapshot_id);
 effective_hash:=COALESCE(latest.revision_hash,original.evidence_hash);
 effective_seq:=COALESCE(latest.revision_seq,0);
 IF effective_seq<0 OR effective_hash !~ '^[0-9a-f]{64}$'
  OR EXISTS(
   SELECT 1 FROM academics.basic_exam_component_correction_decision d
   WHERE d.tenant_id=p_tenant AND d.exam_id=p_exam
    AND d.student_profile_id=p_student AND d.subject_id=p_subject
    AND d.decision='approved' AND d.revision_seq>=effective_seq
    AND d.revised_snapshot_id IS DISTINCT FROM effective_snapshot)
 THEN RETURN NULL; END IF;
 SELECT input.raw_score,input.result_state,input.maximum_points
 INTO current_input
 FROM gradebook.grade_calculation_input input
 WHERE input.tenant_id=p_tenant AND input.snapshot_id=effective_snapshot
  AND input.assessment_id=assessment_value;
 IF NOT FOUND THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('snapshotId',effective_snapshot,
  'sourceHash',effective_hash,'sourceRevision',effective_seq,
  'originalReleaseHash',original.evidence_hash,
  'assessmentId',assessment_value,'originalResultVersion',source_version,
  'score',current_input.raw_score,'state',current_input.result_state,
  'maxMarks',current_input.maximum_points,'readOnly',true);
END $effective$;

CREATE OR REPLACE FUNCTION academics.basic_exam_component_link_source_capture()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,academics,pg_temp AS $capture$
DECLARE effective jsonb; source_seq integer;
BEGIN
 effective:=academics.basic_exam_component_effective_source(
  NEW.tenant_id,NEW.exam_id,NEW.subject_id,NEW.student_profile_id,NEW.component_code);
 IF effective IS NULL THEN RAISE EXCEPTION 'component effective source unavailable'; END IF;
 source_seq:=(effective->>'sourceRevision')::integer;
 IF (source_seq>0 AND (NEW.source_snapshot_id IS NULL OR NEW.source_hash IS NULL))
 OR (NEW.source_snapshot_id IS NOT NULL AND
     NEW.source_snapshot_id IS DISTINCT FROM (effective->>'snapshotId')::uuid)
 OR (NEW.source_hash IS NOT NULL AND
     NEW.source_hash IS DISTINCT FROM effective->>'sourceHash')
 OR NEW.source_revision_seq IS DISTINCT FROM source_seq
 THEN RAISE EXCEPTION 'component effective source CAS mismatch'; END IF;
 NEW.source_snapshot_id:=(effective->>'snapshotId')::uuid;
 NEW.source_hash:=effective->>'sourceHash';
 NEW.source_revision_seq:=source_seq;
 RETURN NEW;
END $capture$;

CREATE OR REPLACE FUNCTION academics.basic_exam_component_correction_once()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,academics,pg_temp AS $once$
DECLARE effective jsonb;
BEGIN
 effective:=academics.basic_exam_component_effective_source(
  NEW.tenant_id,NEW.exam_id,NEW.subject_id,NEW.student_profile_id,NEW.component_code);
 IF effective IS NULL OR
    NEW.source_snapshot_id IS DISTINCT FROM (effective->>'snapshotId')::uuid OR
    NEW.source_hash IS DISTINCT FROM effective->>'sourceHash' OR
    NEW.source_revision_seq IS DISTINCT FROM (effective->>'sourceRevision')::integer
 THEN RAISE EXCEPTION 'component correction stale source'; END IF;
 RETURN NEW;
END $once$;

CREATE OR REPLACE FUNCTION academics.basic_exam_component_decision_source_capture()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,academics,pg_temp AS $capture$
DECLARE link_source record;
BEGIN
 SELECT link.source_snapshot_id,link.source_hash,link.source_revision_seq
 INTO link_source
 FROM academics.basic_exam_component_correction_link link
 WHERE link.tenant_id=NEW.tenant_id AND link.request_id=NEW.request_id;
 IF NOT FOUND OR link_source.source_snapshot_id IS NULL OR link_source.source_hash IS NULL
  OR (NEW.source_snapshot_id IS NOT NULL AND NEW.source_snapshot_id IS DISTINCT FROM link_source.source_snapshot_id)
  OR (NEW.source_hash IS NOT NULL AND NEW.source_hash IS DISTINCT FROM link_source.source_hash)
  OR (NEW.source_revision_seq<>0 AND NEW.source_revision_seq IS DISTINCT FROM link_source.source_revision_seq)
 THEN RAISE EXCEPTION 'correction decision source provenance mismatch'; END IF;
 NEW.source_snapshot_id:=link_source.source_snapshot_id;
 NEW.source_hash:=link_source.source_hash;
 NEW.source_revision_seq:=link_source.source_revision_seq;
 RETURN NEW;
END $capture$;

CREATE OR REPLACE FUNCTION academics.basic_exam_component_correction_request(
 p_session uuid,p_payload jsonb,p_key text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog,platform,iam,academics,gradebook,records,hr,people,tenancy,audit,pg_temp AS $request$
DECLARE
 ctx record; eid uuid; sid uuid; stud uuid; staff uuid; e academics.basic_exam%ROWTYPE;
 assessor uuid; ar gradebook.assessment_result%ROWTYPE; released academics.basic_exam_result_release%ROWTYPE;
 input_version bigint; component text; new_state text; amount numeric; reason_text text;
 expect_version bigint; original jsonb; req_id uuid; corr uuid:=gen_random_uuid();
 source jsonb; source_seq integer; effective_score numeric; effective_state text;
 previous platform.operator_domain_command_receipt%ROWTYPE; req_hash text; response jsonb;
 today date; zone text;
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 IF NOT COALESCE((iam.evaluate_browser_permission(p_session,'academics.marks.write')->>'allowed')::boolean,false)
 THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
 OR (SELECT count(*) FROM jsonb_object_keys(p_payload))<>
 (CASE WHEN p_payload ? 'expectedSourceHash' THEN 10 ELSE 9 END)
 OR (p_payload ? 'expectedSourceHash' AND (jsonb_typeof(p_payload->'expectedSourceHash') IS DISTINCT FROM 'string' OR (p_payload->>'expectedSourceHash') !~ '^[0-9a-f]{64}$'))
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
 source:=academics.basic_exam_component_effective_source(ctx.tenant_id,eid,sid,stud,component);
 IF source IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','grade-publication-review'); END IF;
 source_seq:=(source->>'sourceRevision')::integer;
 effective_score:=(source->>'score')::numeric; effective_state:=source->>'state';
 req_hash:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
 SELECT * INTO previous FROM platform.operator_domain_command_receipt cr
 WHERE cr.tenant_id=ctx.tenant_id AND cr.membership_id=ctx.membership_id AND cr.campus_id=ctx.campus_id
 AND cr.command_type='academics.component.correct.request' AND cr.idempotency_key=p_key;
 IF FOUND THEN
  IF previous.request_hash<>req_hash OR previous.actor_account_id<>ctx.account_id
  THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
  RETURN previous.response_body||jsonb_build_object('replayed',true);
 END IF;
 IF (source_seq>0 AND NOT(p_payload ? 'expectedSourceHash'))
 OR (p_payload ? 'expectedSourceHash'
   AND p_payload->>'expectedSourceHash' IS DISTINCT FROM source->>'sourceHash')
 THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 IF (new_state='scored' AND effective_state='scored'
     AND effective_score IS NOT DISTINCT FROM amount)
 OR (new_state='absent' AND effective_state='missing')
 THEN RETURN jsonb_build_object('ok',false,'reason','no-change'); END IF;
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
 subject_id,student_profile_id,assessment_id,source_result_version,component_code,release_hash,
 source_snapshot_id,source_hash,source_revision_seq)
 VALUES(ctx.tenant_id,req_id,eid,sid,stud,assessor,ar.version,component,released.evidence_hash,
 (source->>'snapshotId')::uuid,source->>'sourceHash',source_seq);
 response:=jsonb_build_object('ok',true,'requestId',req_id,'status','pending',
 'examId',eid,'subjectId',sid,'studentId',stud,'component',component,'replayed',false,
 'snapshotPublished',false,'sourceRevision',source_seq);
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

CREATE OR REPLACE FUNCTION academics.basic_exam_component_correction_decide(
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
 normalized jsonb:='{}'::jsonb; input_rows jsonb:='[]'::jsonb; source_input jsonb; effective jsonb;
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
 JOIN academics.basic_exam exam_scope ON exam_scope.tenant_id=x.tenant_id AND exam_scope.exam_id=x.exam_id
 JOIN academics.class_section s ON s.tenant_id=exam_scope.tenant_id AND s.section_id=exam_scope.section_id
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
 effective:=academics.basic_exam_component_effective_source(
  ctx.tenant_id,link.exam_id,link.subject_id,link.student_profile_id,link.component_code);
 IF decision_value='approved' AND (
    effective IS NULL
    OR link.source_snapshot_id IS DISTINCT FROM (effective->>'snapshotId')::uuid
    OR link.source_hash IS DISTINCT FROM effective->>'sourceHash'
    OR link.source_revision_seq IS DISTINCT FROM (effective->>'sourceRevision')::integer)
 THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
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
   WHERE i.tenant_id=ctx.tenant_id AND i.snapshot_id=link.source_snapshot_id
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
     LEFT JOIN LATERAL (
       SELECT revision.* FROM academics.basic_exam_component_correction_decision revision
       WHERE revision.tenant_id=original.tenant_id
         AND revision.exam_id=original.exam_id
         AND revision.subject_id=original.subject_id
         AND revision.student_profile_id=original.student_profile_id
         AND revision.decision='approved'
       ORDER BY revision.revision_seq DESC LIMIT 1
      ) d ON true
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
   'sourceSnapshotId',link.source_snapshot_id,'priorSourceHash',link.source_hash,
   'priorSourceSeq',link.source_revision_seq,'originalSnapshotId',orig.snapshot_id,
   'newSnapshotId',revision_value,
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

CREATE OR REPLACE FUNCTION academics.basic_exam_component_revision_readback(
 p_session uuid,p_exam uuid,p_student uuid
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER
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
 SELECT d.revised_gpa,d.revision_seq,d.revision_hash,d.decided_at,d.revised_snapshot_id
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
 OR NOT EXISTS(SELECT 1 FROM gradebook.grade_publication published
   WHERE published.tenant_id=ctx.tenant_id AND published.snapshot_id=newest.revised_snapshot_id
    AND published.available_from<=clock_timestamp()
    AND (published.available_to IS NULL OR published.available_to>=clock_timestamp()))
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
 LEFT JOIN LATERAL (
   SELECT revision.* FROM academics.basic_exam_component_correction_decision revision
   WHERE revision.tenant_id=ctx.tenant_id AND revision.exam_id=p_exam
    AND revision.student_profile_id=p_student
    AND revision.subject_id=(subject.v->>'subjectId')::uuid
    AND revision.decision='approved'
   ORDER BY revision.revision_seq DESC LIMIT 1
  ) d ON true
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

CREATE OR REPLACE FUNCTION platform.basic_exam_component_marks(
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
 result jsonb; correction_source jsonb; corr uuid:=gen_random_uuid(); visible boolean; counter integer;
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
 IF p_action IS NULL OR p_action NOT IN ('mode','prepare','save','detail','preview','approval-preview','release-plan','finalize','published-result','correct-request','correction-source','correction-review','correct-decide') OR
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

 -- Signed independent correction decision; the private BASIC-35 helper owns
 -- all canonical decision/snapshot/GPA writes in one transaction.
 IF p_action='correct-decide' THEN
  IF NOT can_approve THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
  RETURN academics.basic_exam_component_correction_decide(p_session,p_payload,p_key);
 END IF;

 -- Approver-only review of canonical pending correction evidence.
 -- Deliberately read-only: a later independently verified atomic revision
 -- publisher is required before any correction can be approved.
 IF p_action='correction-review' THEN
  IF NOT can_approve THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>1
   OR NOT(p_payload ? 'examId')
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
  IF NOT EXISTS(SELECT 1 FROM academics.basic_exam_result_release release
     WHERE release.tenant_id=ctx.tenant_id AND release.exam_id=exam_value)
  THEN RETURN jsonb_build_object('ok',false,'reason','not-released'); END IF;
  SELECT count(*) INTO approval_total
  FROM academics.basic_exam_component_correction_link link
  JOIN gradebook.grade_change_request req ON req.tenant_id=link.tenant_id
    AND req.request_id=link.request_id
  JOIN academics.basic_exam_result_release released ON released.tenant_id=link.tenant_id
    AND released.exam_id=link.exam_id AND released.evidence_hash=link.release_hash
  WHERE link.tenant_id=ctx.tenant_id AND link.exam_id=exam_value
    AND req.request_status='pending';
  SELECT COALESCE(jsonb_agg(item.data ORDER BY item.requested_at DESC,item.request_id DESC),'[]'::jsonb)
   INTO result
  FROM (
   SELECT req.requested_at,req.request_id,
    jsonb_build_object(
     'requestId',req.request_id,'studentId',link.student_profile_id,'student',candidate.student_name,
     'subjectId',review_sub.subject_id,'subject',course.course_title,
     'code',link.component_code,'releaseHash',link.release_hash,
     'sourceHash',link.source_hash,'sourceRevision',link.source_revision_seq,
     'previousState',old_input.result_state,'previousScore',old_input.raw_score,
     'requestedState',req.requested_state,'requestedScore',req.requested_raw_score,
     'reason',req.reason,'requestedAt',req.requested_at,
     'status',req.request_status) AS data
   FROM academics.basic_exam_component_correction_link link
   JOIN gradebook.grade_change_request req ON req.tenant_id=link.tenant_id
    AND req.request_id=link.request_id
   JOIN academics.basic_exam_result_release release ON release.tenant_id=link.tenant_id
    AND release.exam_id=link.exam_id AND release.evidence_hash=link.release_hash
   JOIN academics.basic_exam_candidate candidate ON candidate.tenant_id=link.tenant_id
    AND candidate.exam_id=link.exam_id AND candidate.student_profile_id=link.student_profile_id
   JOIN academics.basic_exam_subject review_sub ON review_sub.tenant_id=link.tenant_id
    AND review_sub.exam_id=link.exam_id AND review_sub.subject_id=link.subject_id
   JOIN academics.course_version course ON course.tenant_id=review_sub.tenant_id
    AND course.course_version_id=review_sub.course_version_id
   JOIN academics.basic_exam_result_subject published ON published.tenant_id=link.tenant_id
    AND published.exam_id=link.exam_id AND published.student_profile_id=link.student_profile_id
    AND published.subject_id=link.subject_id
   JOIN gradebook.grade_calculation_input old_input ON old_input.tenant_id=published.tenant_id
    AND old_input.snapshot_id=link.source_snapshot_id AND old_input.assessment_id=link.assessment_id
   WHERE link.tenant_id=ctx.tenant_id AND link.exam_id=exam_value
    AND req.request_status='pending'
   ORDER BY req.requested_at DESC,req.request_id DESC
   LIMIT 50
  ) item;
  RETURN jsonb_build_object('ok',true,'examId',exam_value,
    'reviewOnly',true,'totalCount',approval_total,'hasMore',approval_total>50,'requests',result);
 END IF;

 -- Correction requests reuse the existing signed teacher command. Approval,
 -- score replacement and GPA re-publication are explicitly unavailable.
 IF p_action='correct-request' THEN
  IF NOT can_write THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
  RETURN academics.basic_exam_component_correction_request(p_session,p_payload,p_key);
 END IF;

 -- Later migrations provide the private signed publication/readback helpers.
 IF p_action IN('release-plan','finalize','published-result') THEN
  IF NOT can_approve THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
  IF p_action='release-plan' THEN
   IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>1
    OR NOT(p_payload ? 'examId')
   THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   RETURN academics.basic_exam_component_release_plan(p_session,exam_value);
  ELSIF p_action='finalize' THEN
   IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>2
    OR NOT(p_payload ?& ARRAY['examId','evidenceHash'])
    OR jsonb_typeof(p_payload->'evidenceHash') IS DISTINCT FROM 'string'
    OR (p_payload->>'evidenceHash') !~ '^[0-9a-f]{64}$'
   THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   RETURN academics.basic_exam_component_finalize(p_session,exam_value,p_payload->>'evidenceHash',p_key);
  ELSE
   IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>2
    OR NOT(p_payload ?& ARRAY['examId','studentId'])
    OR jsonb_typeof(p_payload->'studentId') IS DISTINCT FROM 'string'
    OR (p_payload->>'studentId') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
   THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   RETURN academics.basic_exam_component_revision_readback(p_session,exam_value,(p_payload->>'studentId')::uuid);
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
 ELSIF p_action='correction-source' THEN
  IF NOT can_write
   OR (SELECT count(*) FROM jsonb_object_keys(p_payload))<>4
   OR NOT(p_payload ?& ARRAY['examId','subjectId','studentId','code'])
   OR jsonb_typeof(p_payload->'studentId') IS DISTINCT FROM 'string'
   OR (p_payload->>'studentId') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
   OR jsonb_typeof(p_payload->'code') IS DISTINCT FROM 'string'
   OR (p_payload->>'code') !~ '^[A-Z][A-Z0-9_-]{1,19}$'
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
 IF p_action IN('save','detail','preview','correction-source') THEN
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
 IF p_action='correction-source' THEN
  -- Only a signed assigned teacher may see the exact released component
  -- source version. This hash is evidence, never an authorization token.
  IF sub.teacher_staff_id IS DISTINCT FROM staff_value OR e.reporting_period_id IS NULL
   OR NOT EXISTS(SELECT 1 FROM gradebook.gradebook_lock l
     WHERE l.tenant_id=ctx.tenant_id AND l.section_id=e.section_id
       AND l.reporting_period_id=e.reporting_period_id AND l.lock_state='locked')
  THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
  student_value:=(p_payload->>'studentId')::uuid;
  code_value:=p_payload->>'code';
  correction_source:=academics.basic_exam_component_effective_source(
   ctx.tenant_id,exam_value,subject_value,student_value,code_value);
  IF correction_source IS NULL THEN
   RETURN jsonb_build_object('ok',false,'reason','grade-publication-review'); END IF;
  SELECT jsonb_build_object('ok',true,'examId',exam_value,'subjectId',subject_value,
    'studentId',student_value,'code',code_value,'releaseHash',released.evidence_hash,
    'expectedVersion',score.version,'state',score.result_state,
    'score',score.raw_score,'maxMarks',assessment.maximum_points)
   INTO result
   FROM academics.basic_exam_component_assessment mapping
   JOIN gradebook.assessment_category component_cat ON component_cat.tenant_id=mapping.tenant_id
     AND component_cat.category_id=mapping.category_id
   JOIN gradebook.assessment assessment ON assessment.tenant_id=mapping.tenant_id
     AND assessment.assessment_id=mapping.assessment_id
   JOIN gradebook.assessment_result score ON score.tenant_id=assessment.tenant_id
     AND score.assessment_id=assessment.assessment_id
   JOIN academics.basic_exam_result_release released ON released.tenant_id=mapping.tenant_id
     AND released.exam_id=exam_value
   JOIN academics.basic_exam_result_subject original ON original.tenant_id=mapping.tenant_id
     AND original.exam_id=exam_value AND original.subject_id=mapping.subject_id
     AND original.student_profile_id=score.student_profile_id
   JOIN gradebook.grade_calculation_input evidence ON evidence.tenant_id=original.tenant_id
     AND evidence.snapshot_id=original.snapshot_id AND evidence.assessment_id=assessment.assessment_id
   WHERE mapping.tenant_id=ctx.tenant_id AND mapping.subject_id=subject_value
     AND component_cat.category_code=code_value AND score.student_profile_id=student_value
     AND assessment.section_id=e.section_id AND assessment.reporting_period_id=e.reporting_period_id
     AND (original.input_versions->code_value->>'resultVersion')::bigint=score.version
     AND (original.input_versions->code_value->>'assessmentId')::uuid=assessment.assessment_id;
  IF result IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
  RETURN result||jsonb_build_object(
   'state',correction_source->>'state','score',correction_source->'score',
   'sourceRevision',correction_source->'sourceRevision',
   'expectedSourceHash',correction_source->>'sourceHash');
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

CREATE OR REPLACE FUNCTION platform.resolve_mobile_family_dashboard(
  p_provider_issuer text,
  p_provider_subject text,
  p_tenant_id uuid,
  p_campus_id uuid,
  p_persona text,
  p_student_profile_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  selected_account_id uuid;
  selected_time_zone text;
  selected_capabilities text[];
  selected_person_id uuid;
  selected_local_date date;
  selected_student_person_id uuid;
  selected_enrollment_id uuid;
  selected_grade_level_id uuid;
  selected_display_name text;
  selected_grade_label text;
  selected_relationship_label text;
  linked_person_count bigint;
  timetable_payload jsonb := '[]'::jsonb;
  attendance_payload jsonb := NULL;
  results_payload jsonb := '[]'::jsonb;
  exam_reports_payload jsonb := '[]'::jsonb;
BEGIN
  SELECT scope.account_id, scope.time_zone, scope.capabilities
  INTO selected_account_id, selected_time_zone, selected_capabilities
  FROM platform.resolve_mobile_request_scope(
    p_provider_issuer, p_provider_subject, p_tenant_id, p_campus_id, p_persona
  ) AS scope;

  IF selected_account_id IS NULL OR selected_time_zone IS NULL THEN RETURN NULL; END IF;
  IF p_persona NOT IN ('guardian', 'student') OR p_student_profile_id IS NULL THEN RETURN NULL; END IF;

  SELECT count(*), min(link.person_id::text)::uuid
  INTO linked_person_count, selected_person_id
  FROM iam.person_link AS link
  JOIN people.person AS person
    ON person.tenant_id = link.tenant_id
   AND person.person_id = link.person_id
   AND person.status = 'active'
  WHERE link.tenant_id = p_tenant_id
    AND link.account_id = selected_account_id;
  IF linked_person_count <> 1 OR selected_person_id IS NULL THEN RETURN NULL; END IF;

  selected_local_date := (clock_timestamp() AT TIME ZONE selected_time_zone)::date;

  SELECT
    student_profile.person_id,
    enrollment.enrollment_id,
    enrollment.grade_level_id,
    trim(concat_ws(' ', name.given_name, name.family_name)),
    'Current grade'::text,
    CASE WHEN p_persona = 'student' THEN 'Self' ELSE 'Guardian' END
  INTO
    selected_student_person_id,
    selected_enrollment_id,
    selected_grade_level_id,
    selected_display_name,
    selected_grade_label,
    selected_relationship_label
  FROM student_lifecycle.student_profile AS student_profile
  JOIN student_lifecycle.enrollment AS enrollment
    ON enrollment.tenant_id = student_profile.tenant_id
   AND enrollment.student_profile_id = student_profile.student_profile_id
   AND enrollment.campus_id = p_campus_id
   AND enrollment.status = 'active'
   AND enrollment.effective_from <= selected_local_date
   AND (enrollment.effective_to IS NULL OR enrollment.effective_to >= selected_local_date)
  JOIN LATERAL (
    SELECT person_name.given_name, person_name.family_name
    FROM people.person_name AS person_name
    WHERE person_name.tenant_id = p_tenant_id
      AND person_name.person_id = student_profile.person_id
      AND person_name.effective_from <= selected_local_date
      AND (person_name.effective_to IS NULL OR person_name.effective_to >= selected_local_date)
    ORDER BY CASE person_name.usage WHEN 'preferred' THEN 0 WHEN 'legal' THEN 1 ELSE 2 END,
      person_name.effective_from DESC, person_name.person_name_id
    LIMIT 1
  ) AS name ON true
  WHERE student_profile.tenant_id = p_tenant_id
    AND student_profile.student_profile_id = p_student_profile_id
    AND student_profile.status = 'active'
    AND (
      (p_persona = 'student' AND student_profile.person_id = selected_person_id)
      OR
      (p_persona = 'guardian' AND EXISTS (
        SELECT 1
        FROM people.guardian_student_authority AS authority
        WHERE authority.tenant_id = p_tenant_id
          AND authority.guardian_person_id = selected_person_id
          AND authority.student_person_id = student_profile.person_id
          AND authority.portal_access = true
          AND authority.verification_status = 'verified'
          AND authority.effective_from <= selected_local_date
          AND (authority.effective_to IS NULL OR authority.effective_to >= selected_local_date)
      ))
    )
  ORDER BY enrollment.effective_from DESC, enrollment.enrollment_id
  LIMIT 1;

  IF selected_student_person_id IS NULL OR selected_enrollment_id IS NULL THEN RETURN NULL; END IF;

  IF 'timetable.read' = ANY(selected_capabilities) THEN
    SELECT coalesce(jsonb_agg(item ORDER BY starts_at, item_id), '[]'::jsonb)
    INTO timetable_payload
    FROM (
      SELECT
        meeting.starts_at,
        meeting.scheduled_meeting_id AS item_id,
        jsonb_build_object(
          'itemId', meeting.scheduled_meeting_id,
          'subjectLabel', course.course_title,
          'locationLabel', CASE WHEN meeting.room_id IS NULL THEN 'Room not assigned' ELSE 'Room ' || meeting.room_id::text END,
          'startsAt', to_char(((meeting.local_date + meeting.starts_at) AT TIME ZONE meeting.timezone) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
          'endsAt', to_char(((meeting.local_date + meeting.ends_at) AT TIME ZONE meeting.timezone) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        ) AS item
      FROM scheduling.scheduled_class_meeting AS meeting
      JOIN scheduling.timetable_version AS timetable
        ON timetable.tenant_id = meeting.tenant_id
       AND timetable.timetable_version_id = meeting.timetable_version_id
       AND timetable.campus_id = p_campus_id
       AND timetable.publication_state = 'published'
      JOIN academics.class_section AS section
        ON section.tenant_id = meeting.tenant_id
       AND section.section_id = meeting.section_id
       AND section.campus_id = p_campus_id
       AND section.publication_state = 'published'
      JOIN academics.course_version AS course
        ON course.tenant_id = section.tenant_id
       AND course.course_version_id = section.course_version_id
       AND course.publication_state = 'published'
      JOIN academics.section_roster AS roster
        ON roster.tenant_id = section.tenant_id
       AND roster.section_id = section.section_id
       AND roster.student_profile_id = p_student_profile_id
       AND roster.enrollment_id = selected_enrollment_id
       AND roster.joined_on <= selected_local_date
       AND (roster.left_on IS NULL OR roster.left_on >= selected_local_date)
      WHERE meeting.tenant_id = p_tenant_id
        AND meeting.local_date = selected_local_date
        AND meeting.meeting_status = 'scheduled'
      ORDER BY meeting.starts_at, meeting.scheduled_meeting_id
      LIMIT 16
    ) AS timetable_item;
  END IF;

  IF 'attendance.read' = ANY(selected_capabilities) THEN
    SELECT jsonb_build_object(
      'presentSessions', count(*) FILTER (WHERE code.meaning IN ('present', 'excused', 'remote')),
      'absentSessions', count(*) FILTER (WHERE code.meaning = 'absent'),
      'lateSessions', count(*) FILTER (WHERE code.meaning = 'late'),
      'totalSessions', count(*),
      'summaryLabel', 'Finalized attendance'
    )
    INTO attendance_payload
    FROM attendance.attendance_session AS session
    LEFT JOIN attendance.attendance_record AS record
      ON record.tenant_id = session.tenant_id
     AND record.session_id = session.session_id
     AND record.student_profile_id = p_student_profile_id
    LEFT JOIN attendance.attendance_code AS code
      ON code.tenant_id = record.tenant_id
     AND code.attendance_code_id = record.attendance_code_id
    WHERE session.tenant_id = p_tenant_id
      AND session.campus_id = p_campus_id
      AND session.session_state = 'finalized'
      AND EXISTS (
        SELECT 1
        FROM jsonb_array_elements_text(session.roster_student_ids) AS roster(value)
        WHERE roster.value = p_student_profile_id::text
      );
  END IF;

  IF 'grades.read.published' = ANY(selected_capabilities) THEN
    SELECT coalesce(jsonb_agg(item ORDER BY published_at DESC, result_id), '[]'::jsonb)
    INTO results_payload
    FROM (
      SELECT
        publication.published_at,
        snapshot.snapshot_id AS result_id,
        jsonb_build_object(
          'resultId', snapshot.snapshot_id,
          'assessmentLabel', reporting_period.period_name,
          'subjectLabel', course.course_title,
          'gradeLabel', snapshot.displayed_grade,
          'publishedAt', to_char(publication.published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        ) AS item
      FROM gradebook.grade_publication AS publication
      JOIN gradebook.grade_calculation_snapshot AS snapshot
        ON snapshot.tenant_id = publication.tenant_id
       AND snapshot.snapshot_id = publication.snapshot_id
       AND snapshot.student_profile_id = p_student_profile_id
      JOIN records.reporting_period AS reporting_period
        ON reporting_period.tenant_id = snapshot.tenant_id
       AND reporting_period.reporting_period_id = snapshot.reporting_period_id
       AND reporting_period.period_state = 'closed'
      JOIN academics.class_section AS section
        ON section.tenant_id = snapshot.tenant_id
       AND section.section_id = snapshot.section_id
       AND section.campus_id = p_campus_id
       AND section.publication_state = 'published'
      JOIN academics.course_version AS course
        ON course.tenant_id = section.tenant_id
       AND course.course_version_id = section.course_version_id
       AND course.publication_state = 'published'
      WHERE publication.tenant_id = p_tenant_id
        AND publication.available_from <= clock_timestamp()
        AND (publication.available_to IS NULL OR publication.available_to >= clock_timestamp())
      ORDER BY publication.published_at DESC, snapshot.snapshot_id
      LIMIT 24
    ) AS published_result;
  END IF;

  -- S05 disclosure only after the SAME identity/campus/guardian-authority
  -- proof above. The existing grades.read.published capability is mandatory.
  -- No draft marks, correction reasons or staff identities are returned.
  IF 'grades.read.published' = ANY(selected_capabilities) THEN
    SELECT COALESCE(jsonb_agg(report.data ORDER BY report.released_at DESC,report.exam_id),'[]'::jsonb)
      INTO exam_reports_payload
    FROM (
      SELECT released.approved_at AS released_at,exam.exam_id,
       jsonb_build_object(
        'examId',exam.exam_id,'exam',exam.title,
        'publishedAt',to_char(released.approved_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'originalHash',released.evidence_hash,
        'revision',COALESCE(latest.revision_seq,0),
        'revisionHash',latest.revision_hash,
        'gpa',COALESCE(latest.revised_gpa,student_result.gpa_evidence-'subjectEvidence'),
        'subjects',subjects.data
       ) AS data
      FROM academics.basic_exam_result_student student_result
      JOIN academics.basic_exam_result_release released
        ON released.tenant_id=student_result.tenant_id AND released.exam_id=student_result.exam_id
      JOIN academics.basic_exam exam
        ON exam.tenant_id=student_result.tenant_id AND exam.exam_id=student_result.exam_id
      JOIN academics.class_section section
        ON section.tenant_id=exam.tenant_id AND section.section_id=exam.section_id
        AND section.campus_id=p_campus_id AND section.publication_state='published'
      JOIN academics.basic_exam_candidate candidate
        ON candidate.tenant_id=student_result.tenant_id
        AND candidate.exam_id=student_result.exam_id
        AND candidate.student_profile_id=student_result.student_profile_id
      LEFT JOIN LATERAL (
       SELECT decision.revision_seq,decision.revision_hash,decision.revised_gpa
       FROM academics.basic_exam_component_correction_decision decision
       WHERE decision.tenant_id=student_result.tenant_id
         AND decision.exam_id=student_result.exam_id
         AND decision.student_profile_id=student_result.student_profile_id
         AND decision.decision='approved'
       ORDER BY decision.revision_seq DESC LIMIT 1
      ) latest ON true
      JOIN LATERAL (
       SELECT count(*) AS item_count,
        COALESCE(jsonb_agg(
          jsonb_build_object(
           'subjectId',exam_subject.subject_id,'subject',course.course_title,
           'percent',COALESCE(revision_snapshot.calculated_percent,original_snapshot.calculated_percent),
           'label',COALESCE(revision_snapshot.displayed_grade,original_snapshot.displayed_grade),
           'gradePoint',COALESCE(revision_snapshot.grade_point,original_snapshot.grade_point),
           'passing',COALESCE(decision.revised_passing,original_result.passing),
           'components',COALESCE((
             SELECT jsonb_agg(jsonb_build_object(
               'code',category.category_code,
               'score',input.raw_score,
               'maxMarks',input.maximum_points,
               'state',input.result_state
             ) ORDER BY category.category_code)
             FROM gradebook.grade_calculation_input input
             JOIN gradebook.assessment_category category
              ON category.tenant_id=input.tenant_id AND category.category_id=input.category_id
             WHERE input.tenant_id=original_result.tenant_id
               AND input.snapshot_id=COALESCE(revision_snapshot.snapshot_id,original_snapshot.snapshot_id)
           ),'[]'::jsonb)
          ) ORDER BY exam_subject.exam_date,exam_subject.starts_at,exam_subject.subject_id
        ),'[]'::jsonb) AS data
       FROM academics.basic_exam_result_subject original_result
       JOIN academics.basic_exam_subject exam_subject
         ON exam_subject.tenant_id=original_result.tenant_id
         AND exam_subject.exam_id=original_result.exam_id
         AND exam_subject.subject_id=original_result.subject_id
       JOIN academics.course_version course
         ON course.tenant_id=exam_subject.tenant_id
         AND course.course_version_id=exam_subject.course_version_id
       JOIN gradebook.grade_calculation_snapshot original_snapshot
         ON original_snapshot.tenant_id=original_result.tenant_id
         AND original_snapshot.snapshot_id=original_result.snapshot_id
       JOIN gradebook.grade_publication original_publication
         ON original_publication.tenant_id=original_snapshot.tenant_id
         AND original_publication.snapshot_id=original_snapshot.snapshot_id
       LEFT JOIN LATERAL (
         SELECT revision.* FROM academics.basic_exam_component_correction_decision revision
         WHERE revision.tenant_id=original_result.tenant_id
           AND revision.exam_id=original_result.exam_id
           AND revision.student_profile_id=original_result.student_profile_id
           AND revision.subject_id=original_result.subject_id
           AND revision.decision='approved'
         ORDER BY revision.revision_seq DESC LIMIT 1
        ) decision ON true
       LEFT JOIN gradebook.grade_calculation_snapshot revision_snapshot
         ON revision_snapshot.tenant_id=decision.tenant_id
         AND revision_snapshot.snapshot_id=decision.revised_snapshot_id
       LEFT JOIN gradebook.grade_publication revision_publication
         ON revision_publication.tenant_id=revision_snapshot.tenant_id
         AND revision_publication.snapshot_id=revision_snapshot.snapshot_id
       WHERE original_result.tenant_id=student_result.tenant_id
         AND original_result.exam_id=student_result.exam_id
         AND original_result.student_profile_id=student_result.student_profile_id
         AND original_publication.available_from<=clock_timestamp()
         AND (original_publication.available_to IS NULL
           OR original_publication.available_to>=clock_timestamp())
         AND (decision.request_id IS NULL OR
           (revision_publication.snapshot_id IS NOT NULL
            AND revision_publication.available_from<=clock_timestamp()
            AND (revision_publication.available_to IS NULL
             OR revision_publication.available_to>=clock_timestamp())))
      ) subjects ON subjects.item_count=(
       SELECT count(*) FROM academics.basic_exam_subject exam_subject_count
       WHERE exam_subject_count.tenant_id=exam.tenant_id
         AND exam_subject_count.exam_id=exam.exam_id
      ) AND subjects.item_count>0
      WHERE student_result.tenant_id=p_tenant_id
        AND student_result.student_profile_id=p_student_profile_id
        AND released.approved_at<=clock_timestamp()
      ORDER BY released.approved_at DESC,exam.exam_id DESC LIMIT 12
    ) report;
  END IF;

  RETURN jsonb_build_object(
    'student', jsonb_build_object(
      'studentId', p_student_profile_id,
      'campusId', p_campus_id,
      'displayName', selected_display_name,
      'gradeLabel', selected_grade_label,
      'relationshipLabel', selected_relationship_label
    ),
    'timetable', timetable_payload,
    'attendance', attendance_payload,
    'publishedResults', results_payload,
    'publishedExamReports', exam_reports_payload,
    'fees', NULL,
    'messages', NULL,
    'generatedAt', to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  );
END
$function$;

INSERT INTO platform.schema_migration(migration_id,stream_id,description)
VALUES('202612070006_BASIC-37C_atomic_repeat_correction','BASIC-37C',
 'Signed effective-source CAS repeat correction with immutable GPA and latest authorized readback')
ON CONFLICT(migration_id) DO NOTHING;
