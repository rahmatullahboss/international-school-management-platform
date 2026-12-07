-- S05 BASIC-37A: private, read-only effective revision-source contract.
-- The existing BASIC-35 one-approved-correction rule deliberately remains ON.
-- This prepares the canonical effective-source CAS for a later, separately tested
-- writer/decision/reader migration; it does not permit repeated corrections.
CREATE FUNCTION academics.basic_exam_component_effective_source(
 p_tenant uuid,p_exam uuid,p_subject uuid,p_student uuid,p_component text
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER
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
 IF NOT FOUND OR original.available_from>statement_timestamp()
  OR (original.available_to IS NOT NULL AND original.available_to<statement_timestamp())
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
  (latest.available_from IS NULL OR latest.available_from>statement_timestamp()
   OR (latest.available_to IS NOT NULL AND latest.available_to<statement_timestamp()))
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

REVOKE ALL ON FUNCTION academics.basic_exam_component_effective_source(uuid,uuid,uuid,uuid,text)
 FROM PUBLIC,app_runtime,app_production_runtime;
INSERT INTO platform.schema_migration(migration_id,stream_id,description)
VALUES('202612070004_BASIC-37A_effective_correction_source','BASIC-37A',
 'Read-only frozen original/latest approved correction source with no new actor privilege')
ON CONFLICT(migration_id) DO NOTHING;
