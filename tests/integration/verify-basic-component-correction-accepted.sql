\set ON_ERROR_STOP on
-- Only after verify-basic-component-release-e2e.sql on isolated, disposable PG18.
-- A correction REQUEST must not modify the released canonical score or snapshot.
DO $review$
DECLARE
 tid uuid:='95000000-0000-4000-8000-000000000001';
 teacher uuid:='99000000-0000-4000-8000-000000000008';
 exam_value uuid; subject_value uuid; student uuid; assessment_value uuid;
 release_hash text; previous_score numeric; previous_version bigint;
 request_payload jsonb; res jsonb; request_value uuid; before_snap bigint;
 before_pub bigint; before_total bigint; forged_request uuid;
BEGIN
 SELECT e.exam_id, r.evidence_hash INTO exam_value,release_hash
 FROM academics.basic_exam e JOIN academics.basic_exam_result_release r USING(tenant_id,exam_id)
 WHERE e.tenant_id=tid AND e.title='S05 atomic publication E2E QA';
 SELECT x.student_profile_id INTO student FROM academics.basic_exam_candidate x
 WHERE x.tenant_id=tid AND x.exam_id=exam_value AND x.roll=2;
 SELECT b.subject_id,m.assessment_id INTO subject_value,assessment_value
 FROM academics.basic_exam_subject b
 JOIN academics.basic_exam_component_assessment m ON m.tenant_id=b.tenant_id AND m.subject_id=b.subject_id
 JOIN gradebook.assessment_category ca ON ca.tenant_id=m.tenant_id AND ca.category_id=m.category_id
 WHERE b.tenant_id=tid AND b.exam_id=exam_value AND ca.category_code='WRITTEN';
 SELECT r.raw_score,r.version INTO previous_score,previous_version
 FROM gradebook.assessment_result r WHERE r.tenant_id=tid AND r.assessment_id=assessment_value AND r.student_profile_id=student;
 IF exam_value IS NULL OR student IS NULL OR subject_value IS NULL OR previous_score<>65 OR previous_version IS NULL
 THEN RAISE EXCEPTION 'released synthetic correction fixture missing'; END IF;
 SELECT count(*) INTO before_snap FROM gradebook.grade_calculation_snapshot z
 JOIN academics.basic_exam e ON e.tenant_id=z.tenant_id AND e.section_id=z.section_id
  AND e.reporting_period_id=z.reporting_period_id
 WHERE e.tenant_id=tid AND e.exam_id=exam_value;
 SELECT count(*) INTO before_pub FROM academics.basic_exam_result_subject s
 JOIN gradebook.grade_publication p ON p.tenant_id=s.tenant_id AND p.snapshot_id=s.snapshot_id
 WHERE s.tenant_id=tid AND s.exam_id=exam_value;
 SELECT count(*) INTO before_total FROM gradebook.grade_change_request;
 request_payload:=jsonb_build_object('examId',exam_value,'subjectId',subject_value,'studentId',student,
  'code','WRITTEN','state','scored','score',66,'reason','Signed mark correction after review',
  'expectedVersion',previous_version,'releaseHash',release_hash);
 -- Verify the application-facing signed source is available only to the
 -- assigned teacher and carries the exact frozen version and publication.
 res:=platform.basic_exam_component_marks(teacher,'correction-source',jsonb_build_object(
  'examId',exam_value,'subjectId',subject_value,'studentId',student,'code','WRITTEN'),'');
 IF res->>'ok' IS DISTINCT FROM 'true'
  OR (res->>'expectedVersion')::bigint IS DISTINCT FROM previous_version
  OR res->>'releaseHash' IS DISTINCT FROM release_hash
  OR (res->>'score')::numeric IS DISTINCT FROM previous_score
 THEN RAISE EXCEPTION 'signed teacher correction source readback %',res; END IF;
 res:=platform.basic_exam_component_marks(
  '97000000-0000-4000-8000-000000000099'::uuid,'correction-source',
  jsonb_build_object('examId',exam_value,'subjectId',subject_value,
   'studentId',student,'code','WRITTEN'),'');
 IF res->>'ok' IS DISTINCT FROM 'false'
 THEN RAISE EXCEPTION 'approver impersonated teacher correction source %',res; END IF;
 res:=platform.basic_exam_component_marks(teacher,'correct-request',request_payload,'s05-final-e2e-correction-001');
 IF res->>'ok'<>'true' OR res->>'status'<>'pending'
 OR res->>'snapshotPublished'<>'false' THEN
  RAISE EXCEPTION 'correction request failed %',res; END IF;
 request_value:=(res->>'requestId')::uuid;
 res:=platform.basic_exam_component_marks(teacher,'correct-request',request_payload,'s05-final-e2e-correction-001');
 IF res->>'replayed'<>'true' OR (res->>'requestId')::uuid IS DISTINCT FROM request_value
 THEN RAISE EXCEPTION 'correction idempotency replay %',res; END IF;
 -- The pending review is approver-only, read-only and anchored to the
 -- exact immutable source score, not the mutable latest live mark.
 res:=platform.basic_exam_component_marks(teacher,'correction-review',
  jsonb_build_object('examId',exam_value),'');
 IF res->>'reason' IS DISTINCT FROM 'permission-denied'
 THEN RAISE EXCEPTION 'teacher accessed correction review queue %',res; END IF;
 res:=platform.basic_exam_component_marks(
  '97000000-0000-4000-8000-000000000099'::uuid,'correction-review',
  jsonb_build_object('examId',exam_value),'');
 IF res->>'ok' IS DISTINCT FROM 'true' OR res->>'reviewOnly' IS DISTINCT FROM 'true'
  OR (res->>'totalCount')::integer<>1 OR res->>'hasMore' IS DISTINCT FROM 'false'
  OR jsonb_array_length(res->'requests')<>1
  OR (res->'requests'->0->>'requestId')::uuid IS DISTINCT FROM request_value
  OR (res->'requests'->0->>'previousScore')::numeric IS DISTINCT FROM 65::numeric
  OR (res->'requests'->0->>'requestedScore')::numeric IS DISTINCT FROM 66::numeric
  OR res->'requests'->0 ? 'requested_by'
  OR res->'requests'->0 ? 'actor_account_id'
 THEN RAISE EXCEPTION 'independent review queue leaked or changed original evidence %',res; END IF;
 res:=platform.basic_exam_component_marks(teacher,'correct-request',request_payload,'s05-final-e2e-correction-002');
 IF res->>'reason'<>'pending-correction'
 THEN RAISE EXCEPTION 'second pending correction accepted %',res; END IF;
 res:=platform.basic_exam_component_marks(teacher,'correct-request',
 request_payload||jsonb_build_object('expectedVersion',previous_version+1),'s05-final-e2e-correction-stale-001');
 IF res->>'reason'<>'revision-conflict' THEN RAISE EXCEPTION 'stale original version %',res; END IF;
 res:=platform.basic_exam_component_marks(teacher,'correct-request',
 request_payload||jsonb_build_object('releaseHash',repeat('0',64)),'s05-final-e2e-correction-hash-001');
 IF res->>'reason'<>'revision-conflict' THEN RAISE EXCEPTION 'stale release hash %',res; END IF;
 res:=platform.basic_exam_component_marks(teacher,'correct-request',
 request_payload||jsonb_build_object('score',65),'s05-final-e2e-correction-nochange-001');
 IF res->>'reason'<>'no-change' THEN RAISE EXCEPTION 'no-change request accepted %',res; END IF;
 IF (SELECT count(*) FROM gradebook.grade_change_request)<>before_total+1
 OR NOT EXISTS(SELECT 1 FROM gradebook.grade_change_request g
 JOIN academics.basic_exam_component_correction_link l USING(tenant_id,request_id)
 WHERE g.tenant_id=tid AND g.request_id=request_value AND g.request_status='pending'
  AND g.requested_state='scored' AND g.requested_raw_score=66 AND l.source_result_version=previous_version
  AND l.release_hash=(SELECT evidence_hash FROM academics.basic_exam_result_release WHERE tenant_id=tid AND exam_id=exam_value))
 THEN RAISE EXCEPTION 'canonical pending correction receipt missing'; END IF;
 BEGIN
  UPDATE gradebook.grade_change_request SET request_status='approved'
  WHERE tenant_id=tid AND request_id=request_value;
  RAISE EXCEPTION 'component correction was changed before atomic publisher';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'component correction decision requires atomic revised publication'
  THEN RAISE; END IF;
 END;
 -- A second canonical request alone cannot fabricate a bridge with a false
 -- release hash; the trigger must validate the frozen source, not just FKs.
 BEGIN
  INSERT INTO gradebook.grade_change_request(
    tenant_id,assessment_result_id,requested_raw_score,requested_state,reason,requested_by
  )
  SELECT tid,r.assessment_result_id,67,'scored','Forged bridge must be rejected',teacher
  FROM gradebook.assessment_result r
  WHERE r.tenant_id=tid AND r.assessment_id=assessment_value
    AND r.student_profile_id=student
  RETURNING request_id INTO forged_request;
  INSERT INTO academics.basic_exam_component_correction_link(
    tenant_id,request_id,exam_id,subject_id,student_profile_id,assessment_id,
    source_result_version,component_code,release_hash
  ) VALUES(tid,forged_request,exam_value,subject_value,student,assessment_value,
    previous_version,'WRITTEN',repeat('0',64));
  RAISE EXCEPTION 'forged component correction link accepted';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'component correction source mismatch' THEN RAISE; END IF;
 END;
 BEGIN
  INSERT INTO gradebook.grade_change_decision(
    tenant_id,request_id,decision,decision_note,decided_by
  ) VALUES(tid,request_value,'approved','Bypass attempt',teacher);
  RAISE EXCEPTION 'component correction decision inserted without atomic revised publication';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'component correction decision requires atomic revised publication'
  THEN RAISE; END IF;
 END;
 IF EXISTS(SELECT 1 FROM gradebook.grade_change_decision
   WHERE tenant_id=tid AND request_id=request_value)
 THEN RAISE EXCEPTION 'legacy decision bypass modified correction history'; END IF;
 IF NOT EXISTS(SELECT 1 FROM gradebook.assessment_result r
 WHERE r.tenant_id=tid AND r.assessment_id=assessment_value AND r.student_profile_id=student
 AND r.raw_score=previous_score AND r.version=previous_version)
 OR (SELECT count(*) FROM gradebook.grade_calculation_snapshot z
  JOIN academics.basic_exam e ON e.tenant_id=z.tenant_id AND e.section_id=z.section_id
   AND e.reporting_period_id=z.reporting_period_id
  WHERE e.tenant_id=tid AND e.exam_id=exam_value)<>before_snap
 OR (SELECT count(*) FROM academics.basic_exam_result_subject s
  JOIN gradebook.grade_publication p ON p.tenant_id=s.tenant_id AND p.snapshot_id=s.snapshot_id
  WHERE s.tenant_id=tid AND s.exam_id=exam_value)<>before_pub
 THEN RAISE EXCEPTION 'correction request mutated published grade or gradebook'; END IF;
END $review$;
SELECT 'BASIC-34 synthetic signed correction request/replay/duplicate/hold/immutable baseline PASS (test run only)' AS result;
