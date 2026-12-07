import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = new URL('../', import.meta.url);
const read = (path: string): string => readFileSync(fileURLToPath(new URL(path, root)), 'utf8');
const preflight = 'infra/database/verification/school-s05-29-35-production-preflight.sql';
const streams = [
  'BASIC-29',
  'BASIC-30',
  'BASIC-31',
  'BASIC-32',
  'BASIC-33',
  'BASIC-34',
  'BASIC-35',
];

describe('S05 production schema admission: fail-closed read-only live catalog verifier', () => {
  const sql = read(preflight);

  it('is strictly read-only and never asserts production authorization', () => {
    expect(sql).toContain('BEGIN TRANSACTION READ ONLY;');
    expect(sql).toMatch(/SET LOCAL statement_timeout/);
    expect(sql).toContain('false AS production_authorized');
    expect(sql).not.toMatch(
      /^\s*(?:INSERT|UPDATE|DELETE|ALTER|CREATE|DROP|GRANT|REVOKE|TRUNCATE|CALL)\b/imu,
    );
    expect(sql).not.toContain('pg_read_file');
    expect(sql).not.toContain('COPY ');
  });

  it('pins seven exact forward-only migration receipts and rejects out-of-order or mismatched receipts', () => {
    for (const stream of streams) expect(sql).toContain("'" + stream + "'");
    expect(sql).toContain("'202612060004_BASIC-29_exam_policy_binding'");
    expect(sql).toContain("'202612070002_BASIC-35_component_correction_decision'");
    expect(sql).toContain('order_drift');
    expect(sql).toContain('wrong_receipt');
    expect(sql).toContain('BLOCKED_RECEIPT_ORDER_OR_CATALOG_DRIFT');
    expect(sql).toContain('BLOCKED_S05_NOT_APPLIED');
    expect(sql).toContain('S05_SCHEMA_COMPLETE_RELEASE_NOT_AUTHORIZED');
  });

  it('checks all nine domain tables, immutable triggers, FORCE RLS, runtime ACL and both signed functions', () => {
    for (const name of [
      'basic_exam_grading_policy_selection',
      'basic_exam_grading_policy_history',
      'basic_exam_component_assessment',
      'basic_exam_grade_course_binding',
      'basic_exam_result_release',
      'basic_exam_result_student',
      'basic_exam_result_subject',
      'basic_exam_component_correction_link',
      'basic_exam_component_correction_decision',
    ])
      expect(sql).toContain("'" + name + "'");
    expect(sql).toContain('basic_component_decision_append_only');
    expect(sql).toContain('relforcerowsecurity');
    expect(sql).toContain('fixed_search_path');
    expect(sql).toContain('public_exec');
    expect(sql).toContain('anon_exec');
    expect(sql).toContain('production_grant');
    expect(sql).toContain('platform.basic_exam_grading_policy(uuid,text,jsonb,text)');
    expect(sql).toContain('platform.basic_exam_component_marks(uuid,text,jsonb,text)');
    expect(sql).toContain('expected_signed_functions');
    expect(sql).toContain('actual_signed_functions');
  });

  it('stages an isolated 54 → 55 → 56 → 58 acceptance and denies permission/trigger drift', () => {
    const harness = read('tests/integration/verify-basic-v1-local-postgres.sh');
    expect(harness).toContain('SCHOOL_S05_PROD_PREFLIGHT_QA');
    expect(harness).toContain('verify_s05_admission_phase BLOCKED_S05_NOT_APPLIED');
    expect(harness).toContain('verify_s05_admission_phase BLOCKED_S05_PARTIAL_CHAIN');
    expect(harness).toContain(
      'verify_s05_admission_phase S05_SCHEMA_COMPLETE_RELEASE_NOT_AUTHORIZED',
    );
    expect(harness).toContain(
      'verify_s05_admission_phase S05_WITH_S06_SCHEMA_APPLIED_NOT_AUTHORIZED',
    );
    expect(harness).toContain(
      'GRANT SELECT ON academics.basic_exam_component_correction_decision TO PUBLIC',
    );
    expect(harness).toContain('GRANT EXECUTE ON FUNCTION platform.basic_exam_component_marks');
    expect(harness).toContain('DISABLE TRIGGER basic_component_decision_append_only');
    expect(harness).toContain('ENABLE TRIGGER basic_component_decision_append_only');
    const manifest = JSON.parse(read('infra/database/basic-v1-migration-manifest.json')) as {
      migrations: { stream: string; path: string }[];
    };
    expect(
      streams.map((stream) => manifest.migrations.find((m) => m.stream === stream)?.path),
    ).toEqual([
      'infra/database/post-integration-migrations/202612060004_BASIC-29_exam_policy_binding.sql',
      'infra/database/post-integration-migrations/202612060005_BASIC-30_component_grade_preview.sql',
      'infra/database/post-integration-migrations/202612060006_BASIC-31_component_marks_commands.sql',
      'infra/database/post-integration-migrations/202612060007_BASIC-32_frozen_gpa_preview.sql',
      'infra/database/post-integration-migrations/202612060008_BASIC-33_atomic_component_publication.sql',
      'infra/database/post-integration-migrations/202612070001_BASIC-34_component_correction_request.sql',
      'infra/database/post-integration-migrations/202612070002_BASIC-35_component_correction_decision.sql',
    ]);
  });
});
