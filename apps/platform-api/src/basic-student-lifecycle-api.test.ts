import { describe, it, expect } from 'vitest';
import { handleBasicCashCounter, parseStudentLifecycleMutation } from './basic-cash-counter-api.js';
const id = '99300000-0000-4000-8000-000000000001';
const move = {
  action: 'move',
  studentId: id,
  rosterId: id,
  version: '2',
  reason: 'Section correction',
  targetSectionId: id,
  roll: 1,
};
const withdraw = {
  action: 'withdraw',
  studentId: id,
  rosterId: id,
  version: '2',
  reason: 'Approved departure',
};
const env = {
  APP_ENV: 'production',
  DATABASE_URL: 'postgresql://runtime.example.invalid/test',
  AUTH_SESSION_SECRET: crypto.randomUUID() + crypto.randomUUID(),
  AUTH_SESSION_REGISTRY_SOURCE: 'database',
  AUTH_PERMISSION_SOURCE: 'database',
  RUNTIME_MUTATION_SOURCE: 'database',
  AUTH_ALLOWED_WEB_ORIGINS: 'https://web.example.test',
};
describe('Basic student lifecycle HTTP boundary', () => {
  it('requires explicit scoped identifiers, versions, action and reason', () => {
    expect(parseStudentLifecycleMutation(move)).toBeDefined();
    expect(parseStudentLifecycleMutation({ ...move, action: 'promote' })).toBeDefined();
    expect(parseStudentLifecycleMutation(withdraw)).toBeDefined();
    for (const p of [
      { ...move, tenantId: id },
      { ...move, roll: 0 },
      { ...move, version: '0' },
      { ...move, reason: '' },
      { ...withdraw, roll: 1 },
      { ...withdraw, action: 'delete' },
      { ...move, targetSectionId: 'invalid' },
    ])
      expect(parseStudentLifecycleMutation(p)).toBeUndefined();
  });
  it('rejects anonymous, foreign origin and scope spoofing', async () => {
    const url = 'https://web.example.test/auth/v1/school/student-lifecycle';
    const post = (origin: string) =>
      new Request(url, {
        method: 'POST',
        headers: {
          origin,
          'content-type': 'application/json',
          'idempotency-key': 'lifecycle-test-001',
        },
        body: JSON.stringify(withdraw),
      });
    expect((await handleBasicCashCounter(new Request(url), env))?.status).toBe(401);
    expect((await handleBasicCashCounter(post('https://evil.example.test'), env))?.status).toBe(
      403,
    );
    expect((await handleBasicCashCounter(post('https://web.example.test'), env))?.status).toBe(401);
    expect((await handleBasicCashCounter(new Request(url + '?tenantId=' + id), env))?.status).toBe(
      400,
    );
  });
});
