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
    expect(source).toContain('academics.basic_exam_published_result_read(p_session,exam_value');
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
    expect(source).toContain("IF p_action IN('save','detail','preview')");
    expect(source).toContain("IF p_action='approval-preview'");
    expect(source).toContain('TO app_production_runtime;');
  });
});
