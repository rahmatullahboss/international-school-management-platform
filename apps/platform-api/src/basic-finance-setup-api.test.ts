import { describe, expect, it } from 'vitest';
import { handleBasicCashCounter, parseFinanceSetupMutation } from './basic-cash-counter-api.js';
const url = 'https://web.example.test/auth/v1/school/finance-setup';
const env = {
  APP_ENV: 'production',
  DATABASE_URL: 'postgresql://runtime.example.invalid/test',
  AUTH_SESSION_SECRET: crypto.randomUUID() + crypto.randomUUID(),
  AUTH_SESSION_REGISTRY_SOURCE: 'database',
  AUTH_PERMISSION_SOURCE: 'database',
  RUNTIME_MUTATION_SOURCE: 'database',
  AUTH_ALLOWED_WEB_ORIGINS: 'https://web.example.test',
};
const payload = {
  action: 'bootstrap',
  startsOn: '2026-01-01',
  endsOn: '2026-12-31',
  openingCutover: '2026-12-01',
  invoicePrefix: 'INV-',
  receiptPrefix: 'RC-',
  refundPrefix: 'RF-',
};
const post = (body: unknown, origin = 'https://web.example.test') =>
  new Request(url, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', 'idempotency-key': 'finance-test-001' },
    body: JSON.stringify(body),
  });
describe('Initial finance setup HTTP boundary', () => {
  it('validates explicit configuration without client authority', () => {
    expect(parseFinanceSetupMutation(payload)).toBeDefined();
    expect(parseFinanceSetupMutation({ ...payload, openingCutover: '' })).toBeDefined();
    for (const p of [
      { ...payload, tenantId: 'spoofed' },
      { ...payload, bookId: 'spoofed' },
      { ...payload, receiptPrefix: 'inv-' },
      { ...payload, openingCutover: '2026-12-02' },
      { ...payload, endsOn: '2025-01-01' },
      { ...payload, invoicePrefix: '<script>' },
    ])
      expect(parseFinanceSetupMutation(p)).toBeUndefined();
  });
  it('requires a signed DB-backed session and trusted origin', async () => {
    expect((await handleBasicCashCounter(new Request(url), env))?.status).toBe(401);
    expect((await handleBasicCashCounter(new Request(url + '?tenantId=other'), env))?.status).toBe(
      400,
    );
    expect((await handleBasicCashCounter(post(payload), env))?.status).toBe(401);
    expect(
      (await handleBasicCashCounter(post(payload, 'https://evil.example.test'), env))?.status,
    ).toBe(403);
    expect(
      (await handleBasicCashCounter(post({ ...payload, tenantId: 'other' }), env))?.status,
    ).toBe(400);
    expect(
      (await handleBasicCashCounter(post(payload), { ...env, RUNTIME_MUTATION_SOURCE: 'memory' }))
        ?.status,
    ).toBe(503);
  });
});
