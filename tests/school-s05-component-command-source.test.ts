import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync(
  'infra/database/post-integration-migrations/202612060006_BASIC-31_component_marks_commands.sql',
  'utf8',
);

describe('S05 signed component command migration integrity', () => {
  it('contains exactly one full command definition and one migration receipt', () => {
    expect(source.match(/CREATE FUNCTION platform\.basic_exam_component_marks\(/g)).toHaveLength(1);
    expect(source.match(/END \$fn\$;/g)).toHaveLength(1);
    expect(source.match(/INSERT INTO platform\.schema_migration\(migration_id,stream_id,description\)/g)).toHaveLength(1);
    expect(source.trim().endsWith('ON CONFLICT(migration_id) DO NOTHING;')).toBe(true);
  });
  it('enforces the evidence hash and approver-only publication path', () => {
    expect(source).toContain("NOT(p_payload ?& ARRAY['examId','evidenceHash'])");
    expect(source).toContain("(p_payload->>'evidenceHash') !~ '^[0-9a-f]{64}$'");
    expect(source).toContain("NOT(p_payload ?& ARRAY['examId','studentId'])");
    expect(source).toContain("IF p_action IN('release-plan','finalize','published-result')");
    expect(source).toContain("IF NOT can_approve THEN");
    expect(source).toContain('academics.basic_exam_component_finalize(p_session,exam_value');
    expect(source).toContain('academics.basic_exam_component_revision_readback(p_session,exam_value');
  });
  it('preserves writer, reader and pending-correction boundaries', () => {
    expect(source).toContain("p_action='correct-request'");
    expect(source).toContain("p_action='correction-source'");
    expect(source).toContain("p_action='correction-review'");
    expect(source).toContain("req.request_status='pending'");
    expect(source).toContain("'reviewOnly',true");

    expect(source).toContain("IF p_action IN('save','detail','preview','correction-source')");
    expect(source).toContain("original.input_versions->code_value->>'resultVersion'");

    expect(source).toContain('academics.basic_exam_component_correction_request(p_session,p_payload,p_key)');
    expect(source).toContain("IF p_action IN('save','detail','preview','correction-source')");
    expect(source).toContain("IF p_action='approval-preview'");
    expect(source).toContain('TO app_production_runtime;');
  });
});

const correctionDecisionSource = readFileSync(
  'infra/database/post-integration-migrations/202612070002_BASIC-35_component_correction_decision.sql',
  'utf8',
);

describe('BASIC-35 single canonical decision/revision migration', () => {
  it('never duplicates functions, triggers or schema migration receipts', () => {
    expect(correctionDecisionSource.match(/CREATE TABLE academics\.basic_exam_component_correction_decision\s*\(/g)).toHaveLength(1);
    expect(correctionDecisionSource.match(/CREATE FUNCTION academics\.basic_exam_component_correction_decide\(/g)).toHaveLength(1);
    expect(correctionDecisionSource.match(/CREATE FUNCTION academics\.basic_exam_component_revision_readback\(/g)).toHaveLength(1);
    expect(correctionDecisionSource.match(/END \$decide\$;/g)).toHaveLength(1);
    expect(correctionDecisionSource.match(/END \$read\$;/g)).toHaveLength(1);
    expect(correctionDecisionSource.match(/INSERT INTO platform\.schema_migration\(migration_id,stream_id,description\)/g)).toHaveLength(1);
    expect(correctionDecisionSource.trim().endsWith('ON CONFLICT(migration_id) DO NOTHING;')).toBe(true);
  });
  it('requires complete immutable evidence for an approved revision', () => {
    for (const field of ['revised_snapshot_id', 'revised_component_failures', 'revised_gpa', 'revision_hash', 'revision_seq']) {
      expect(correctionDecisionSource).toContain(field + ' IS NOT NULL');
    }
    expect(correctionDecisionSource).toContain('gradebook.grade_calculation_snapshot');
    expect(correctionDecisionSource).toContain('UPDATE gradebook.grade_change_request SET request_status=decision_value');
    expect(correctionDecisionSource).not.toContain('UPDATE gradebook.assessment_result');
  });
});

const repeatSource = readFileSync(
  'infra/database/post-integration-migrations/202612070006_BASIC-37C_atomic_repeat_correction.sql',
  'utf8',
);

describe('BASIC-37C immutable repeat correction migration admission', () => {
  it('is one complete, forward-only, canonical migration', () => {
    for (const name of [
      'academics.basic_exam_component_effective_source',
      'academics.basic_exam_component_link_source_capture',
      'academics.basic_exam_component_correction_once',
      'academics.basic_exam_component_decision_source_capture',
      'academics.basic_exam_component_correction_request',
      'academics.basic_exam_component_correction_decide',
      'academics.basic_exam_component_revision_readback',
      'platform.basic_exam_component_marks',
      'platform.resolve_mobile_family_dashboard',
    ]) {
      expect(repeatSource.split('CREATE OR REPLACE FUNCTION ' + name + '(')).toHaveLength(2);
    }
    expect(repeatSource.match(/CREATE OR REPLACE FUNCTION /g)).toHaveLength(9);
    expect(repeatSource.match(/END \$capture\$;/g)).toHaveLength(2);
    for (const tag of ['effective', 'once', 'request', 'decide', 'read', 'fn', 'function']) {
      expect(repeatSource.split('END' + (tag === 'function' ? '\n' : ' ') + String.fromCharCode(36) + tag + String.fromCharCode(36) + ';')).toHaveLength(2);
    }
    expect(repeatSource.match(/INSERT INTO platform\.schema_migration/g)).toHaveLength(1);
    expect(repeatSource.trim().endsWith('ON CONFLICT(migration_id) DO NOTHING;')).toBe(true);
  });
  it('replaces the one-time guard only together with source CAS and latest-per-subject readers', () => {
    expect(repeatSource).toContain('DROP INDEX academics.basic_component_one_approved_subject;');
    expect(repeatSource).toContain('CREATE UNIQUE INDEX basic_component_one_approved_per_source');
    expect(repeatSource).toContain("source_revision_seq IS DISTINCT FROM (effective->>'sourceRevision')::integer");
    expect(repeatSource).toContain("p_payload ? 'expectedSourceHash'");
    expect(repeatSource).toContain("link.source_snapshot_id");
    expect(repeatSource).toContain('ORDER BY revision.revision_seq DESC LIMIT 1');
    expect(repeatSource).toContain("decision_value='approved' AND (");
    expect(repeatSource).toContain("'priorSourceHash',link.source_hash");
    expect(repeatSource).not.toContain('UPDATE gradebook.assessment_result');
    expect(repeatSource).not.toContain('UPDATE gradebook.grade_calculation_snapshot');
  });
});
