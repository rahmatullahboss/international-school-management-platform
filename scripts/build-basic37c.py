#!/usr/bin/env python3
"""Build BASIC-37C in an isolated branch from canonical migrations. No production access."""
from pathlib import Path
import re
root=Path(__file__).resolve().parents[1]
db=root/"infra/database/post-integration-migrations"
def get(n):
    return (db/n).read_text()
def fun(sql,name):
    pattern=r"CREATE (?:OR REPLACE )?FUNCTION "+re.escape(name)+r"\("
    matches=list(re.finditer(pattern,sql))
    assert len(matches)==1,(name,len(matches))
    start=matches[0].start()
    tag=re.search(r"\bAS (\$[A-Za-z0-9_]+\$)",sql[start:start+1600]).group(1)
    ending=re.search(r"END\s*"+re.escape(tag)+r";",sql[start:])
    assert ending is not None,(name,tag)
    end=start+ending.end()
    return re.sub(r"^CREATE (?:OR REPLACE )?FUNCTION ","CREATE OR REPLACE FUNCTION ",sql[start:end],count=1)
def one(sql,old,new,label=""):
    n=sql.count(old)
    assert n==1, (label or old[:100],n)
    return sql.replace(old,new)
base31=get("202612060006_BASIC-31_component_marks_commands.sql")
base34=get("202612070001_BASIC-34_component_correction_request.sql")
base35=get("202612070002_BASIC-35_component_correction_decision.sql")
base36=get("202612070003_BASIC-36_family_published_exam_reports.sql")
base37a=get("202612070004_BASIC-37A_effective_correction_source.sql")
base37b=get("202612070005_BASIC-37B_correction_source_provenance.sql")
parts=[]
parts.append("""-- BASIC-37C: signed immutable repeat-correction, CAS against last publication.
-- Forward-only, requires BASIC-29 through BASIC-37B.
-- Replaces one-approved-subject constraint ONLY with verified source-level CAS.
DROP INDEX academics.basic_component_one_approved_subject;
CREATE UNIQUE INDEX basic_component_one_approved_per_source
 ON academics.basic_exam_component_correction_decision
 (tenant_id,exam_id,student_profile_id,subject_id,source_snapshot_id)
 WHERE decision='approved';
""")
# The existing read-only private source is used for all read/writes. Its
# effective publication time must track clock time, not the start of a single
# SQL statement, because test and application callers may approve + read within
# one statement/transaction.
effective=fun(base37a,"academics.basic_exam_component_effective_source")
effective=one(effective,"STABLE SECURITY INVOKER","VOLATILE SECURITY INVOKER","effective volatility")
assert effective.count("statement_timestamp()")==4
effective=effective.replace("statement_timestamp()","clock_timestamp()")
parts.append(effective)
# Source CAS on insert, before BASIC34 source matching and BASIC35 once trigger.
capture=fun(base37b,"academics.basic_exam_component_link_source_capture")
capture=one(capture,"DECLARE source_id uuid; source_sha text;","DECLARE effective jsonb; source_seq integer;")
a=capture.index(" SELECT original.snapshot_id,released.evidence_hash INTO source_id,source_sha")
b=capture.index(" RETURN NEW;",a)
capture=capture[:a]+""" effective:=academics.basic_exam_component_effective_source(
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
"""+capture[b:]
parts.append(capture)
once=fun(base35,"academics.basic_exam_component_correction_once")
start=once.index("BEGIN")
end=once.index(" RETURN NEW;",start)
once=once[:start]+"""DECLARE effective jsonb;
BEGIN
 effective:=academics.basic_exam_component_effective_source(
  NEW.tenant_id,NEW.exam_id,NEW.subject_id,NEW.student_profile_id,NEW.component_code);
 IF effective IS NULL OR
    NEW.source_snapshot_id IS DISTINCT FROM (effective->>'snapshotId')::uuid OR
    NEW.source_hash IS DISTINCT FROM effective->>'sourceHash' OR
    NEW.source_revision_seq IS DISTINCT FROM (effective->>'sourceRevision')::integer
 THEN RAISE EXCEPTION 'component correction stale source'; END IF;
"""+once[end:]
assert once.count("BEGIN")==1
parts.append(once)
decision_capture=fun(base37b,"academics.basic_exam_component_decision_source_capture")
decision_capture=one(decision_capture,
"OR NEW.source_revision_seq IS DISTINCT FROM link_source.source_revision_seq",
"OR (NEW.source_revision_seq<>0 AND NEW.source_revision_seq IS DISTINCT FROM link_source.source_revision_seq)",
"decision source trigger")
parts.append(decision_capture)
# Teacher request is a single signed, exam-row-locked command.
request=fun(base34,"academics.basic_exam_component_correction_request")
request=one(request,"expect_version bigint; original jsonb; req_id uuid; corr uuid:=gen_random_uuid();",
"expect_version bigint; original jsonb; req_id uuid; corr uuid:=gen_random_uuid();\n source jsonb; source_seq integer; effective_score numeric; effective_state text;")
request=one(request,"(SELECT count(*) FROM jsonb_object_keys(p_payload))<>9",
"(SELECT count(*) FROM jsonb_object_keys(p_payload))<>\n (CASE WHEN p_payload ? 'expectedSourceHash' THEN 10 ELSE 9 END)\n OR (p_payload ? 'expectedSourceHash' AND (jsonb_typeof(p_payload->'expectedSourceHash') IS DISTINCT FROM 'string' OR (p_payload->>'expectedSourceHash') !~ '^[0-9a-f]{64}$'))")
first=request.index(" IF (new_state='scored' AND ar.result_state='scored'")
next_at=request.index(" req_hash:=encode(",first)
request=request[:first]+""" source:=academics.basic_exam_component_effective_source(ctx.tenant_id,eid,sid,stud,component);
 IF source IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','grade-publication-review'); END IF;
 source_seq:=(source->>'sourceRevision')::integer;
 effective_score:=(source->>'score')::numeric; effective_state:=source->>'state';
"""+request[next_at:]
# The canonical idempotency receipt check precedes source-CAS checks; exact
# replays of earlier successful requests must still return their old receipt.
begin=request.index(" IF EXISTS(SELECT 1 FROM academics.basic_exam_component_correction_decision d",request.index("RETURN previous.response_body||jsonb_build_object('replayed',true);"))
end=request.index(" IF EXISTS(SELECT 1 FROM academics.basic_exam_component_correction_link link",begin)
request=request[:begin]+""" IF (source_seq>0 AND NOT(p_payload ? 'expectedSourceHash'))
 OR (p_payload ? 'expectedSourceHash'
   AND p_payload->>'expectedSourceHash' IS DISTINCT FROM source->>'sourceHash')
 THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 IF (new_state='scored' AND effective_state='scored'
     AND effective_score IS NOT DISTINCT FROM amount)
 OR (new_state='absent' AND effective_state='missing')
 THEN RETURN jsonb_build_object('ok',false,'reason','no-change'); END IF;
"""+request[end:]
request=one(request,
"subject_id,student_profile_id,assessment_id,source_result_version,component_code,release_hash)\n VALUES(ctx.tenant_id,req_id,eid,sid,stud,assessor,ar.version,component,released.evidence_hash);",
"subject_id,student_profile_id,assessment_id,source_result_version,component_code,release_hash,\n source_snapshot_id,source_hash,source_revision_seq)\n VALUES(ctx.tenant_id,req_id,eid,sid,stud,assessor,ar.version,component,released.evidence_hash,\n (source->>'snapshotId')::uuid,source->>'sourceHash',source_seq);")
request=one(request,"'snapshotPublished',false);",
"'snapshotPublished',false,'sourceRevision',source_seq);")
parts.append(request)

