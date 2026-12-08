import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = new URL('../', import.meta.url);
const read = (path: string): string => readFileSync(fileURLToPath(new URL(path, root)), 'utf8');
const path = 'infra/database/verification/school-s06-01-02-production-preflight.sql';

describe('S06 release admission: read-only fail-closed live catalog preflight', () => {
  const sql = read(path);

  it('cannot change live data, permissions, schema or authorization', () => {
    expect(sql).toMatch(/BEGIN TRANSACTION READ ONLY;/);
    expect(sql).toMatch(/SET LOCAL statement_timeout/);
    expect(sql).toMatch(/false AS production_authorized/);
    expect(sql).not.toMatch(
      /^\s*(?:INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|GRANT|REVOKE|TRUNCATE|CALL)\b/imu,
    );
    expect(sql).not.toContain('pg_read_file');
    expect(sql).not.toContain('COPY ');
  });

  it('requires all seven exact ordered S05 receipts before S06 and checks the 54→56→57→58 runtime boundary', () => {
    for (const stream of [
      'BASIC-29',
      'BASIC-30',
      'BASIC-31',
      'BASIC-32',
      'BASIC-33',
      'BASIC-34',
      'BASIC-35',
    ])
      expect(sql).toContain("'" + stream + "'");
    expect(sql).toContain("'202612070001_S06-01_school_instructional_calendar'");
    expect(sql).toContain("'202612070002_S06-02_calendar_amendments'");
    expect(sql).toContain('signed_runtime_count=56');
    expect(sql).toContain('signed_runtime_count=57');
    expect(sql).toContain('signed_runtime_count=58');
    expect(sql).toContain('BLOCKED_S05_INCOMPLETE');
  });

  it('rejects partial catalog, unauthorized direct table access and public privilege drift', () => {
    expect(sql).toContain('BLOCKED_PARTIAL_APPLY_OR_CATALOG_DRIFT');
    expect(sql).toContain('BLOCKED_RUNTIME_FUNCTION_DRIFT');
    expect(sql).toContain('original_force_rls');
    expect(sql).toContain('revision_force_rls');
    expect(sql).toContain('revision_days_force_rls');
    expect(sql).toContain('immutable_calendar_revision');
    expect(sql).toContain('immutable_calendar_revision_day');
    expect(sql).toContain('publish_public_exec');
    expect(sql).toContain('amend_public_exec');
    expect(sql).toContain('publish_fixed_search_path');
    expect(sql).toContain('amend_fixed_search_path');
    expect(sql).toContain('revision_direct_read');
    expect(sql).toContain('revision_days_direct_read');
  });

  it('reports aggregate existing-year/campus/timezone eligibility without turning it into release authorization', () => {
    expect(sql).toContain('campus_source AS');
    expect(sql).toContain('year_source AS');
    expect(sql).toContain('source_invalid_year_spans');
    expect(sql).toContain('source_non_single_campus_years');
    expect(sql).toContain('source_missing_timezone_years');
    expect(sql).toContain('source_years_with_calendar');
    expect(sql).toContain('source_publishable_years');
    expect(sql).toContain('initial_publish_source_eligible');
    expect(sql).toContain('BETWEEN 1 AND 731');
    expect(sql).toContain('coalesce(c.campus_count,0)<>1');
    expect(sql).toContain("y.publication_state='published'");
    expect(sql).toContain('false AS production_authorized');
    expect(sql).not.toContain('SELECT y.tenant_id');
    expect(sql).not.toContain('SELECT y.academic_year_id');
    // An existing calendar means amendment/readback, not a second publication.
    expect(sql).toContain('existing.academic_year_id=y.academic_year_id');
  });

  it('rehearses four release states and explicit hostile PUBLIC ACL drift in isolated PG18 only', () => {
    const harness = read('tests/integration/verify-basic-v1-local-postgres.sh');
    expect(harness).toContain('SCHOOL_S06_PROD_PREFLIGHT_QA');
    expect(harness).toContain('SCHOOL_S06_SOURCE_COMPAT_QA');
    expect(harness).toContain('S06 isolated year-source eligible=');
    expect(harness).toContain('SCHOOL_S06_CANDIDATE');
    expect(harness).toContain('SCHOOL_S06_AMENDMENT_CANDIDATE');
    expect(harness).toContain('verify_s06_admission_phase BLOCKED_S05_INCOMPLETE');
    expect(harness).toContain(
      'verify_s06_admission_phase S06_01_SCHEMA_ELIGIBLE_RELEASE_NOT_AUTHORIZED',
    );
    expect(harness).toContain(
      'verify_s06_admission_phase S06_02_SCHEMA_ELIGIBLE_RELEASE_NOT_AUTHORIZED',
    );
    expect(harness).toContain('verify_s06_admission_phase S06_02_APPLIED_NEEDS_LIVE_POSTFLIGHT');
    expect(harness).toContain('verify_s06_admission_phase BLOCKED_PARTIAL_APPLY_OR_CATALOG_DRIFT');
    expect(harness).toContain('GRANT EXECUTE ON FUNCTION platform.basic_school_calendar_amendment');
    expect(harness).toContain(
      'REVOKE EXECUTE ON FUNCTION platform.basic_school_calendar_amendment',
    );
    const manifest = JSON.parse(read('infra/database/basic-v1-migration-manifest.json')) as {
      migrations: { stream: string }[];
    };
    expect(manifest.migrations.some((m) => m.stream.startsWith('S06-'))).toBe(false);
  });
});
