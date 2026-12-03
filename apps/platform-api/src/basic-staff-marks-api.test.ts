import { describe, it, expect } from 'vitest';
import {
  handleBasicCashCounter,
  parseBasicStaffMutation,
  parseExamMarksMutation,
} from './basic-cash-counter-api.js';
const id = '99300000-0000-4000-8000-000000000001';
const staff = {
  action: 'create',
  number: 'TEST-1',
  name: 'Test Staff',
  email: 'staff@example.test',
  joinedOn: '2026-12-02',
};
const marks = {
  action: 'save',
  examId: id,
  subjectId: id,
  version: 1,
  lines: [{ studentId: id, state: 'scored', score: '75.50' }],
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
describe('Staff and exam marks HTTP boundaries', () => {
  it('requires exact fields, explicit absence and bounded decimal marks', () => {
    expect(parseBasicStaffMutation(staff)).toBeDefined();
    const change = {
      action: 'update',
      staffId: id,
      version: 2,
      name: 'Corrected Staff',
      email: 'staff@example.test',
      status: 'suspended',
      reason: 'Approved leave',
    };
    expect(parseBasicStaffMutation(change)).toBeDefined();
    for (const p of [
      { ...change, accountId: id },
      { ...change, version: 0 },
      { ...change, status: 'admin' },
      { ...change, reason: '' },
      { ...change, tenantId: id },
    ])
      expect(parseBasicStaffMutation(p)).toBeUndefined();
    expect(parseBasicStaffMutation({ ...staff, tenantId: id })).toBeUndefined();
    expect(
      parseBasicStaffMutation({ action: 'link', staffId: id, accountId: id, role: 'admin' }),
    ).toBeUndefined();
    expect(parseExamMarksMutation(marks)).toBeDefined();
    expect(
      parseExamMarksMutation({
        ...marks,
        lines: [{ studentId: id, state: 'absent', score: null }],
      }),
    ).toBeDefined();
    for (const p of [
      { ...marks, tenantId: id },
      { ...marks, lines: [...marks.lines, ...marks.lines] },
      { ...marks, lines: [{ studentId: id, state: 'absent', score: '0' }] },
      { ...marks, lines: [{ studentId: id, state: 'scored', score: '-1' }] },
      { action: 'finalize', examId: id },
    ])
      expect(parseExamMarksMutation(p)).toBeUndefined();
    expect(parseExamMarksMutation({ action: 'finalize', examId: id, version: 2 })).toBeDefined();
  });
  it.each([
    ['school/staff', staff],
    ['academics/marks', marks],
  ] as const)('rejects anonymous and untrusted origin for %s', async (path, payload) => {
    const url = 'https://web.example.test/auth/v1/' + path;
    const post = (origin: string) =>
      new Request(url, {
        method: 'POST',
        headers: {
          origin,
          'content-type': 'application/json',
          'idempotency-key': 'boundary-test-001',
        },
        body: JSON.stringify(payload),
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
