import { describe, expect, it } from 'vitest';
import { handleBasicCashCounter, parseBasicSchoolSetupMutation } from './basic-cash-counter-api.js';
const id = '99300000-0000-4000-8000-000000000015';
const url = 'https://web.example.test/auth/v1/school/setup';
const env = {
  APP_ENV: 'production',
  DATABASE_URL: 'postgresql://runtime.example.invalid/test',
  AUTH_SESSION_SECRET: 'x'.repeat(40),
  AUTH_SESSION_REGISTRY_SOURCE: 'database',
  AUTH_PERMISSION_SOURCE: 'database',
  RUNTIME_MUTATION_SOURCE: 'database',
  AUTH_ALLOWED_WEB_ORIGINS: 'https://web.example.test',
};
const year = {
  action: 'year',
  code: 'QA2026',
  name: 'শিক্ষাবর্ষ',
  startsOn: '2026-01-01',
  endsOn: '2026-12-31',
};
const permission = {
  action: 'permission',
  roleId: id,
  permission: 'attendance.take',
  enabled: true,
  expectedEnabled: false,
};
const program = {
  action: 'program',
  code: 'SEC',
  name: 'মাধ্যমিক',
  curriculumId: id,
  grades: ['6', '7'],
};
const post = (body: unknown, origin = 'https://web.example.test') =>
  new Request(url, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', 'idempotency-key': 'setup-test-001' },
    body: JSON.stringify(body),
  });
describe('Governed basic school setup HTTP boundary', () => {
  it('accepts strict canonical setup commands and denies authority spoofing', () => {
    for (const body of [
      year,
      permission,
      program,
      {
        action: 'section',
        code: '6A',
        name: 'ষষ্ঠ ক',
        courseId: id,
        termId: id,
        programId: id,
        gradeId: id,
        capacity: 40,
      },
      { action: 'policy-select', policyId: id },
    ])
      expect(parseBasicSchoolSetupMutation(body)).toBeDefined();
    for (const body of [
      { ...year, tenantId: id },
      { ...year, endsOn: '2025-01-01' },
      { ...program, grades: ['6', ' 6 '] },
      { ...permission, expectedEnabled: 'false' },
      { ...permission, accountId: id },
      { action: 'teacher', sectionId: id, staffId: id, startsOn: '2026-12-02', role: 'admin' },
    ])
      expect(parseBasicSchoolSetupMutation(body)).toBeUndefined();
  });
  it('accepts only canonical custom role keys and approved presets', () => {
    const role = {
      action: 'role-create',
      code: 'custom-principal',
      name: 'Principal',
      preset: 'principal',
    };
    for (const preset of ['blank', 'principal', 'manager', 'hr']) {
      expect(parseBasicSchoolSetupMutation({ ...role, preset })).toBeDefined();
    }
    for (const body of [
      { ...role, code: 'admin' },
      { ...role, preset: 'admin' },
      { ...role, tenantId: id },
      { ...role, permissions: ['school.basic.roles.manage'] },
      { ...role, name: '' },
    ]) {
      expect(parseBasicSchoolSetupMutation(body)).toBeUndefined();
    }
  });
  it('requires signed DB session, configured writes and trusted origin', async () => {
    expect((await handleBasicCashCounter(new Request(url), env))?.status).toBe(401);
    expect((await handleBasicCashCounter(new Request(url + '?tenantId=' + id), env))?.status).toBe(
      400,
    );
    expect((await handleBasicCashCounter(post(year), env))?.status).toBe(401);
    expect(
      (await handleBasicCashCounter(post(year, 'https://evil.example.test'), env))?.status,
    ).toBe(403);
    expect((await handleBasicCashCounter(post({ ...year, campusId: id }), env))?.status).toBe(400);
    expect(
      (await handleBasicCashCounter(post(year), { ...env, RUNTIME_MUTATION_SOURCE: 'memory' }))
        ?.status,
    ).toBe(503);
  });
});
