import { describe, expect, it } from 'vitest';
import {
  handleBasicCashCounter,
  parseSchoolCalendarAmendmentMutation,
} from './basic-cash-counter-api.js';

const url = 'https://school.example.test/auth/v1/school/calendar-amendment';
const yearId = '99300000-0000-4000-8000-000000000100';
const valid = {
  action: 'amend',
  yearId,
  weekends: [0, 5],
  holidays: [{ date: '2028-02-29', label: 'বার্ষিক বিরতি' }],
  expectedVersion: 1,
  reason: 'Controlled academic calendar correction',
};
const env = {
  APP_ENV: 'production',
  DATABASE_URL: 'postgresql://invalid.example.test/test',
  AUTH_SESSION_SECRET: 's'.repeat(40),
  AUTH_SESSION_REGISTRY_SOURCE: 'database',
  AUTH_PERMISSION_SOURCE: 'database',
  RUNTIME_MUTATION_SOURCE: 'database',
  AUTH_ALLOWED_WEB_ORIGINS: 'https://school.example.test',
};
const post = (body: unknown, origin = 'https://school.example.test') =>
  new Request(url, {
    method: 'POST',
    headers: {
      origin,
      'content-type': 'application/json',
      'idempotency-key': 's06-02-amendment-0001',
    },
    body: JSON.stringify(body),
  });

describe('S06-02 signed immutable calendar revision API boundary', () => {
  it('accepts only scoped versioned commands, exact payload fields and bounded reasons', () => {
    expect(parseSchoolCalendarAmendmentMutation(valid)).toEqual({
      action: 'amend',
      payload: {
        yearId,
        weekends: [0, 5],
        holidays: [{ date: '2028-02-29', label: 'বার্ষিক বিরতি' }],
        expectedVersion: 1,
        reason: 'Controlled academic calendar correction',
      },
    });
    for (const bad of [
      { ...valid, tenantId: yearId },
      { ...valid, campusId: yearId },
      { ...valid, action: 'publish' },
      { ...valid, yearId: 'wrong' },
      { ...valid, expectedVersion: 0 },
      { ...valid, expectedVersion: 1.5 },
      { ...valid, expectedVersion: '1' },
      { ...valid, reason: 'short' },
      { ...valid, reason: ' bad reason ' },
      { ...valid, reason: 'line\nreason' },
      { ...valid, weekends: [5, 5] },
      { ...valid, weekends: [8] },
      { ...valid, holidays: [{ date: '2028-02-30', label: 'Impossible' }] },
      {
        ...valid,
        holidays: [
          { date: '2028-02-29', label: 'A' },
          { date: '2028-02-29', label: 'B' },
        ],
      },
    ])
      expect(parseSchoolCalendarAmendmentMutation(bad)).toBeUndefined();
  });
  it('rejects anonymous access, wrong origin, forged query and unsupported environment', async () => {
    expect((await handleBasicCashCounter(new Request(url), env))?.status).toBe(400);
    expect(
      (await handleBasicCashCounter(new Request(url + '?yearId=' + yearId), env))?.status,
    ).toBe(401);
    expect(
      (
        await handleBasicCashCounter(
          new Request(url + '?yearId=' + yearId + '&tenantId=' + yearId),
          env,
        )
      )?.status,
    ).toBe(400);
    expect((await handleBasicCashCounter(post(valid), env))?.status).toBe(401);
    expect((await handleBasicCashCounter(post({ ...valid, campusId: yearId }), env))?.status).toBe(
      400,
    );
    expect(
      (await handleBasicCashCounter(post(valid, 'https://evil.example.test'), env))?.status,
    ).toBe(403);
    expect(
      (await handleBasicCashCounter(post(valid), { ...env, RUNTIME_MUTATION_SOURCE: 'disabled' }))
        ?.status,
    ).toBe(503);
    expect(
      await handleBasicCashCounter(new Request(url), { ...env, APP_ENV: 'staging' }),
    ).toBeUndefined();
  });
});
