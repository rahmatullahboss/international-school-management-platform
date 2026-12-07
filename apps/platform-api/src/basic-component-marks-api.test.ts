import { describe, expect, it } from 'vitest';
import { handleBasicCashCounter, parseComponentMarksMutation } from './basic-cash-counter-api.js';

const endpoint = 'https://school.example.test/auth/v1/academics/component-marks';
const examId = '97000000-0000-4000-8000-000000000001';
const subjectId = '97000000-0000-4000-8000-000000000002';
const studentId = '97000000-0000-4000-8000-000000000003';
const env = {
  APP_ENV: 'production',
  DATABASE_URL: 'postgresql://unreachable.example.test/db',
  AUTH_SESSION_SECRET: 's'.repeat(40),
  AUTH_SESSION_REGISTRY_SOURCE: 'database',
  AUTH_PERMISSION_SOURCE: 'database',
  RUNTIME_MUTATION_SOURCE: 'database',
  AUTH_ALLOWED_WEB_ORIGINS: 'https://school.example.test',
};
const prepare = { action: 'prepare', examId, expectedVersion: 3 };
const save = {
  action: 'save',
  examId,
  subjectId,
  code: 'WRITTEN',
  version: 1,
  lines: [
    { studentId, state: 'scored', score: 65 },
    { studentId: '97000000-0000-4000-8000-000000000004', state: 'absent', score: null },
  ],
};
function post(payload: unknown, extras: Record<string, string> = {}) {
  return new Request(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'idempotency-key': 's05-component-test-001',
      origin: 'https://school.example.test',
      ...extras,
    },
    body: JSON.stringify(payload),
  });
}
describe('BASIC-31 authenticated component marks HTTP surface', () => {
  it('accepts exact prepare and score batches with explicit absence', () => {
    expect(parseComponentMarksMutation(prepare)).toEqual({
      action: 'prepare',
      payload: { examId, expectedVersion: 3 },
    });
    expect(parseComponentMarksMutation(save)?.action).toBe('save');
    const correction = {
      action: 'correct-request',
      examId,
      subjectId,
      studentId,
      code: 'WRITTEN',
      state: 'scored',
      score: 66,
      reason: 'Verified score correction',
      expectedVersion: 2,
      releaseHash: 'a'.repeat(64),
    };
    expect(parseComponentMarksMutation(correction)?.action).toBe('correct-request');
    expect(
      parseComponentMarksMutation({ ...correction, expectedSourceHash: 'b'.repeat(64) })?.payload,
    ).toMatchObject({
      expectedSourceHash: 'b'.repeat(64),
      releaseHash: 'a'.repeat(64),
    });
    for (const badSource of [
      { ...correction, expectedSourceHash: 'invalid' },
      { ...correction, expectedSourceHash: null },
      { ...correction, expectedSourceHash: 'A'.repeat(64) },
      { ...correction, expectedSourceHash: 'b'.repeat(64), extra: true },
    ])
      expect(parseComponentMarksMutation(badSource)).toBeUndefined();
    const decision = {
      action: 'correct-decide',
      examId,
      requestId: '97000000-0000-4000-8000-000000000041',
      decision: 'approved',
      note: 'Correction independently verified',
      expectedReleaseHash: 'a'.repeat(64),
    };
    expect(parseComponentMarksMutation(decision)?.action).toBe('correct-decide');
    expect(parseComponentMarksMutation({ ...decision, decision: 'rejected' })?.action).toBe(
      'correct-decide',
    );
    for (const badDecision of [
      { ...decision, decision: 'pending' },
      { ...decision, note: 'short' },
      { ...decision, requestId: 'invalid' },
      { ...decision, tenantId: examId },
      { ...decision, expectedReleaseHash: 'x'.repeat(64) },
    ])
      expect(parseComponentMarksMutation(badDecision)).toBeUndefined();
    for (const bad of [
      { ...correction, score: 101.235 },
      { ...correction, reason: 'short' },
      { ...correction, expectedVersion: 0 },
      { ...correction, tenantId: examId },
      { ...correction, releaseHash: '0'.repeat(63) },
      { ...correction, state: 'absent', score: 0 },
    ])
      expect(parseComponentMarksMutation(bad)).toBeUndefined();
    expect(
      parseComponentMarksMutation({ action: 'finalize', examId, evidenceHash: 'a'.repeat(64) })
        ?.action,
    ).toBe('finalize');
    expect(
      parseComponentMarksMutation({ action: 'finalize', examId, evidenceHash: 'x'.repeat(64) }),
    ).toBeUndefined();
    expect(
      parseComponentMarksMutation({
        action: 'finalize',
        examId,
        evidenceHash: 'a'.repeat(64),
        tenantId: examId,
      }),
    ).toBeUndefined();
  });
  it('rejects forged tenant, duplicate students, fabricated scores and malformed CAS versions', () => {
    const invalid: unknown[] = [
      { ...prepare, tenantId: examId },
      { ...prepare, expectedVersion: -1 },
      { ...prepare, expectedVersion: '3' },
      { ...save, action: 'finalize' },
      { ...save, tenantId: examId },
      { ...save, code: '../OTHER' },
      { ...save, version: 0 },
      { ...save, lines: [] },
      { ...save, lines: [save.lines[0], save.lines[0]] },
      {
        ...save,
        lines: [
          { studentId: 'abcdef00-0000-4000-8000-000000000001', state: 'scored', score: 12 },
          { studentId: 'ABCDEF00-0000-4000-8000-000000000001', state: 'scored', score: 13 },
        ],
      },
      { ...save, lines: [{ studentId, state: 'scored', score: 101.234 }] },
      { ...save, lines: [{ studentId, state: 'scored', score: -1 }] },
      { ...save, lines: [{ studentId, state: 'absent', score: 0 }] },
      { ...save, lines: [{ studentId, state: 'scored', score: '65' }] },
      { ...save, lines: [{ studentId, state: 'scored', score: null }] },
      { ...save, lines: [{ studentId, state: 'scored', score: Number.NaN }] },
    ];
    for (const payload of invalid) expect(parseComponentMarksMutation(payload)).toBeUndefined();
  });
  it('requires authenticated signed session for prepare/save/detail/preview', async () => {
    expect((await handleBasicCashCounter(post(prepare), env))?.status).toBe(401);
    expect((await handleBasicCashCounter(post(save), env))?.status).toBe(401);
    expect(
      (
        await handleBasicCashCounter(
          post({
            action: 'correct-decide',
            examId,
            requestId: '97000000-0000-4000-8000-000000000041',
            decision: 'approved',
            note: 'Correction independently verified',
            expectedReleaseHash: 'a'.repeat(64),
          }),
          env,
        )
      )?.status,
    ).toBe(401);
    expect(
      (
        await handleBasicCashCounter(
          post({
            action: 'correct-request',
            examId,
            subjectId,
            studentId,
            code: 'WRITTEN',
            state: 'scored',
            score: 66,
            reason: 'Verified score correction',
            expectedVersion: 2,
            releaseHash: 'a'.repeat(64),
          }),
          env,
        )
      )?.status,
    ).toBe(401);
    expect(
      (
        await handleBasicCashCounter(
          new Request(
            endpoint +
              '?' +
              new URLSearchParams({
                examId,
                view: 'corrections',
              }).toString(),
          ),
          env,
        )
      )?.status,
    ).toBe(401);
    expect(
      (
        await handleBasicCashCounter(
          new Request(
            endpoint +
              '?' +
              new URLSearchParams({
                examId,
                subjectId,
                studentId,
                code: 'WRITTEN',
                view: 'correction-source',
              }).toString(),
          ),
          env,
        )
      )?.status,
    ).toBe(401);
    expect(
      (
        await handleBasicCashCounter(
          post({ action: 'finalize', examId, evidenceHash: 'a'.repeat(64) }),
          env,
        )
      )?.status,
    ).toBe(401);
    expect(
      (
        await handleBasicCashCounter(
          new Request(endpoint + '?examId=' + examId + '&view=release-plan'),
          env,
        )
      )?.status,
    ).toBe(401);
    expect(
      (
        await handleBasicCashCounter(
          new Request(
            endpoint + '?examId=' + examId + '&view=published-result&studentId=' + studentId,
          ),
          env,
        )
      )?.status,
    ).toBe(401);
    expect(
      (
        await handleBasicCashCounter(
          new Request(endpoint + '?examId=' + examId + '&subjectId=' + subjectId),
          env,
        )
      )?.status,
    ).toBe(401);
    expect(
      (
        await handleBasicCashCounter(
          new Request(
            endpoint + '?examId=' + examId + '&subjectId=' + subjectId + '&studentId=' + studentId,
          ),
          env,
        )
      )?.status,
    ).toBe(401);
  });
  it('accepts a mode read without exposing any marks before authentication', async () => {
    expect(
      (await handleBasicCashCounter(new Request(endpoint + '?examId=' + examId), env))?.status,
    ).toBe(401);
  });
  it('requires a signed session for read-only approval preflight', async () => {
    expect(
      (
        await handleBasicCashCounter(
          new Request(endpoint + '?examId=' + examId + '&view=approval'),
          env,
        )
      )?.status,
    ).toBe(401);
  });
  it('rejects query injection, cross-origin mutation and wrong request limits', async () => {
    const badQueries = [
      '',
      '?examId=bad&subjectId=' + subjectId,
      '?subjectId=' + subjectId,
      '?examId=' + examId + '&subjectId=' + subjectId + '&tenantId=forged',
      '?examId=' + examId + '&subjectId=' + subjectId + '&studentId=bad',
    ];
    for (const query of badQueries)
      expect((await handleBasicCashCounter(new Request(endpoint + query), env))?.status).toBe(400);
    expect(
      (await handleBasicCashCounter(post(save, { origin: 'https://evil.example' }), env))?.status,
    ).toBe(403);
    expect((await handleBasicCashCounter(post(save, { 'idempotency-key': '' }), env))?.status).toBe(
      400,
    );
    expect((await handleBasicCashCounter(post({ ...save, tenantId: examId }), env))?.status).toBe(
      400,
    );
  });
  it('is unavailable unless protected runtime database configuration is enabled', async () => {
    expect(
      (
        await handleBasicCashCounter(
          new Request(endpoint + '?examId=' + examId + '&subjectId=' + subjectId),
          { ...env, DATABASE_URL: '' },
        )
      )?.status,
    ).toBe(503);
    expect(
      await handleBasicCashCounter(post(save), { ...env, APP_ENV: 'staging' }),
    ).toBeUndefined();
    expect(
      (await handleBasicCashCounter(new Request(endpoint, { method: 'DELETE' }), env))?.status,
    ).toBe(405);
  });
});
