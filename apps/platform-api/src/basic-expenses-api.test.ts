import { describe, it, expect } from 'vitest';
import { handleBasicCashCounter, parseBasicExpenseMutation } from './basic-cash-counter-api.js';
const id = '99300000-0000-4000-8000-000000000001';
const expense = {
  action: 'request',
  accountId: id,
  amountMinor: '15000',
  description: 'School supplies',
};
const pay = { action: 'pay', expenseId: id, cashierSessionId: id, confirmedCashPaid: true };
const env = {
  APP_ENV: 'production',
  DATABASE_URL: 'postgresql://runtime.example.invalid/test',
  AUTH_SESSION_SECRET: crypto.randomUUID() + crypto.randomUUID(),
  AUTH_SESSION_REGISTRY_SOURCE: 'database',
  AUTH_PERMISSION_SOURCE: 'database',
  RUNTIME_MUTATION_SOURCE: 'database',
  AUTH_ALLOWED_WEB_ORIGINS: 'https://web.example.test',
};
describe('Basic expense HTTP boundary', () => {
  it('validates explicit account, positive minor units, approval and confirmation', () => {
    expect(parseBasicExpenseMutation(expense)).toBeDefined();
    expect(parseBasicExpenseMutation(pay)).toBeDefined();
    expect(
      parseBasicExpenseMutation({ action: 'account', code: 'OFFICE', name: 'Stationery' }),
    ).toBeDefined();
    expect(
      parseBasicExpenseMutation({
        action: 'review',
        expenseId: id,
        decision: 'reject',
        reason: 'Wrong category',
      }),
    ).toBeDefined();
    for (const p of [
      { ...expense, amountMinor: '0' },
      { ...expense, amountMinor: '-1' },
      { ...expense, amountMinor: '12.50' },
      { ...expense, tenantId: id },
      { ...pay, confirmedCashPaid: false },
      { ...pay, approvedBy: id },
      { action: 'review', expenseId: id, decision: 'delete', reason: 'Not valid' },
    ])
      expect(parseBasicExpenseMutation(p)).toBeUndefined();
  });
  it('denies anonymous and foreign origin or scope injection', async () => {
    const url = 'https://web.example.test/auth/v1/finance/expenses';
    const post = (origin: string) =>
      new Request(url, {
        method: 'POST',
        headers: {
          origin,
          'content-type': 'application/json',
          'idempotency-key': 'expense-test-001',
        },
        body: JSON.stringify(expense),
      });
    expect((await handleBasicCashCounter(new Request(url), env))?.status).toBe(401);
    expect((await handleBasicCashCounter(new Request(url + '?month=2026-12'), env))?.status).toBe(
      401,
    );
    for (const query of [
      'month=2026-13',
      'month=2026-12&month=2026-11',
      'month=2026-12&date=2026-12-01',
      'month=2026-12&tenantId=' + id,
    ]) {
      expect((await handleBasicCashCounter(new Request(url + '?' + query), env))?.status).toBe(400);
    }
    expect((await handleBasicCashCounter(post('https://evil.example.test'), env))?.status).toBe(
      403,
    );
    expect((await handleBasicCashCounter(post('https://web.example.test'), env))?.status).toBe(401);
    expect((await handleBasicCashCounter(new Request(url + '?tenantId=' + id), env))?.status).toBe(
      400,
    );
  });
});
