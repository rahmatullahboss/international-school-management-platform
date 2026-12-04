import { describe, expect, it } from 'vitest';
import {
  handleBasicCashCounter,
  parseCashCounterMutation,
  parseBasicStaffMutation,
} from './basic-cash-counter-api.js';
const invoiceId = '97000000-0000-4000-8000-000000000010';
const cashierSessionId = '97000000-0000-4000-8000-000000000020';
const paymentId = '97000000-0000-4000-8000-000000000030';
const refundId = '97000000-0000-4000-8000-000000000040';
const env = {
  APP_ENV: 'production',
  DATABASE_URL: 'postgresql://runtime.example.invalid/test',
  AUTH_SESSION_SECRET: 'x'.repeat(40),
  AUTH_SESSION_REGISTRY_SOURCE: 'database',
  AUTH_PERMISSION_SOURCE: 'database',
  RUNTIME_MUTATION_SOURCE: 'database',
  AUTH_ALLOWED_WEB_ORIGINS: 'https://web.example.test',
};
const url = 'https://web.example.test/auth/v1/finance/cash-counter';
const collect = { action: 'collect', invoiceId, cashierSessionId, amountMinor: '40000' };
function request(body: unknown, headers: Record<string, string> = {}) {
  return new Request(url, {
    method: 'POST',
    headers: {
      origin: 'https://web.example.test',
      'content-type': 'application/json',
      'idempotency-key': 'cash-test-0001',
      ...headers,
    },
    body: JSON.stringify(body),
  });
}
describe('cash counter HTTP boundary', () => {
  it('accepts only scoped command fields and exact minor units', () => {
    expect(parseCashCounterMutation(collect)?.payload).toEqual({
      invoiceId,
      cashierSessionId,
      amountMinor: '40000',
    });
    for (const invalid of [
      { ...collect, tenantId: 'other' },
      { ...collect, amountMinor: 40000 },
      { ...collect, amountMinor: '0' },
      { ...collect, amountMinor: '40.01' },
      { ...collect, invoiceId: 'bad' },
    ])
      expect(parseCashCounterMutation(invalid)).toBeUndefined();
  });
  it('requires an explicit cash-return confirmation and separate approval actions', () => {
    expect(
      parseCashCounterMutation({ action: 'reverse-request', paymentId, reason: 'Wrong receipt' }),
    ).toBeDefined();
    expect(
      parseCashCounterMutation({ action: 'reverse-request', paymentId, reason: 'bad' }),
    ).toBeUndefined();
    expect(
      parseCashCounterMutation({ action: 'reverse-approve', refundId, approvedBy: 'forged' }),
    ).toBeUndefined();
    expect(parseCashCounterMutation({ action: 'reverse-approve', refundId })).toBeDefined();
    expect(
      parseCashCounterMutation({ action: 'reverse-settle', refundId, confirmedCashReturn: false }),
    ).toBeUndefined();
    expect(
      parseCashCounterMutation({ action: 'reverse-settle', refundId, confirmedCashReturn: true }),
    ).toBeDefined();
  });
  it('rejects invalid and cross-origin requests before database access', async () => {
    expect(
      (
        await handleBasicCashCounter(
          request(collect, { origin: 'https://other.example.test' }),
          env,
        )
      )?.status,
    ).toBe(403);
    expect(
      (await handleBasicCashCounter(request(collect, { 'idempotency-key': '' }), env))?.status,
    ).toBe(400);
    expect(
      (await handleBasicCashCounter(request({ ...collect, tenantId: 'forged' }), env))?.status,
    ).toBe(400);
  });
  it('requires signed authentication for reads and writes', async () => {
    expect((await handleBasicCashCounter(new Request(url), env))?.status).toBe(401);
    expect(
      (await handleBasicCashCounter(new Request(url + '?paymentId=' + paymentId), env))?.status,
    ).toBe(401);
    expect((await handleBasicCashCounter(request(collect), env))?.status).toBe(401);
  });
  it('fails closed without PostgreSQL and in non-production routes', async () => {
    expect(
      (await handleBasicCashCounter(request(collect), { ...env, DATABASE_URL: '' }))?.status,
    ).toBe(503);
    expect(
      (
        await handleBasicCashCounter(request(collect), {
          ...env,
          RUNTIME_MUTATION_SOURCE: 'memory',
        })
      )?.status,
    ).toBe(503);
    expect(
      await handleBasicCashCounter(request(collect), { ...env, APP_ENV: 'staging' }),
    ).toBeUndefined();
  });
});

describe('explicit staff login restoration', () => {
  it('requires exact staff, optimistic revision and audit reason', () => {
    const request = {
      action: 'reactivate-login',
      staffId: invoiceId,
      version: 2,
      reason: 'Approved return to work',
    };
    expect(parseBasicStaffMutation(request)).toEqual({
      action: 'reactivate-login',
      payload: { staffId: invoiceId, version: 2, reason: 'Approved return to work' },
    });
    for (const invalid of [
      { ...request, tenantId: invoiceId },
      { ...request, version: 0 },
      { ...request, reason: 'x' },
      { ...request, staffId: 'invalid' },
      { ...request, role: 'admin' },
    ])
      expect(parseBasicStaffMutation(invalid)).toBeUndefined();
  });
});

describe('governed staff access changes', () => {
  const assignment = {
    action: 'assign-role',
    staffId: invoiceId,
    version: 2,
    expectedRoleId: paymentId,
    roleId: refundId,
    reason: 'Approved staff role change',
  };
  const personal = {
    action: 'personal-permission',
    staffId: invoiceId,
    version: 2,
    expectedRoleId: paymentId,
    permission: 'attendance.take',
    enabled: false,
    expectedEnabled: true,
    reason: 'Approved individual access change',
  };
  it('requires distinct role IDs, optimistic revision and scoped assignment fields', () => {
    expect(parseBasicStaffMutation(assignment)).toBeDefined();
    for (const invalid of [
      { ...assignment, roleId: paymentId },
      { ...assignment, expectedRoleId: 'bad' },
      { ...assignment, version: 1.5 },
      { ...assignment, campusId: invoiceId },
    ])
      expect(parseBasicStaffMutation(invalid)).toBeUndefined();
  });
  it('requires a real permission change with explicit previous state and audit reason', () => {
    expect(parseBasicStaffMutation(personal)).toBeDefined();
    expect(
      parseBasicStaffMutation({ ...personal, enabled: true, expectedEnabled: false }),
    ).toBeDefined();
    for (const invalid of [
      { ...personal, enabled: true },
      { ...personal, expectedEnabled: 'true' },
      { ...personal, expectedRoleId: 'bad' },
      { ...personal, permission: 'invalid permission' },
      { ...personal, version: 0 },
      { ...personal, reason: ' ' },
      { ...personal, tenantId: invoiceId },
    ])
      expect(parseBasicStaffMutation(invalid)).toBeUndefined();
  });
});