# Independent AAL2 approval verifies the exact source under an exam row lock;
# computing against the effective snapshot preserves ALL earlier inputs.
decide=fun(base35,"academics.basic_exam_component_correction_decide")
decide=one(decide,"normalized jsonb:='{}'::jsonb; input_rows jsonb:='[]'::jsonb; source_input jsonb;",
"normalized jsonb:='{}'::jsonb; input_rows jsonb:='[]'::jsonb; source_input jsonb; effective jsonb;")
decide=one(decide,
" SELECT * INTO req FROM gradebook.grade_change_request\n WHERE tenant_id=ctx.tenant_id AND request_id=req_value FOR UPDATE;",
""" effective:=academics.basic_exam_component_effective_source(
  ctx.tenant_id,link.exam_id,link.subject_id,link.student_profile_id,link.component_code);
 IF decision_value='approved' AND (
    effective IS NULL
    OR link.source_snapshot_id IS DISTINCT FROM (effective->>'snapshotId')::uuid
    OR link.source_hash IS DISTINCT FROM effective->>'sourceHash'
    OR link.source_revision_seq IS DISTINCT FROM (effective->>'sourceRevision')::integer)
 THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 SELECT * INTO req FROM gradebook.grade_change_request
 WHERE tenant_id=ctx.tenant_id AND request_id=req_value FOR UPDATE;""","decision CAS")
