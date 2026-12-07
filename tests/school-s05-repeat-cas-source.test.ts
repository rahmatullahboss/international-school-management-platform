import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(
  'infra/database/post-integration-migrations/202612070006_BASIC-37C_atomic_repeat_correction.sql',
  'utf8',
);

describe('S05 BASIC-37C atomic repeated correction migration integrity', () => {
  it('keeps exactly one canonical definition of every protected function and receipt', () => {
    const names = [
      'academics.basic_exam_component_link_source_capture',
      'academics.basic_exam_component_correction_once',
      'academics.basic_exam_component_decision_source_capture',
      'academics.basic_exam_component_effective_source',
      'academics.basic_exam_component_correction_request',
      'academics.basic_exam_component_correction_decide',
      'academics.basic_exam_component_revision_readback',
      'platform.basic_exam_component_marks',
      'platform.resolve_mobile_family_dashboard',
    ];
    for (const name of names) {
      const matches = [...sql.matchAll(/CREATE OR REPLACE FUNCTION\s+([\w.]+)\s*\(/gu)].filter(
        (x) => x[1] === name,
      );
      expect(matches, name).toHaveLength(1);
    }
    expect(sql.match(/INSERT INTO platform\.schema_migration\(/gu)).toHaveLength(1);
    expect(sql.trim().endsWith('ON CONFLICT(migration_id) DO NOTHING;')).toBe(true);
    for (const tag of [
      'capture',
      'once',
      'effective',
      'request',
      'decide',
      'read',
      'fn',
      'function',
    ]) {
      const marks = sql.match(new RegExp('\\$' + tag + '\\$', 'gu')) ?? [];
      expect(marks.length, tag).toBeGreaterThan(0);
      expect(marks.length % 2, tag).toBe(0);
    }
  });

  it('enforces a serialized effective-source SHA CAS and immutable prior evidence', () => {
    expect(sql).toContain('DROP INDEX academics.basic_component_one_approved_subject');
    expect(sql).toContain('CREATE UNIQUE INDEX basic_component_one_approved_per_source');
    expect(sql).toContain('source_snapshot_id');
    expect(sql).toContain('source_revision_seq');
    expect(sql).toContain("p_payload ? 'expectedSourceHash'");
    expect(sql).toContain('source_seq>0 AND NOT(p_payload ?');
    expect(sql).toContain('link.source_hash IS DISTINCT FROM effective_source');
    expect(sql).toContain('FOR UPDATE');
    expect(sql).toContain("source->>'sourceRevision'");
    expect(sql).toContain('link.source_snapshot_id');
    expect(sql).toContain("'priorSourceHash',link.source_hash");
    expect(sql).toContain("'originalSnapshotId',orig.snapshot_id");
    expect(sql).not.toContain('UPDATE gradebook.assessment_result');
    expect(sql).not.toContain('DELETE FROM gradebook.grade_calculation_snapshot');
  });

  it('uses the latest approved subject revision without duplicate marksheet rows', () => {
    expect(sql).toContain('ORDER BY latest_revision.revision_seq DESC LIMIT 1');
    expect(sql).toContain('ORDER BY latest.revision_seq DESC LIMIT 1');
    expect(sql).toContain('ORDER BY latest_subject.revision_seq DESC LIMIT 1');
    expect(sql).toContain('source_revision_seq');
    expect(sql).toContain("'sourceRevision',link.source_revision_seq");
    expect(sql).toContain("'expectedSourceHash',result->>'sourceHash'");
    expect(sql).toContain('VOLATILE SECURITY INVOKER');
    expect(sql).toContain('clock_timestamp()');
  });
});
