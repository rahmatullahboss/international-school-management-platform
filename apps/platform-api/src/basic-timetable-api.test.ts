import { describe, it, expect } from 'vitest';
import { handleBasicCashCounter, parseBasicTimetableMutation } from './basic-cash-counter-api.js';
const id = '99300000-0000-4000-8000-000000000001';
const line = {
  sectionId: id,
  courseId: id,
  teacherId: id,
  weekday: 3,
  startsAt: '09:00',
  endsAt: '10:00',
};
const payload = {
  action: 'publish',
  termId: id,
  name: 'QA Routine',
  startsOn: '2026-12-02',
  endsOn: '2026-12-08',
  lines: [line],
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
describe('Basic timetable HTTP boundary', () => {
  it('validates bounded time and scope fields without allowing authority spoofing', () => {
    expect(parseBasicTimetableMutation(payload)).toBeDefined();
    for (const p of [
      { ...payload, campusId: id },
      { ...payload, endsOn: '2026-12-01' },
      { ...payload, lines: [] },
      { ...payload, lines: [{ ...line, weekday: 7 }] },
      { ...payload, lines: [{ ...line, startsAt: '25:00' }] },
      { ...payload, lines: [{ ...line, endsAt: '08:00' }] },
      { ...payload, lines: [{ ...line, tenantId: id }] },
    ])
      expect(parseBasicTimetableMutation(p)).toBeUndefined();
  });
  it('rejects anonymous, origin spoof and arbitrary scope query', async () => {
    const url = 'https://web.example.test/auth/v1/academics/timetable';
    const post = (origin: string) =>
      new Request(url, {
        method: 'POST',
        headers: {
          origin,
          'content-type': 'application/json',
          'idempotency-key': 'timetable-test-001',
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
