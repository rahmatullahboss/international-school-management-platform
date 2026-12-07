import { describe, expect, it } from 'vitest';
import { handleBasicCashCounter, parseSchoolCalendarMutation } from './basic-cash-counter-api.js';

const url = 'https://school.example.test/auth/v1/school/instructional-calendar';
const env = {
  APP_ENV: 'production',
  DATABASE_URL: 'postgresql://invalid.example.test/database',
  AUTH_SESSION_SECRET: 's'.repeat(40),
  AUTH_SESSION_REGISTRY_SOURCE: 'database',
  AUTH_PERMISSION_SOURCE: 'database',
  RUNTIME_MUTATION_SOURCE: 'database',
  AUTH_ALLOWED_WEB_ORIGINS: 'https://school.example.test',
};
const yearId = '99300000-0000-4000-8000-000000000100';
const valid = {
  action: 'publish',
  yearId,
  weekends: [5, 6],
  holidays: [{ date: '2026-12-04', label: 'বিশেষ ছুটি' }],
  expectedVersion: 0,
};
const post = (data: unknown, headers: Record<string, string> = {}) =>
  new Request(url, {
    method: 'POST',
    headers: {
      origin: 'https://school.example.test',
      'content-type': 'application/json',
      'idempotency-key': 's06-calendar-test-0001',
      ...headers,
    },
    body: JSON.stringify(data),
  });

describe('S06 signed instructional calendar HTTP boundary', () => {
  it('accepts only exact scoped publication data', () => {
    expect(parseSchoolCalendarMutation(valid)?.payload).toEqual({
      yearId,
      weekends: [5, 6],
      holidays: [{ date: '2026-12-04', label: 'বিশেষ ছুটি' }],
      expectedVersion: 0,
    });
    expect(parseSchoolCalendarMutation({ ...valid, weekends: [] })).toBeDefined();
    expect(parseSchoolCalendarMutation({ ...valid, holidays: [] })).toBeDefined();
    const invalid = [
      { ...valid, tenantId: 'another-tenant' },
      { ...valid, campusId: 'another-campus' },
      { ...valid, yearId: 'bogus' },
      { ...valid, expectedVersion: 1 },
      { ...valid, expectedVersion: '0' },
      { ...valid, weekends: [5, 5] },
      { ...valid, weekends: [-1] },
      { ...valid, weekends: [7] },
      { ...valid, weekends: [3.5] },
      { ...valid, weekends: '5' },
      { ...valid, holidays: 'none' },
      { ...valid, holidays: [{ date: '2026-12-04', label: '' }] },
      { ...valid, holidays: [{ date: '2026-02-30', label: 'Invalid day' }] },
      { ...valid, holidays: [{ date: '2026-12-04', label: ' Bad ' }] },
      { ...valid, holidays: [{ date: '2026-12-04', label: 'bad\nlabel' }] },
      { ...valid, holidays: [{ date: '2026-12-04', label: 'A', extra: true }] },
      {
        ...valid,
        holidays: [
          { date: '2026-12-04', label: 'A' },
          { date: '2026-12-04', label: 'B' },
        ],
      },
      {
        ...valid,
        holidays: Array.from({ length: 101 }, (_, i) => ({ date: '2026-12-04', label: String(i) })),
      },
    ];
    for (const candidate of invalid) expect(parseSchoolCalendarMutation(candidate)).toBeUndefined();
  });

  it('enforces protected HTTP semantics and no forged query/headers', async () => {
    expect((await handleBasicCashCounter(new Request(url), env))?.status).toBe(401);
    expect((await handleBasicCashCounter(post(valid), env))?.status).toBe(401);
    expect(
      (await handleBasicCashCounter(new Request(url + '?yearId=' + yearId), env))?.status,
    ).toBe(400);
    expect(
      (await handleBasicCashCounter(post(valid, { origin: 'https://evil.example' }), env))?.status,
    ).toBe(403);
    expect(
      (await handleBasicCashCounter(post(valid, { 'idempotency-key': '' }), env))?.status,
    ).toBe(400);
    expect(
      (await handleBasicCashCounter(post({ ...valid, tenantId: 'forged' }), env))?.status,
    ).toBe(400);
  });

  it('fails closed for offline database, disabled mutation source or unsupported environment', async () => {
    expect(
      (await handleBasicCashCounter(new Request(url), { ...env, DATABASE_URL: '' }))?.status,
    ).toBe(503);
    expect(
      (await handleBasicCashCounter(post(valid), { ...env, RUNTIME_MUTATION_SOURCE: 'disabled' }))
        ?.status,
    ).toBe(503);
    expect(
      await handleBasicCashCounter(new Request(url), { ...env, APP_ENV: 'staging' }),
    ).toBeUndefined();
    expect(
      (await handleBasicCashCounter(new Request(url, { method: 'DELETE' }), env))?.status,
    ).toBe(405);
  });
});
