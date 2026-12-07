\set ON_ERROR_STOP on
-- An approved receipt with missing revision hash/GPA must never be accepted by
-- PostgreSQL CHECK's three-valued NULL logic. Confirm the table contract.
DO $receipt_constraints$
DECLARE ddl text;
BEGIN
 SELECT pg_get_constraintdef(oid) INTO ddl FROM pg_constraint
 WHERE conrelid='academics.basic_exam_component_correction_decision'::regclass
 AND contype='c' AND pg_get_constraintdef(oid) LIKE '%revised_snapshot_id%';
 IF ddl IS NULL OR ddl NOT LIKE '%revision_hash IS NOT NULL%'
 OR ddl NOT LIKE '%revision_seq IS NOT NULL%'
 OR ddl NOT LIKE '%revised_gpa IS NOT NULL%'
 OR ddl NOT LIKE '%revised_component_failures IS NOT NULL%'
 THEN RAISE EXCEPTION 'approved revision receipt must reject NULL evidence'; END IF;
END $receipt_constraints$;
-- Requires the isolated BASIC-33 publication and BASIC-34 signed request
-- fixtures in the same disposable PG18 database; no production data.
-- Signed API calls enforce AAL2/runtime permissions; immutable schema audit assertions run as fixture owner.
DO $qa$
DECLARE
 actor uuid:='97000000-0000-4000-8000-000000000099';
 teacher uuid:='99000000-0000-4000-8000-000000000008';
 tid uuid:='95000000-0000-4000-8000-000000000001';
 exam_value uuid; req_value uuid; student uuid; sub uuid; release_hash text;
 original_snapshot uuid; original_percent numeric; original_count integer;
 original_input numeric; old_gpa jsonb; plan jsonb; res jsonb; decide jsonb; rejected uuid;
 data jsonb; new_input numeric; new_count integer;