a=decide.index(" IF decision_value='approved' AND EXISTS(SELECT 1")
b=decide.index(" IF decision_value='approved' THEN",a)
decide=decide[:a]+decide[b:]
decide=one(decide,
"WHERE i.tenant_id=ctx.tenant_id AND i.snapshot_id=orig.snapshot_id",
"WHERE i.tenant_id=ctx.tenant_id AND i.snapshot_id=link.source_snapshot_id",
"effective inputs")
decide=one(decide,
"""LEFT JOIN academics.basic_exam_component_correction_decision d ON d.tenant_id=original.tenant_id
      AND d.exam_id=original.exam_id AND d.subject_id=original.subject_id
      AND d.student_profile_id=original.student_profile_id AND d.decision='approved'""",
"""LEFT JOIN LATERAL (
       SELECT revision.* FROM academics.basic_exam_component_correction_decision revision
       WHERE revision.tenant_id=original.tenant_id
         AND revision.exam_id=original.exam_id
         AND revision.subject_id=original.subject_id
         AND revision.student_profile_id=original.student_profile_id
         AND revision.decision='approved'
       ORDER BY revision.revision_seq DESC LIMIT 1
      ) d ON true""","GPA latest other subject")
decide=one(decide,
"'sourceSnapshotId',orig.snapshot_id,'newSnapshotId',revision_value,",
"'sourceSnapshotId',link.source_snapshot_id,'priorSourceHash',link.source_hash,\n   'priorSourceSeq',link.source_revision_seq,'originalSnapshotId',orig.snapshot_id,\n   'newSnapshotId',revision_value,","revision chain hash")
parts.append(decide)
# Authenticated original/latest readback must NOT duplicate a subject when
# it has multiple approved revisions.
readback=fun(base35,"academics.basic_exam_component_revision_readback")
readback=one(readback,
"SELECT d.revised_gpa,d.revision_seq,d.revision_hash,d.decided_at",
"SELECT d.revised_gpa,d.revision_seq,d.revision_hash,d.decided_at,d.revised_snapshot_id")
readback=one(readback,
" IF newest.revision_seq IS DISTINCT FROM source_count\n THEN RETURN jsonb_build_object('ok',false,'reason','grade-publication-review'); END IF;",
""" IF newest.revision_seq IS DISTINCT FROM source_count
 OR NOT EXISTS(SELECT 1 FROM gradebook.grade_publication published
   WHERE published.tenant_id=ctx.tenant_id AND published.snapshot_id=newest.revised_snapshot_id
    AND published.available_from<=clock_timestamp()
    AND (published.available_to IS NULL OR published.available_to>=clock_timestamp()))
 THEN RETURN jsonb_build_object('ok',false,'reason','grade-publication-review'); END IF;""")
readback=one(readback,
"""LEFT JOIN academics.basic_exam_component_correction_decision d
  ON d.tenant_id=ctx.tenant_id AND d.exam_id=p_exam AND d.student_profile_id=p_student
   AND d.subject_id=(subject.v->>'subjectId')::uuid AND d.decision='approved'""",
"""LEFT JOIN LATERAL (
   SELECT revision.* FROM academics.basic_exam_component_correction_decision revision
   WHERE revision.tenant_id=ctx.tenant_id AND revision.exam_id=p_exam
    AND revision.student_profile_id=p_student
    AND revision.subject_id=(subject.v->>'subjectId')::uuid
    AND revision.decision='approved'
   ORDER BY revision.revision_seq DESC LIMIT 1
  ) d ON true""")
