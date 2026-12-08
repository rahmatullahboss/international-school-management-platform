import { describe, expect, it } from 'vitest';
import { handleBasicCashCounter, parseFeeDemandMutation } from './basic-cash-counter-api.js';
const id = '97000000-0000-4000-8000-000000000010';
const env = {
  APP_ENV: 'production',
  DATABASE_URL: 'postgresql://runtime.example.invalid/test',
  AUTH_SESSION_SECRET: 'x'.repeat(40),
  AUTH_SESSION_REGISTRY_SOURCE: 'database',
  AUTH_PERMISSION_SOURCE: 'database',
  RUNTIME_MUTATION_SOURCE: 'database',
  AUTH_ALLOWED_WEB_ORIGINS: 'https://web.example.test',
};
const url = 'https://web.example.test/auth/v1/finance/fee-demands';
const generate = { action: 'fee-generate', scheduleId: id, month: '2026-12' };
const post = (body: unknown, origin = 'https://web.example.test') =>
  new Request(url, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', 'idempotency-key': 'fee-test-0001' },
    body: JSON.stringify(body),
  });
describe('Basic fee demands HTTP boundary', () => {
  it('validates exact fields for fee setup, generation and approval', () => {
    expect(
      parseFeeDemandMutation({
        action: 'fee-item',
        code: 'TUITION',
        name: 'Monthly tuition',
        amountMinor: '100000',
        incomeAccountId: id,
      }),
    ).toBeDefined();
    expect(
      parseFeeDemandMutation({
        action: 'fee-schedule',
        feeItemId: id,
        sectionId: id,
        frequency: 'monthly',
        startsOn: '2026-12-01',
        endsOn: null,
        dueDays: 10,
      }),
    ).toBeDefined();
    expect(parseFeeDemandMutation(generate)).toBeDefined();
    const opening = {
      action: 'fee-opening',
      scheduleId: id,
      studentId: id,
      month: '2026-11',
      originalDueDate: '2026-11-30',
      reference: 'Reviewed row 01',
      amountMinor: '25000',
    };
    expect(parseFeeDemandMutation(opening)).toBeDefined();
    expect(parseFeeDemandMutation({ ...opening, amountMinor: '0' })).toBeUndefined();
    expect(parseFeeDemandMutation({ ...opening, approvedBy: id })).toBeUndefined();
    expect(parseFeeDemandMutation({ ...generate, studentId: id })).toBeDefined();
    expect(parseFeeDemandMutation({ action: 'fee-post', invoiceId: id })).toBeDefined();
    for (const invalid of [
      { ...generate, tenantId: id },
      { ...generate, month: '2026-13' },
      { ...generate, studentId: 'bad' },
      { action: 'fee-post', invoiceId: id, postedBy: id },
      { action: 'collect', invoiceId: id },
    ])
      expect(parseFeeDemandMutation(invalid)).toBeUndefined();
  });
  it('keeps draft-only S07 cadence options out of signed invoice-generating writes', () => {
    const schedule = {
      action: 'fee-schedule',
      feeItemId: id,
      sectionId: id,
      startsOn: '2026-12-01',
      endsOn: '2027-12-31',
      dueDays: 10,
    };
    for (const frequency of ['monthly', 'one-time'])
      expect(parseFeeDemandMutation({ ...schedule, frequency })).toBeDefined();
    for (const frequency of ['weekly', 'quarterly', 'termly', 'annually'])
      expect(parseFeeDemandMutation({ ...schedule, frequency })).toBeUndefined();
    for (const invalid of [
      { ...schedule, frequency: 'monthly', tenantId: id },
      { ...schedule, frequency: 'annually', expectedVersion: 0 },
    ])
      expect(parseFeeDemandMutation(invalid)).toBeUndefined();
  });

  it('validates candidate S07 schedule and occurrence fields only with trusted verification', () => {
    const candidate = { s07Verified: true } as const;
    const baseSchedule = {
      action: 'fee-schedule',
      feeItemId: id,
      sectionId: id,
      frequency: 'weekly',
      startsOn: '2028-02-29',
      endsOn: null,
      dueDays: 5,
    };
    for (const frequency of ['weekly', 'quarterly', 'annually']) {
      expect(parseFeeDemandMutation({ ...baseSchedule, frequency }, candidate)).toBeDefined();
      expect(parseFeeDemandMutation({ ...baseSchedule, frequency })).toBeUndefined();
    }
    for (const frequency of ['termly', 'daily', 'yearly']) {
      expect(parseFeeDemandMutation({ ...baseSchedule, frequency }, candidate)).toBeUndefined();
    }
    const occurrence = { action: 'fee-generate', scheduleId: id, occurrenceOn: '2028-02-29' };
    expect(parseFeeDemandMutation(occurrence, candidate)?.payload).toEqual({
      scheduleId: id,
      occurrenceOn: '2028-02-29',
    });
    expect(parseFeeDemandMutation({ ...occurrence, studentId: id }, candidate)).toBeDefined();
    for (const invalid of [
      occurrence,
      { ...occurrence, occurrenceOn: '2027-02-29' },
      { ...occurrence, occurrenceOn: '2028-02-30' },
      { ...occurrence, occurrenceOn: '0000-01-01' },
      { ...occurrence, occurrenceOn: 20280229 },
      { ...occurrence, month: '2028-02' },
      { ...occurrence, amountMinor: '1' },
      { ...occurrence, dueDays: 1 },
      { ...occurrence, feeItemId: id },
      { ...occurrence, studentId: 'bad' },
      { ...occurrence, tenantId: id },
      { ...generate, occurrenceOn: '2028-02-29' },
    ]) {
      expect(parseFeeDemandMutation(invalid)).toBeUndefined();
      if (invalid !== occurrence)
        expect(parseFeeDemandMutation(invalid, candidate)).toBeUndefined();
    }
    // No environment variable, request body or user-supplied field can
    // opt the deployed HTTP route into the isolated SQL candidate.
    expect(parseFeeDemandMutation({ ...occurrence, s07Verified: true }, candidate)).toBeUndefined();
  });

  it('keeps actual POST advanced cadence closed while candidate payload parsing is verified', async () => {
    const advancedSchedule = {
      action: 'fee-schedule',
      feeItemId: id,
      sectionId: id,
      frequency: 'quarterly',
      startsOn: '2028-02-29',
      endsOn: null,
      dueDays: 5,
    };
    const advancedGenerate = { action: 'fee-generate', scheduleId: id, occurrenceOn: '2028-02-29' };
    const untrustedFlag = { ...env, S07_RECURRING_FEES_ENABLED: 'true' };
    for (const request of [advancedSchedule, advancedGenerate]) {
      expect((await handleBasicCashCounter(post(request), env))?.status).toBe(400);
      expect((await handleBasicCashCounter(post(request), untrustedFlag))?.status).toBe(400);
    }
  });

  it('rejects coerced frequencies, non-Gregorian dates and reversed fee periods', () => {
    const schedule = {
      action: 'fee-schedule',
      feeItemId: id,
      sectionId: id,
      frequency: 'monthly',
      startsOn: '2028-02-29',
      endsOn: '2028-02-29',
      dueDays: 0,
    };
    expect(parseFeeDemandMutation(schedule)).toBeDefined();
    expect(parseFeeDemandMutation({ ...schedule, endsOn: null })).toBeDefined();
    for (const invalid of [
      { ...schedule, frequency: ['monthly'] },
      { ...schedule, frequency: { value: 'monthly' } },
      { ...schedule, startsOn: '2027-02-29' },
      { ...schedule, endsOn: '2028-02-30' },
      { ...schedule, endsOn: '2028-02-28' },
      { ...schedule, startsOn: '0000-01-01' },
      { ...generate, month: '0000-01' },
    ])
      expect(parseFeeDemandMutation(invalid)).toBeUndefined();
    const opening = {
      action: 'fee-opening',
      scheduleId: id,
      studentId: id,
      month: '2026-12',
      originalDueDate: '2026-12-01',
      reference: 'Reviewed row 01',
      amountMinor: '25000',
    };
    expect(parseFeeDemandMutation(opening)).toBeDefined();
    for (const originalDueDate of ['2026-11-30', '2026-12-32', '0000-12-01'])
      expect(parseFeeDemandMutation({ ...opening, originalDueDate })).toBeUndefined();
  });

  it('reuses production authentication, strict origin and database binding requirements', async () => {
    expect((await handleBasicCashCounter(new Request(url), env))?.status).toBe(401);
    expect((await handleBasicCashCounter(post(generate), env))?.status).toBe(401);
    expect(
      (await handleBasicCashCounter(post(generate, 'https://bad.example.test'), env))?.status,
    ).toBe(403);
    expect((await handleBasicCashCounter(post({ ...generate, tenantId: id }), env))?.status).toBe(
      400,
    );
    expect(
      (await handleBasicCashCounter(post(generate), { ...env, RUNTIME_MUTATION_SOURCE: 'memory' }))
        ?.status,
    ).toBe(503);
  });
});