BEGIN
 SELECT e.exam_id,release.evidence_hash INTO exam_value,release_hash
 FROM academics.basic_exam e JOIN academics.basic_exam_result_release release USING(tenant_id,exam_id)
 WHERE e.tenant_id=tid AND e.title='S05 atomic publication E2E QA';
 SELECT link.request_id,link.student_profile_id,link.subject_id
 INTO req_value,student,sub
 FROM academics.basic_exam_component_correction_link link
 JOIN gradebook.grade_change_request req ON req.tenant_id=link.tenant_id
  AND req.request_id=link.request_id
 WHERE link.tenant_id=tid AND link.exam_id=exam_value
  AND link.component_code='WRITTEN' AND req.request_status='pending'
 ORDER BY req.requested_at LIMIT 1;
 IF req_value IS NULL THEN RAISE EXCEPTION 'BASIC-34 pending signed request fixture missing'; END IF;
 SELECT s.snapshot_id,z.calculated_percent INTO original_snapshot,original_percent
 FROM academics.basic_exam_result_subject s
 JOIN gradebook.grade_calculation_snapshot z ON z.tenant_id=s.tenant_id AND z.snapshot_id=s.snapshot_id
 WHERE s.tenant_id=tid AND s.exam_id=exam_value AND s.student_profile_id=student AND s.subject_id=sub;
 SELECT count(*) INTO original_count FROM gradebook.grade_calculation_snapshot
 WHERE tenant_id=tid AND section_id=(SELECT section_id FROM academics.basic_exam
 WHERE tenant_id=tid AND exam_id=exam_value);
 SELECT i.raw_score INTO original_input FROM gradebook.grade_calculation_input i
 JOIN gradebook.assessment_category c ON c.tenant_id=i.tenant_id AND c.category_id=i.category_id
 WHERE i.tenant_id=tid AND i.snapshot_id=original_snapshot AND c.category_code='WRITTEN';
 IF original_percent<>91 OR original_input<>65 THEN
  RAISE EXCEPTION 'baseline immutable publication mismatch % %',original_percent,original_input; END IF;

 res:=platform.basic_exam_component_marks(teacher,'correct-decide',
  jsonb_build_object('examId',exam_value,'requestId',req_value,'decision','approved',
   'note','Signed correction independently verified','expectedReleaseHash',release_hash),
  's05-independent-approval-denied-001');
 IF res->>'reason' IS DISTINCT FROM 'permission-denied' THEN
  RAISE EXCEPTION 'teacher self-approved correction %',res; END IF;
 res:=platform.basic_exam_component_marks(actor,'correct-decide',
  jsonb_build_object('examId',exam_value,'requestId',req_value,'decision','approved',
   'note','Signed correction independently verified','expectedReleaseHash',repeat('0',64)),
  's05-stale-correction-approval-001');
 IF res->>'reason' IS DISTINCT FROM 'revision-conflict' THEN
  RAISE EXCEPTION 'stale original release hash accepted %',res; END IF;
 IF (SELECT count(*) FROM gradebook.grade_calculation_snapshot
  WHERE tenant_id=tid AND section_id=(SELECT section_id FROM academics.basic_exam
   WHERE tenant_id=tid AND exam_id=exam_value))<>original_count
 THEN RAISE EXCEPTION 'denied approval created snapshot'; END IF;

 data:=jsonb_build_object('examId',exam_value,'requestId',req_value,'decision','approved',
  'note','Signed correction independently verified','expectedReleaseHash',release_hash);
 res:=platform.basic_exam_component_marks(actor,'correct-decide',data,'s05-independent-approval-001');
 IF res->>'ok' IS DISTINCT FROM 'true' OR res->>'snapshotPublished' IS DISTINCT FROM 'true'
 OR (res->>'revision')::integer<>1 OR length(res->>'revisionHash')<>64
 THEN RAISE EXCEPTION 'atomic independent correction approval failed %',res; END IF;
 res:=platform.basic_exam_component_marks(actor,'correct-decide',data,'s05-independent-approval-001');
 IF res->>'replayed' IS DISTINCT FROM 'true' OR (res->>'revision')::integer<>1
 THEN RAISE EXCEPTION 'approved correction idempotency failed %',res; END IF;
 res:=platform.basic_exam_component_marks(actor,'correct-decide',
  data||jsonb_build_object('note','Modified note on old idempotency key'),
  's05-independent-approval-001');
 IF res->>'reason' IS DISTINCT FROM 'conflict'
 THEN RAISE EXCEPTION 'changed-key replay accepted %',res; END IF;
 res:=platform.basic_exam_component_marks(teacher,'correction-source',
   jsonb_build_object('examId',exam_value,'subjectId',sub,'studentId',student,'code','WRITTEN'),'');
 IF res->>'reason' IS DISTINCT FROM 'already-revised'
 THEN RAISE EXCEPTION 'revised original source was available for second edit %',res; END IF;
 IF NOT EXISTS(SELECT 1 FROM gradebook.grade_change_request req
  JOIN gradebook.grade_change_decision decision USING(tenant_id,request_id)
  JOIN academics.basic_exam_component_correction_decision receipt USING(tenant_id,request_id)
  WHERE req.tenant_id=tid AND req.request_id=req_value AND req.request_status='approved'
   AND decision.decision='approved' AND receipt.decision='approved' AND receipt.revision_seq=1)
 THEN RAISE EXCEPTION 'canonical decision or immutable revision receipt missing'; END IF;
 res:=platform.basic_exam_component_marks(actor,'published-result',
  jsonb_build_object('examId',exam_value,'studentId',student),'');
 IF res->>'ok' IS DISTINCT FROM 'true' OR res->>'revised' IS DISTINCT FROM 'true'
  OR (res->>'revision')::integer<>1
  OR (res->'subjects'->0->>'percent')::numeric<>92
  OR (res->'gpa'->>'gpa')::numeric<>5
  OR (res->'subjects'->0->'components'->0->>'score')::numeric NOT IN(26,66)
 THEN RAISE EXCEPTION 'revised published result readback mismatch %',res; END IF;
 IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(res->'subjects'->0->'components') c(v)
  WHERE v->>'code'='WRITTEN' AND (v->>'score')::numeric=66)
 THEN RAISE EXCEPTION 'revision omitted revised Written input'; END IF;
 SELECT i.raw_score INTO new_input
 FROM academics.basic_exam_component_correction_decision d
 JOIN gradebook.grade_calculation_input i ON i.tenant_id=d.tenant_id
   AND i.snapshot_id=d.revised_snapshot_id
 JOIN gradebook.assessment_category c ON c.tenant_id=i.tenant_id AND c.category_id=i.category_id
 WHERE d.tenant_id=tid AND d.request_id=req_value AND c.category_code='WRITTEN';
 IF new_input<>66 OR original_input<>65 OR
  NOT EXISTS(SELECT 1 FROM gradebook.grade_calculation_snapshot z
    WHERE z.tenant_id=tid AND z.snapshot_id=original_snapshot AND z.calculated_percent=91)
  OR NOT EXISTS(SELECT 1 FROM gradebook.grade_calculation_input i
    WHERE i.tenant_id=tid AND i.snapshot_id=original_snapshot AND i.raw_score=65)
  OR (SELECT count(*) FROM gradebook.grade_calculation_snapshot z
    WHERE z.tenant_id=tid AND z.section_id=(SELECT section_id FROM academics.basic_exam
      WHERE tenant_id=tid AND exam_id=exam_value))<>original_count+1
 THEN RAISE EXCEPTION 'original gradebook was mutated or revision incomplete'; END IF;

 -- A rejected request cannot create a new snapshot or alter published GPA.
 SELECT x.student_profile_id INTO student FROM academics.basic_exam_candidate x
 WHERE x.tenant_id=tid AND x.exam_id=exam_value AND x.roll=3;
 res:=platform.basic_exam_component_marks(teacher,'correction-source',
   jsonb_build_object('examId',exam_value,'subjectId',sub,'studentId',student,'code','WRITTEN'),'');
 IF res->>'ok' IS DISTINCT FROM 'true' THEN
  RAISE EXCEPTION 'second student correction source missing %',res; END IF;
 data:=jsonb_build_object('examId',exam_value,'subjectId',sub,'studentId',student,'code','WRITTEN',
  'state','scored','score',61,'reason','Original review found copied value',
  'expectedVersion',(res->>'expectedVersion')::bigint,'releaseHash',release_hash);
 res:=platform.basic_exam_component_marks(teacher,'correct-request',data,'s05-rejected-request-001');
 IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'rejection candidate create %',res; END IF;
 rejected:=(res->>'requestId')::uuid;
 res:=platform.basic_exam_component_marks(actor,'correct-decide',
   jsonb_build_object('examId',exam_value,'requestId',rejected,'decision','rejected',
     'note','Evidence insufficient after second independent review',
     'expectedReleaseHash',release_hash),'s05-rejected-decision-001');
 IF res->>'ok' IS DISTINCT FROM 'true' OR res->>'snapshotPublished' IS DISTINCT FROM 'false'
 THEN RAISE EXCEPTION 'atomic rejection failed %',res; END IF;
 IF NOT EXISTS(SELECT 1 FROM gradebook.grade_change_request g
  JOIN gradebook.grade_change_decision d USING(tenant_id,request_id)
  WHERE g.tenant_id=tid AND g.request_id=rejected AND g.request_status='rejected'
   AND d.decision='rejected')
 OR (SELECT count(*) FROM gradebook.grade_calculation_snapshot z
  WHERE z.tenant_id=tid AND z.section_id=(SELECT section_id FROM academics.basic_exam
    WHERE tenant_id=tid AND exam_id=exam_value))<>original_count+1
 THEN RAISE EXCEPTION 'rejection mutated grade history'; END IF;
END $qa$;
RESET ROLE;
SELECT 'S05 BASIC-35 signed independent approval / immutable revised GPA / rejection candidate passed' AS result;
