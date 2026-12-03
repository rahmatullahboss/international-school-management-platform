import { describe, expect, it } from 'vitest';
import { handleBasicCashCounter, parseDailyAttendanceMutation } from './basic-cash-counter-api.js';
const id = '99000000-0000-4000-8000-000000000008';
const url = 'https://web.example.test/auth/v1/attendance/daily';
const env = {
  APP_ENV: 'production',
  DATABASE_URL: 'postgresql://runtime.example.invalid/test',
  AUTH_SESSION_SECRET: 'x'.repeat(40),
  AUTH_SESSION_REGISTRY_SOURCE: 'database',
  AUTH_PERMISSION_SOURCE: 'database',
  RUNTIME_MUTATION_SOURCE: 'database',
  AUTH_ALLOWED_WEB_ORIGINS: 'https://web.example.test',
};
const save = {
  action: 'save',
  sectionId: id,
  date: '2026-12-02',
  version: 0,
  lines: [{ studentId: id, mark: 'present' }],
};
const post = (body: unknown, origin = 'https://web.example.test') =>
  new Request(url, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', 'idempotency-key': 'daily-test-001' },
    body: JSON.stringify(body),
  });
describe('canonical daily attendance HTTP boundary', () => {
  it('checks bounded full snapshots, duplicate student IDs and strictly scoped correction', () => {
    expect(parseDailyAttendanceMutation(save)).toBeDefined();
    expect(parseDailyAttendanceMutation({ ...save, action: 'submit' })).toBeDefined();
    for (const invalid of [
      { ...save, tenantId: id },
      { ...save, version: -1 },
      { ...save, lines: [...save.lines, ...save.lines] },
      { ...save, lines: [{ studentId: id, mark: 'unknown' }] },
      { ...save, lines: Array.from({ length: 501 }, () => save.lines[0]) },
    ])
      expect(parseDailyAttendanceMutation(invalid)).toBeUndefined();
    expect(
      parseDailyAttendanceMutation({
        action: 'correct-request',
        sectionId: id,
        date: save.date,
        studentId: id,
        mark: 'excused',
        version: 1,
        reason: 'Approved leave',
      }),
    ).toBeDefined();
    expect(
      parseDailyAttendanceMutation({
        action: 'correct-approve',
        sectionId: id,
        date: save.date,
        requestId: id,
        approvedBy: id,
      }),
    ).toBeUndefined();
  });
  it('reuses signed browser authentication and rejects wrong origin or fake scope', async () => {
    expect((await handleBasicCashCounter(new Request(url), env))?.status).toBe(401);
    expect(
      (
        await handleBasicCashCounter(
          new Request(url + '?view=register&sectionId=' + id + '&date=2026-12-02'),
          env,
        )
      )?.status,
    ).toBe(401);
    expect(
      (
        await handleBasicCashCounter(
          new Request(url + '?view=monthly&sectionId=' + id + '&month=2026-13'),
          env,
        )
      )?.status,
    ).toBe(400);
    expect((await handleBasicCashCounter(post(save), env))?.status).toBe(401);
    expect(
      (await handleBasicCashCounter(post(save, 'https://bad.example.test'), env))?.status,
    ).toBe(403);
    expect((await handleBasicCashCounter(post({ ...save, campusId: id }), env))?.status).toBe(400);
    expect(
      (await handleBasicCashCounter(post(save), { ...env, RUNTIME_MUTATION_SOURCE: 'memory' }))
        ?.status,
    ).toBe(503);
  });
});
