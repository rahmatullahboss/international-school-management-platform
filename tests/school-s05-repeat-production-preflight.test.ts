import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = new URL('../', import.meta.url);
const read = (name: string): string => readFileSync(fileURLToPath(new URL(name, root)), 'utf8');

const verifier = read('infra/database/verification/school-s05-29-37c-production-preflight.sql');
const harness = read('tests/integration/verify-basic-v1-local-postgres.sh');
const manifest = JSON.parse(read('infra/database/basic-v1-migration-manifest.json')) as {
  migrations: Array<{ stream: string; id: string; path: string; order: number }>;
};
const chain = [
  'BASIC-29',
  'BASIC-30',
  'BASIC-31',
  'BASIC-32',
  'BASIC-33',
  'BASIC-34',
  'BASIC-35',
  'BASIC-36',
  'BASIC-37A',
  'BASIC-37B',
  'BASIC-37C',
];

describe('S05 complete 29→37C Production admission: catalog read only', () => {
  it('pins all eleven exact forward-only source receipts from the ordered manifest', () => {
    const ordered = chain.map((stream) => manifest.migrations.find((m) => m.stream === stream));
    expect(ordered.every(Boolean)).toBe(true);
    for (let i = 0; i < ordered.length; i += 1) {
      const migration = ordered[i]!;
      expect(verifier).toContain(`('${migration.id}','${migration.stream}',${i + 1})`);
      if (i) expect(migration.order).toBeGreaterThan(ordered[i - 1]!.order);
    }
    expect(verifier).toContain('out_of_order');
    expect(verifier).toContain('wrong_id');
    expect(verifier).toContain('BLOCKED_RECEIPT_ORDER_OR_CATALOG_DRIFT');
  });

  it('contains no live mutation or authorization and reports absent/partial/readiness separately', () => {
    expect(verifier).toContain('BEGIN TRANSACTION READ ONLY;');
    expect(verifier).toContain("SET LOCAL statement_timeout = '8s';");
    expect(verifier).toContain('false AS production_authorized');
    expect(verifier).toContain('BLOCKED_S05_NOT_APPLIED');
    expect(verifier).toContain('BLOCKED_S05_REVISION_CHAIN_PARTIAL');
    expect(verifier).toContain('BLOCKED_S05_REVISION_SECURITY_DRIFT');
    expect(verifier).toContain('S05_REPEAT_SCHEMA_COMPLETE_RELEASE_NOT_AUTHORIZED');
    expect(verifier).not.toMatch(
      /^\s*(?:INSERT|UPDATE|DELETE|ALTER|CREATE|DROP|GRANT|REVOKE|TRUNCATE|CALL)\b/imu,
    );
  });

  it('checks immutable source/decision provenance, private runtime grants and original unique-index removal', () => {
    expect(verifier).toContain('source_snapshot_id');
    expect(verifier).toContain('source_hash');
    expect(verifier).toContain('source_revision_seq');
    expect(verifier).toContain('pg_attribute'); // catalog only, never student scores
    expect(verifier).toContain('basic_component_one_approved_per_source');
    expect(verifier).toContain('basic_component_one_approved_subject');
    expect(verifier).toContain('aa_component_link_source_capture');
    expect(verifier).toContain('aa_component_decision_source_capture');
    expect(verifier).toContain('basic_component_decision_append_only');
    expect(verifier).toContain('private_volatile_reader');
    expect(verifier).toContain('signed_actor_private');
    expect(verifier).toContain('verified_family_private');
    expect(read('infra/database/verification/school-s05-29-35-production-preflight.sql')).toContain(
      'relforcerowsecurity',
    ); // base-chain verifier
  });

  it('runs independent isolated negative drift checks without production writes', () => {
    expect(harness).toContain('SCHOOL_S05_REPEAT_PREFLIGHT_QA');
    expect(harness).toContain('verify_s05_repeat_admission_phase BLOCKED_S05_NOT_APPLIED');
    expect(harness).toContain(
      'verify_s05_repeat_admission_phase S05_REPEAT_SCHEMA_COMPLETE_RELEASE_NOT_AUTHORIZED',
    );
    expect(harness).toContain('DISABLE TRIGGER aa_component_link_source_capture');
    expect(harness).toContain('ENABLE TRIGGER aa_component_link_source_capture');
    expect(harness).toContain(
      'GRANT EXECUTE ON FUNCTION academics.basic_exam_component_effective_source',
    );
    expect(harness).toContain(
      'REVOKE EXECUTE ON FUNCTION academics.basic_exam_component_effective_source',
    );
  });
});
