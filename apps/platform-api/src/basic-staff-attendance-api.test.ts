import { describe, it, expect } from 'vitest';
import { handleBasicCashCounter, parseStaffAttendanceMutation } from './basic-cash-counter-api.js';
const id = '99300000-0000-4000-8000-000000000019';
const line = { staffId: id, status: 'present', minutes: 420, version: '0', note: '' };
const save = { action: 'save', date: '2026-12-02', lines: [line] };
const env = {
  APP_ENV: 'production',
  DATABASE_URL: 'postgresql://runtime.example.invalid/test',
  AUTH_SESSION_SECRET: crypto.randomUUID() + crypto.randomUUID(),
  AUTH_SESSION_REGISTRY_SOURCE: 'database',
  AUTH_PERMISSION_SOURCE: 'database',
  RUNTIME_MUTATION_SOURCE: 'database',
  AUTH_ALLOWED_WEB_ORIGINS: 'https://web.example.test',
};
describe('Basic staff attendance API', () => {
  it('requires explicit unique staff rows and valid status, minutes and correction reason', () => {
    expect(parseStaffAttendanceMutation(save)).toBeDefined();
    expect(
      parseStaffAttendanceMutation({
        ...save,
        action: 'correct',
        lines: [{ ...line, version: '1', note: 'Verified correction' }],
      }),
    ).toBeDefined();
    for (const p of [
      { ...save, lines: [line, line] },
      { ...save, lines: [{ ...line, status: 'leave' }] },
      { ...save, lines: [{ ...line, minutes: 1441 }] },
      { ...save, lines: [{ ...line, version: 0 }] },
      { ...save, lines: [{ ...line, tenantId: id }] },
      { ...save, action: 'correct' },
      { ...save, action: 'delete' },
      { ...save, campusId: id },
    ])
      expect(parseStaffAttendanceMutation(p)).toBeUndefined();
  });
  it('denies anonymous and foreign origin or scope spoofing', async () => {
    const url = 'https://web.example.test/auth/v1/school/staff-attendance';
    const post = (origin: string) =>
      new Request(url, {
        method: 'POST',
        headers: {
          origin,
          'content-type': 'application/json',
          'idempotency-key': 'staff-att-test-001',
        },
        body: JSON.stringify(save),
      });
    expect((await handleBasicCashCounter(new Request(url), env))?.status).toBe(401);
    expect((await handleBasicCashCounter(post('https://evil.example.test'), env))?.status).toBe(
      403,
    );
    expect((await handleBasicCashCounter(post('https://web.example.test'), env))?.status).toBe(401);
    expect((await handleBasicCashCounter(new Request(url + '?tenantId=' + id), env))?.status).toBe(
      400,
    );
    expect((await handleBasicCashCounter(new Request(url + '?month=2026-13'), env))?.status).toBe(
      400,
    );
  });
});
