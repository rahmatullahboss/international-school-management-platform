-- S05 BASIC-37B: append-only correction source provenance, no repeat writer.
-- The BASIC-35 one-approved-subject unique index and once-only guard remain ON.
-- Forward-only: preserve all historical originals, requests, decisions and grades.
ALTER TABLE academics.basic_exam_component_correction_link
 ADD COLUMN source_snapshot_id uuid,
 ADD COLUMN source_hash text,
 ADD COLUMN source_revision_seq integer NOT NULL DEFAULT 0;
ALTER TABLE academics.basic_exam_component_correction_decision
 ADD COLUMN source_snapshot_id uuid,
 ADD COLUMN source_hash text,
 ADD COLUMN source_revision_seq integer NOT NULL DEFAULT 0;

-- Immutable history is corrected ONLY in this one transactional migration.
-- Never disable canonical write guards in an application function or live path.
ALTER TABLE academics.basic_exam_component_correction_link
 DISABLE TRIGGER component_correction_link_immutable;
UPDATE academics.basic_exam_component_correction_link link
 SET source_snapshot_id=original.snapshot_id,
     source_hash=released.evidence_hash
 FROM academics.basic_exam_result_subject original
 JOIN academics.basic_exam_result_release released
  ON released.tenant_id=original.tenant_id AND released.exam_id=original.exam_id
 WHERE link.tenant_id=original.tenant_id
  AND link.exam_id=original.exam_id
  AND link.subject_id=original.subject_id
  AND link.student_profile_id=original.student_profile_id;
ALTER TABLE academics.basic_exam_component_correction_link
 ENABLE TRIGGER component_correction_link_immutable;

ALTER TABLE academics.basic_exam_component_correction_decision
 DISABLE TRIGGER basic_component_decision_append_only;
UPDATE academics.basic_exam_component_correction_decision decision
 SET source_snapshot_id=link.source_snapshot_id,
     source_hash=link.source_hash,
     source_revision_seq=link.source_revision_seq
 FROM academics.basic_exam_component_correction_link link
 WHERE link.tenant_id=decision.tenant_id AND link.request_id=decision.request_id;
ALTER TABLE academics.basic_exam_component_correction_decision
 ENABLE TRIGGER basic_component_decision_append_only;

-- Fail migration atomically if any historical row lacked a canonical source.
ALTER TABLE academics.basic_exam_component_correction_link
 ALTER COLUMN source_snapshot_id SET NOT NULL,
 ALTER COLUMN source_hash SET NOT NULL,
 ADD CONSTRAINT basic_component_link_source_hash_check
  CHECK(source_hash ~ '^[0-9a-f]{64}$'),
 ADD CONSTRAINT basic_component_link_source_revision_check
  CHECK(source_revision_seq>=0),
 ADD CONSTRAINT basic_component_link_source_snapshot_fk
  FOREIGN KEY(tenant_id,source_snapshot_id)
  REFERENCES gradebook.grade_calculation_snapshot(tenant_id,snapshot_id);
ALTER TABLE academics.basic_exam_component_correction_decision
 ALTER COLUMN source_snapshot_id SET NOT NULL,
 ALTER COLUMN source_hash SET NOT NULL,
 ADD CONSTRAINT basic_component_decision_source_hash_check
  CHECK(source_hash ~ '^[0-9a-f]{64}$'),
 ADD CONSTRAINT basic_component_decision_source_revision_check
  CHECK(source_revision_seq>=0),
 ADD CONSTRAINT basic_component_decision_source_snapshot_fk
  FOREIGN KEY(tenant_id,source_snapshot_id)
  REFERENCES gradebook.grade_calculation_snapshot(tenant_id,snapshot_id);

-- BEFORE INSERT triggers run in name order. aa_* capture executes before
-- the original BASIC-35 once-only and BASIC-34 source/immutability checks.
CREATE FUNCTION academics.basic_exam_component_link_source_capture()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,academics,pg_temp AS $capture$
DECLARE source_id uuid; source_sha text;
BEGIN
 SELECT original.snapshot_id,released.evidence_hash INTO source_id,source_sha
 FROM academics.basic_exam_result_subject original
 JOIN academics.basic_exam_result_release released
  ON released.tenant_id=original.tenant_id AND released.exam_id=original.exam_id
 WHERE original.tenant_id=NEW.tenant_id
  AND original.exam_id=NEW.exam_id
  AND original.subject_id=NEW.subject_id
  AND original.student_profile_id=NEW.student_profile_id;
 IF source_id IS NULL OR source_sha IS NULL
  OR (NEW.source_snapshot_id IS NOT NULL AND NEW.source_snapshot_id IS DISTINCT FROM source_id)
  OR (NEW.source_hash IS NOT NULL AND NEW.source_hash IS DISTINCT FROM source_sha)
  OR NEW.source_revision_seq IS DISTINCT FROM 0
 THEN RAISE EXCEPTION 'correction original source provenance mismatch'; END IF;
 NEW.source_snapshot_id:=source_id;
 NEW.source_hash:=source_sha;
 NEW.source_revision_seq:=0;
 RETURN NEW;
END $capture$;
REVOKE ALL ON FUNCTION academics.basic_exam_component_link_source_capture()
 FROM PUBLIC,app_runtime,app_production_runtime;
CREATE TRIGGER aa_component_link_source_capture
 BEFORE INSERT ON academics.basic_exam_component_correction_link
 FOR EACH ROW EXECUTE FUNCTION academics.basic_exam_component_link_source_capture();

CREATE FUNCTION academics.basic_exam_component_decision_source_capture()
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
  OR NEW.source_revision_seq IS DISTINCT FROM link_source.source_revision_seq
 THEN RAISE EXCEPTION 'correction decision source provenance mismatch'; END IF;
 NEW.source_snapshot_id:=link_source.source_snapshot_id;
 NEW.source_hash:=link_source.source_hash;
 NEW.source_revision_seq:=link_source.source_revision_seq;
 RETURN NEW;
END $capture$;
REVOKE ALL ON FUNCTION academics.basic_exam_component_decision_source_capture()
 FROM PUBLIC,app_runtime,app_production_runtime;
CREATE TRIGGER aa_component_decision_source_capture
 BEFORE INSERT ON academics.basic_exam_component_correction_decision
 FOR EACH ROW EXECUTE FUNCTION academics.basic_exam_component_decision_source_capture();

INSERT INTO platform.schema_migration(migration_id,stream_id,description)
VALUES('202612070005_BASIC-37B_correction_source_provenance','BASIC-37B',
 'Immutable historical correction source and decision provenance capture; repeat approvals remain disabled')
ON CONFLICT(migration_id) DO NOTHING;
