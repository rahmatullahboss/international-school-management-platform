import { describe, expect, it } from 'vitest';
import {
  handleBasicCashCounter,
  parseSchoolGradingPolicyMutation,
} from './basic-cash-counter-api.js';

const url = 'https://school.example.test/auth/v1/school/grading-policy';
const env = {
  APP_ENV: 'production',
  DATABASE_URL: 'postgresql://invalid.example.test/database',
  AUTH_SESSION_SECRET: 's'.repeat(40),
  AUTH_SESSION_REGISTRY_SOURCE: 'database',
  AUTH_PERMISSION_SOURCE: 'database',
  RUNTIME_MUTATION_SOURCE: 'database',
  AUTH_ALLOWED_WEB_ORIGINS: 'https://school.example.test',
};
const sample = {
  action: 'publish',
  code: 'GENERAL',
  name: 'Custom marking',
  mode: 'numeric',
  missing: 'incomplete',
  decimals: 2,
  expectedVersion: 0,
  components: [
    { code: 'WRITTEN', label: 'Written', weight: 70, minimumPass: 33 },
    { code: 'MCQ', label: 'MCQ', weight: 30, minimumPass: 0 },
  ],
  bands: [
    { label: 'F', minPercent: 0, passing: false, gradePoint: 0 },
    { label: 'A', minPercent: 50, passing: true, gradePoint: 4 },
  ],
  optionalBonus: null,
};
function post(value: unknown, headers: Record<string, string> = {}) {
  return new Request(url, {
    method: 'POST',
    headers: {
      origin: 'https://school.example.test',
      'content-type': 'application/json',
      'idempotency-key': 's05-grading-test-0001',
      ...headers,
    },
    body: JSON.stringify(value),
  });
}
describe('S05 secure HTTP grading policy boundary', () => {
  it('accepts numeric and qualitative configurations with strict exact fields', () => {
    expect(parseSchoolGradingPolicyMutation(sample)?.payload).toMatchObject({
      code: 'GENERAL',
      expectedVersion: 0,
    });
    const qual = {
      ...sample,
      mode: 'qualitative',
      optionalBonus: null,
      bands: [{ label: 'চর্চা প্রয়োজন', minPercent: 0, passing: false, gradePoint: null }],
    };
    expect(parseSchoolGradingPolicyMutation(qual)).toBeDefined();
    const invalid = [
      { ...sample, tenantId: 'forged' },
      { ...sample, expectedVersion: -1 },
      { ...sample, expectedVersion: '0' },
      { ...sample, code: '../../another' },
      { ...sample, components: [{ ...sample.components[0], weight: 101 }] },
      { ...sample, components: [...sample.components, sample.components[0]] },
      { ...sample, bands: sample.bands.slice(1) },
      { ...sample, bands: [sample.bands[0], { ...sample.bands[1], minPercent: 0 }] },
      { ...sample, optionalBonus: { threshold: 4, cap: -1 } },
      { ...sample, mode: 'qualitative' },
      {
        ...sample,
        components: [
          { ...sample.components[0], weight: 33.333 },
          { ...sample.components[1], weight: 66.667 },
        ],
      },
      { ...sample, bands: [sample.bands[0], { ...sample.bands[1], minPercent: 50.001 }] },
    ];
    for (const value of invalid) expect(parseSchoolGradingPolicyMutation(value)).toBeUndefined();
  });
  it('requires signed auth and blocks invalid query/origin/request', async () => {
    expect((await handleBasicCashCounter(new Request(url), env))?.status).toBe(401);
    expect((await handleBasicCashCounter(post(sample), env))?.status).toBe(401);
    expect((await handleBasicCashCounter(new Request(url + '?tenantId=bad'), env))?.status).toBe(
      400,
    );
    expect(
      (await handleBasicCashCounter(post(sample, { origin: 'https://evil.example' }), env))?.status,
    ).toBe(403);
    expect(
      (await handleBasicCashCounter(post(sample, { 'idempotency-key': '' }), env))?.status,
    ).toBe(400);
    expect((await handleBasicCashCounter(post({ ...sample, tenantId: 'x' }), env))?.status).toBe(
      400,
    );
  });
  it('fails closed without database-backed runtime or on unsupported environment', async () => {
    expect(
      (await handleBasicCashCounter(new Request(url), { ...env, DATABASE_URL: '' }))?.status,
    ).toBe(503);
    expect(
      await handleBasicCashCounter(post(sample), { ...env, APP_ENV: 'staging' }),
    ).toBeUndefined();
    expect(
      (await handleBasicCashCounter(new Request(url, { method: 'DELETE' }), env))?.status,
    ).toBe(405);
  });
});
