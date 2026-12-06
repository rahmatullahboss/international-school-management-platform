import { describe, expect, it } from 'vitest';
import { handleBasicCashCounter, parseGradeSubjectMutation } from './basic-cash-counter-api.js';

const programId = '97000000-0000-4000-8000-000000000010';
const gradeId = '97000000-0000-4000-8000-000000000011';
const courseId = '97000000-0000-4000-8000-000000000012';
const anotherCourse = '97000000-0000-4000-8000-000000000013';
const path = 'https://web.example.test/auth/v1/school/grade-subjects';
const env = {
  APP_ENV: 'production',
  DATABASE_URL: 'postgresql://runtime.example.invalid/test',
  AUTH_SESSION_SECRET: 'x'.repeat(40),
  AUTH_SESSION_REGISTRY_SOURCE: 'database',
  AUTH_PERMISSION_SOURCE: 'database',
  RUNTIME_MUTATION_SOURCE: 'database',
  AUTH_ALLOWED_WEB_ORIGINS: 'https://web.example.test',
};
const body = {
  action: 'set',
  programId,
  gradeId,
  expectedVersion: 0,
  assignments: [{ courseId, requirement: 'required' }],
};
function request(value: unknown, extra: Record<string, string> = {}) {
  return new Request(path, {
    method: 'POST',
    headers: {
      origin: 'https://web.example.test',
      'content-type': 'application/json',
      'idempotency-key': 'grade-subject-test-0001',
      ...extra,
    },
    body: JSON.stringify(value),
  });
}
describe('class-subject signed HTTP boundary', () => {
  it('accepts only explicit scoped identity and supported subject requirements', () => {
    expect(parseGradeSubjectMutation(body)?.payload).toEqual({
      programId,
      gradeId,
      expectedVersion: 0,
      assignments: [{ courseId, requirement: 'required' }],
    });
    for (const requirement of ['required', 'optional', 'fourth', 'elective']) {
      expect(
        parseGradeSubjectMutation({ ...body, assignments: [{ courseId, requirement }] }),
      ).toBeDefined();
    }
    for (const invalid of [
      { ...body, tenantId: gradeId },
      { ...body, action: 'reset' },
      { ...body, gradeId: 'bad' },
      { ...body, expectedVersion: -1 },
      { ...body, expectedVersion: '0' },
      { ...body, expectedVersion: 1.2 },
      { ...body, assignments: [] },
      { ...body, assignments: [{ courseId, requirement: 'future' }] },
      { ...body, assignments: [{ courseId, requirement: 'required', tenantId: programId }] },
      {
        ...body,
        assignments: [
          { courseId, requirement: 'required' },
          { courseId, requirement: 'optional' },
        ],
      },
      {
        ...body,
        assignments: [
          { courseId: anotherCourse, requirement: 'required' },
          { courseId: 'bad', requirement: 'optional' },
        ],
      },
    ])
      expect(parseGradeSubjectMutation(invalid)).toBeUndefined();
  });
  it('requires signed authentication for valid reads and writes', async () => {
    expect(
      (
        await handleBasicCashCounter(
          new Request(path + '?programId=' + programId + '&gradeId=' + gradeId),
          env,
        )
      )?.status,
    ).toBe(401);
    expect((await handleBasicCashCounter(request(body), env))?.status).toBe(401);
  });
  it('rejects invalid query, extra fields, invalid origin and missing idempotency', async () => {
    expect(
      (
        await handleBasicCashCounter(
          new Request(path + '?programId=' + programId + '&gradeId=bad'),
          env,
        )
      )?.status,
    ).toBe(400);
    expect(
      (
        await handleBasicCashCounter(
          new Request(
            path + '?programId=' + programId + '&gradeId=' + gradeId + '&tenantId=forged',
          ),
          env,
        )
      )?.status,
    ).toBe(400);
    expect(
      (await handleBasicCashCounter(request(body, { origin: 'https://other.example.test' }), env))
        ?.status,
    ).toBe(403);
    expect(
      (await handleBasicCashCounter(request(body, { 'idempotency-key': '' }), env))?.status,
    ).toBe(400);
    expect(
      (await handleBasicCashCounter(request({ ...body, tenantId: programId }), env))?.status,
    ).toBe(400);
  });
  it('fails closed without authorized database bindings and unsupported app env', async () => {
    expect(
      (
        await handleBasicCashCounter(
          new Request(path + '?programId=' + programId + '&gradeId=' + gradeId),
          { ...env, DATABASE_URL: '' },
        )
      )?.status,
    ).toBe(503);
    expect(
      await handleBasicCashCounter(request(body), { ...env, APP_ENV: 'staging' }),
    ).toBeUndefined();
    expect(
      (await handleBasicCashCounter(new Request(path, { method: 'DELETE' }), env))?.status,
    ).toBe(405);
  });
});
