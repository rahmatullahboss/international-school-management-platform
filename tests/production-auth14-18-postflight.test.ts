import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = new URL('../', import.meta.url);
const sqlPath = new URL(
  'infra/database/verification/school-auth14-18-production-postflight.sql',
  root,
);
const runnerPath = new URL('tests/integration/verify-basic-v1-local-postgres.sh', root);
const sql = readFileSync(fileURLToPath(sqlPath), 'utf8');
const runner = readFileSync(fileURLToPath(runnerPath), 'utf8');

describe('AUTH-14–18 fail-closed production catalog postflight', () => {
  it('pins exactly five canonical migration identifiers', () => {
    const expected = [
      ['AUTH-14', '202612030006_AUTH-14_staff_login_reactivation'],
      ['AUTH-15', '202612030007_AUTH-15_school_role_creation'],
      ['AUTH-16', '202612030008_AUTH-16_staff_role_reassignment'],
      ['AUTH-17', '202612030009_AUTH-17_custom_staff_workspace'],
      ['AUTH-18', '202612030010_AUTH-18_personal_staff_permissions'],
    ];
    for (const [stream, id] of expected) {
      expect(sql).toContain(`('${stream}','${id}')`);
    }
    expect(sql).toContain('ledger.drifted');
    expect(sql).toContain('ledger.exact<>5');
    expect(sql).toContain('ledger.distinct_streams<>5');
  });

  it('is SELECT-only, and never reports production authorization', () => {
    const uncommented = sql.replace(/^\s*--.*$/gm, '');
    expect(uncommented).not.toMatch(
      /\b(?:ALTER\s+TABLE|CREATE\s+(?:TABLE|FUNCTION)|DROP\s+|DELETE\s+FROM|UPDATE\s+|INSERT\s+INTO|TRUNCATE\s+|GRANT\s+|REVOKE\s+)\b/i,
    );
    expect(sql).toContain('false AS production_authorized');
    expect(sql).toContain('NOT_APPLIED_READ_ONLY');
    expect(sql).toContain('BLOCKED_INCOMPLETE_OR_DRIFT');
    expect(sql).toContain('BLOCKED_POSTFLIGHT');
    expect(sql).toContain('POSTFLIGHT_PASS_RELEASE_NOT_AUTHORIZED');
  });

  it('requires private privileged functions and all new command types', () => {
    for (const marker of [
      'is_school_custom_staff_role(uuid,uuid)',
      'staff_function_fixed_search_path',
      'setup_function_fixed_search_path',
      'custom_staff_role_function_private_app',
      'school.basic.role.create',
      'school.basic.staff.reactivate-login',
      'school.basic.staff.assign-role',
      'school.basic.staff.personal-permission',
    ]) {
      expect(sql).toContain(marker);
    }
    expect(sql).toContain("to_regrole('anon')");
    expect(sql).toContain("to_regrole('authenticated')");
  });

  it('is enforced by the existing isolated native-auth migration runner', () => {
    expect(runner).toContain('school-auth14-18-production-postflight.sql');
    expect(runner).toContain('|POSTFLIGHT_PASS_RELEASE_NOT_AUTHORIZED|f');
    expect(runner).toContain('AUTH-14..18 isolated postflight failed');
  });
});