parts.append(readback)
# Staff teacher correction-source and independent review must agree about
# effective frozen source; no role or row-level gate is removed.
platform=fun(base31,"platform.basic_exam_component_marks")
platform=one(platform,"result jsonb; corr uuid:=gen_random_uuid(); visible boolean; counter integer;",
"result jsonb; correction_source jsonb; corr uuid:=gen_random_uuid(); visible boolean; counter integer;")
platform=one(platform,
"'code',link.component_code,'releaseHash',link.release_hash,\n     'previousState',old_input.result_state,'previousScore',old_input.raw_score,",
"'code',link.component_code,'releaseHash',link.release_hash,\n     'sourceHash',link.source_hash,'sourceRevision',link.source_revision_seq,\n     'previousState',old_input.result_state,'previousScore',old_input.raw_score,")
platform=one(platform,
"AND old_input.snapshot_id=published.snapshot_id AND old_input.assessment_id=link.assessment_id",
"AND old_input.snapshot_id=link.source_snapshot_id AND old_input.assessment_id=link.assessment_id",
"approver read same effective source")
source_start=platform.index("  IF EXISTS(SELECT 1 FROM academics.basic_exam_component_correction_decision d",platform.index(" IF p_action='correction-source' THEN\n  -- Only"))
source_end=platform.index("  SELECT jsonb_build_object('ok',true",source_start)
platform=platform[:source_start]+"""  correction_source:=academics.basic_exam_component_effective_source(
   ctx.tenant_id,exam_value,subject_value,student_value,code_value);
  IF correction_source IS NULL THEN
   RETURN jsonb_build_object('ok',false,'reason','grade-publication-review'); END IF;
"""+platform[source_end:]
platform=one(platform,
"  RETURN COALESCE(result,jsonb_build_object('ok',false,'reason','scope-not-found'));\n END IF;\n IF p_action='preview' THEN",
"""  IF result IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
  RETURN result||jsonb_build_object(
   'state',correction_source->>'state','score',correction_source->'score',
   'sourceRevision',correction_source->'sourceRevision',
   'expectedSourceHash',correction_source->>'sourceHash');
 END IF;
 IF p_action='preview' THEN""")
parts.append(platform)
# The already-verified family identity, campus and publication authorization
# remain intact; only the approved decision subquery becomes latest-per-subject.
family=fun(base36,"platform.resolve_mobile_family_dashboard")
family=one(family,
"""LEFT JOIN academics.basic_exam_component_correction_decision decision
         ON decision.tenant_id=original_result.tenant_id
         AND decision.exam_id=original_result.exam_id
         AND decision.student_profile_id=original_result.student_profile_id
         AND decision.subject_id=original_result.subject_id
         AND decision.decision='approved'""",
"""LEFT JOIN LATERAL (
         SELECT revision.* FROM academics.basic_exam_component_correction_decision revision
         WHERE revision.tenant_id=original_result.tenant_id
           AND revision.exam_id=original_result.exam_id
           AND revision.student_profile_id=original_result.student_profile_id
           AND revision.subject_id=original_result.subject_id
           AND revision.decision='approved'
         ORDER BY revision.revision_seq DESC LIMIT 1
        ) decision ON true""","family latest per subject")
parts.append(family)
parts.append("""INSERT INTO platform.schema_migration(migration_id,stream_id,description)
VALUES('202612070006_BASIC-37C_atomic_repeat_correction','BASIC-37C',
 'Signed effective-source CAS repeat correction with immutable GPA and latest authorized readback')
ON CONFLICT(migration_id) DO NOTHING;
""")
result="\n\n".join(parts)
assert result.count("INSERT INTO platform.schema_migration(")==1
for name in ["academics.basic_exam_component_correction_request",
             "academics.basic_exam_component_correction_decide",
             "academics.basic_exam_component_revision_readback",
             "platform.basic_exam_component_marks",
             "platform.resolve_mobile_family_dashboard"]:
    assert result.count("CREATE OR REPLACE FUNCTION "+name+"(")==1,name
out=db/"202612070006_BASIC-37C_atomic_repeat_correction.sql"
out.write_text(result)
print("Generated canonical BASIC-37C",len(result),"bytes",result.count("CREATE OR REPLACE FUNCTION"),"functions")
