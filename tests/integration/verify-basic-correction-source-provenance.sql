\set ON_ERROR_STOP on
-- Run after BASIC-35 signed decision and BASIC-37A source fixture, isolated only.
DO $historical$
DECLARE tid uuid:='95000000-0000-4000-8000-000000000001';
 expected_count bigint;
 missing_count bigint;
BEGIN
 SELECT count(*) INTO expected_count FROM academics.basic_exam_component_correction_link
 WHERE tenant_id=tid;
 IF expected_count<2 THEN RAISE EXCEPTION 'historical first revision fixtures missing'; END IF;
 SELECT count(*) INTO missing_count
 FROM academics.basic_exam_component_correction_link link
 JOIN academics.basic_exam_result_subject original
  ON original.tenant_id=link.tenant_id AND original.exam_id=link.exam_id
  AND original.subject_id=link.subject_id AND original.student_profile_id=link.student_profile_id
 JOIN academics.basic_exam_result_release release
  ON release.tenant_id=link.tenant_id AND release.exam_id=link.exam_id
 WHERE link.tenant_id=tid AND (link.source_snapshot_id IS DISTINCT FROM original.snapshot_id
  OR link.source_hash IS DISTINCT FROM release.evidence_hash
  OR link.source_revision_seq<>0);
 IF missing_count>0 THEN RAISE EXCEPTION 'historical link provenance mismatch: %',missing_count; END IF;
 IF EXISTS(SELECT 1 FROM academics.basic_exam_component_correction_decision d
  LEFT JOIN academics.basic_exam_component_correction_link link ON link.tenant_id=d.tenant_id
   AND link.request_id=d.request_id
  WHERE d.tenant_id=tid AND (link.request_id IS NULL
   OR d.source_snapshot_id IS DISTINCT FROM link.source_snapshot_id
   OR d.source_hash IS DISTINCT FROM link.source_hash
   OR d.source_revision_seq IS DISTINCT FROM 0))
 THEN RAISE EXCEPTION 'historical decision provenance mismatch'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_indexes WHERE schemaname='academics'
   AND indexname='basic_component_one_approved_subject')
  OR EXISTS(SELECT 1 FROM pg_trigger WHERE tgname IN(
   'component_correction_link_immutable','basic_component_decision_append_only')
   AND tgenabled <> 'O')
 THEN RAISE EXCEPTION 'one-time approved constraint or immutable triggers weakened'; END IF;
 IF has_table_privilege('app_runtime','academics.basic_exam_component_correction_link','INSERT')
  OR has_table_privilege('app_production_runtime','academics.basic_exam_component_correction_decision','UPDATE')
  OR has_function_privilege('app_runtime','academics.basic_exam_component_link_source_capture()','EXECUTE')
  OR has_function_privilege('app_production_runtime','academics.basic_exam_component_decision_source_capture()','EXECUTE')
 THEN RAISE EXCEPTION 'runtime correction source privilege widened'; END IF;
END $historical$;

DO $new_request$
DECLARE tid uuid:='95000000-0000-4000-8000-000000000001';
 teacher uuid:='99000000-0000-4000-8000-000000000008';
 exam_value uuid; student_value uuid; subject_value uuid;
 assessment_value uuid; version_value bigint; original_score numeric;
 release_sha text; original_snapshot uuid; result jsonb; id_value uuid;
 count_before bigint;
BEGIN
 SELECT exam.exam_id,release.evidence_hash INTO exam_value,release_sha
 FROM academics.basic_exam exam JOIN academics.basic_exam_result_release release
  ON release.tenant_id=exam.tenant_id AND release.exam_id=exam.exam_id
 WHERE exam.tenant_id=tid AND exam.title='S05 atomic publication E2E QA';
 SELECT student_profile_id INTO student_value FROM academics.basic_exam_candidate
 WHERE tenant_id=tid AND exam_id=exam_value AND roll=3;
 SELECT subject_id INTO subject_value FROM academics.basic_exam_subject
 WHERE tenant_id=tid AND exam_id=exam_value LIMIT 1;
 SELECT result.assessment_id,result.version,result.raw_score
 INTO assessment_value,version_value,original_score
 FROM gradebook.assessment_result result
 JOIN academics.basic_exam_component_assessment mapping
  ON mapping.tenant_id=result.tenant_id AND mapping.assessment_id=result.assessment_id
 JOIN gradebook.assessment_category category
  ON category.tenant_id=mapping.tenant_id AND category.category_id=mapping.category_id
 WHERE result.tenant_id=tid AND result.student_profile_id=student_value
  AND mapping.subject_id=subject_value AND category.category_code='WRITTEN';
 SELECT snapshot_id INTO original_snapshot FROM academics.basic_exam_result_subject
 WHERE tenant_id=tid AND exam_id=exam_value
  AND subject_id=subject_value AND student_profile_id=student_value;
 IF assessment_value IS NULL OR original_score<>60 OR release_sha IS NULL
 THEN RAISE EXCEPTION 'pending provenance fixture missing'; END IF;
 SELECT count(*) INTO count_before FROM gradebook.grade_calculation_snapshot WHERE tenant_id=tid;
 result:=platform.basic_exam_component_marks(teacher,'correct-request',
  jsonb_build_object('examId',exam_value,'subjectId',subject_value,'studentId',student_value,
   'code','WRITTEN','state','scored','score',61,
   'reason','Synthetic reviewed correction requested after prior rejection',
   'expectedVersion',version_value,'releaseHash',release_sha),
   's05-basic37b-provenance-new-request-001');
 IF result->>'ok' IS DISTINCT FROM 'true' OR result->>'status' IS DISTINCT FROM 'pending'
 THEN RAISE EXCEPTION 'new correction request after migration failed: %',result; END IF;
 id_value:=(result->>'requestId')::uuid;
 IF NOT EXISTS(SELECT 1 FROM academics.basic_exam_component_correction_link link
   WHERE link.tenant_id=tid AND link.request_id=id_value
    AND link.source_snapshot_id=original_snapshot AND link.source_hash=release_sha
    AND link.source_revision_seq=0)
 THEN RAISE EXCEPTION 'new pending request source not automatically recorded'; END IF;
 result:=platform.basic_exam_component_marks(teacher,'correct-request',
  jsonb_build_object('examId',exam_value,'subjectId',subject_value,'studentId',student_value,
   'code','WRITTEN','state','scored','score',61,
   'reason','Synthetic reviewed correction requested after prior rejection',
   'expectedVersion',version_value,'releaseHash',release_sha),
   's05-basic37b-provenance-new-request-001');
 IF result->>'replayed' IS DISTINCT FROM 'true' OR
  result->>'requestId' IS DISTINCT FROM id_value::text
 THEN RAISE EXCEPTION 'request replay mismatch after provenance migration'; END IF;
 IF (SELECT count(*) FROM gradebook.grade_calculation_snapshot WHERE tenant_id=tid)<>count_before
 THEN RAISE EXCEPTION 'source-capture created published grade'; END IF;
END $new_request$;
SELECT 'BASIC-37B append-only source provenance historical backfill/new signed request PASS' AS result;
