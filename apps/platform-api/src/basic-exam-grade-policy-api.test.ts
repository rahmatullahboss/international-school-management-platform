import { describe, expect, it } from 'vitest';
import { handleBasicCashCounter, parseExamGradePolicyMutation } from './basic-cash-counter-api.js';
const url = 'https://school.example.test/auth/v1/academics/exam-grade-policy';
const examId = '97000000-0000-4000-8000-000000000001';
const policyId = '97000000-0000-4000-8000-000000000002';
const env = {
  APP_ENV: 'production',
  DATABASE_URL: 'postgresql://unreachable.example.test/school',
  AUTH_SESSION_SECRET: 's'.repeat(40),
  AUTH_SESSION_REGISTRY_SOURCE: 'database',
  AUTH_PERMISSION_SOURCE: 'database',
  RUNTIME_MUTATION_SOURCE: 'database',
  AUTH_ALLOWED_WEB_ORIGINS: 'https://school.example.test',
};
const input = { action: 'select', examId, policyId, expectedVersion: 0 };
function post(value: unknown, extra: Record<string, string> = {}) {
  return new Request(url, {
    method: 'POST',
    headers: {
      origin: 'https://school.example.test',
      'content-type': 'application/json',
      'idempotency-key': 's05-exam-binding-test-0001',
      ...extra,
    },
    body: JSON.stringify(value),
  });
}
describe('BASIC-29 signed exam policy selection HTTP boundary', () => {
  it('accepts only exact exam and policy UUIDs and CAS revision', () => {
    expect(parseExamGradePolicyMutation(input)).toEqual({
      action: 'select',
      payload: { examId, policyId, expectedVersion: 0 },
    });
    for (const request of [
      { ...input, tenantId: examId },
      { ...input, action: 'activate' },
      { ...input, examId: 'bad' },
      { ...input, policyId: 'bad' },
      { ...input, expectedVersion: NaN },
      { ...input, expectedVersion: -1 },
      { ...input, expectedVersion: '0' },
      { ...input, expectedVersion: 1e12 },
      { ...input, studentIds: [] },
    ])
      expect(parseExamGradePolicyMutation(request)).toBeUndefined();
  });
  it('requires logged-in session for both valid read and select', async () => {
    expect(
      (await handleBasicCashCounter(new Request(url + '?examId=' + examId), env))?.status,
    ).toBe(401);
    expect((await handleBasicCashCounter(post(input), env))?.status).toBe(401);
  });
  it('rejects forged query, origin, idempotency or extra payload before session resolution', async () => {
    for (const suffix of ['', '?examId=bad', '?examId=' + examId + '&tenantId=forged'])
      expect((await handleBasicCashCounter(new Request(url + suffix), env))?.status).toBe(400);
    expect(
      (await handleBasicCashCounter(post(input, { origin: 'https://evil.example.test' }), env))
        ?.status,
    ).toBe(403);
    expect(
      (await handleBasicCashCounter(post(input, { 'idempotency-key': '' }), env))?.status,
    ).toBe(400);
    expect((await handleBasicCashCounter(post({ ...input, tenantId: examId }), env))?.status).toBe(
      400,
    );
  });
  it('remains closed without protected database settings', async () => {
    expect(
      (
        await handleBasicCashCounter(new Request(url + '?examId=' + examId), {
          ...env,
          DATABASE_URL: '',
        })
      )?.status,
    ).toBe(503);
    expect(
      await handleBasicCashCounter(post(input), { ...env, APP_ENV: 'staging' }),
    ).toBeUndefined();
    expect(
      (await handleBasicCashCounter(new Request(url, { method: 'DELETE' }), env))?.status,
    ).toBe(405);
  });
});
