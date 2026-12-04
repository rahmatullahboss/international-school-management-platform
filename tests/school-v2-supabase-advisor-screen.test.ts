import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(
  fileURLToPath(
    new URL(
      '../infra/database/verification/school-v2-supabase-advisor-security-screen.sql',
      import.meta.url,
    ),
  ),
  'utf8',
);

describe('School Management V2 advisor findings: safe read-only independent security screen', () => {
  it('is strictly SELECT-only and never fabricates production authorization', () => {
    const withoutComments = sql.replace(/^\s*--.*$/gmu, '');
    expect(withoutComments).not.toMatch(
      /\b(?:CREATE\s+(?:TABLE|FUNCTION|ROLE|POLICY)|ALTER\s+|DROP\s+|GRANT\s+|REVOKE\s+|INSERT\s+INTO|UPDATE\s+|DELETE\s+FROM|TRUNCATE\s+)\b/iu,
    );
    expect(sql).toContain('false AS production_authorized');
    expect(sql).toContain('CATALOG_SCREEN_PASS_INDEPENDENT_SECURITY_APPROVAL_PENDING');
    expect(sql).toContain('BLOCKED_CATALOG_SECURITY_REVIEW');
  });

  it('covers all three no-policy attendance device tables under FORCE RLS', () => {
    for (const table of ['basic_device', 'basic_device_enrollment', 'basic_device_punch']) {
      expect(sql).toContain(table);
    }
    expect(sql).toContain('relrowsecurity');
    expect(sql).toContain('relforcerowsecurity');
    expect(sql).toContain('policy_count');
    expect(sql).toContain('direct_privilege_relations=0');
  });

  it('checks real named roles and table access rather than trusting role absence', () => {
    for (const role of ['anon', 'authenticated', 'app_production_runtime']) {
      expect(sql).toContain(`to_regrole('${role}')`);
    }
    expect(sql).toContain('expected_roles_present');
    expect(sql).toContain('has_table_privilege');
    expect(sql).toContain("'SELECT,INSERT,UPDATE,DELETE'");
  });

  it('separates SECURITY DEFINER search-path exposure from ordinary invoker warnings', () => {
    expect(sql).toContain('p.prosecdef');
    expect(sql).toContain("setting LIKE 'search_path=%'");
    expect(sql).toContain('unfixed_security_definers=0');
    expect(sql).toContain('all_security_definers_fixed');
  });

  it('checks privileged functions mentioning device tables and blocks public/app EXECUTE', () => {
    expect(sql).toContain("pg_get_functiondef(p.oid) ILIKE '%attendance.basic_device%'");
    expect(sql).toContain("p.prokind IN ('f','p')");
    expect(sql).toContain('device_indirect_execution_denied');
    expect(sql).toContain('f.public_or_runtime_executable=0');
    expect(sql).toContain('f.unfixed_privileged=0');
    expect(sql).toContain('device_functions_executable_to_web_or_app');
    expect(sql).toContain('device_function_names');
  });

  it('reports extension location but does not claim extensions or advisor findings are cleared', () => {
    expect(sql).toContain('extensions_installed_in_public');
    expect(sql).toContain("n.nspname='public'");
    expect(sql).toContain("acl.grantee=0 AND acl.privilege_type='CREATE'");
    expect(sql).toContain("has_schema_privilege(r.anon,n.oid,'CREATE')");
    expect(sql).toContain('6 AS catalog_checks_total');
  });
});
