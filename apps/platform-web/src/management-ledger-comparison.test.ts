import { describe, expect, it } from 'vitest';
import { ledgerComparison } from './management-finance-snapshot';

describe('management ledger comparison', () => {
  it('compares both amounts against a common maximum', () => {
    expect(ledgerComparison('10000', '2500')).toEqual({
      incomeWidth: 100,
      expenseWidth: 25,
      difference: 7500n,
    });
  });

  it('preserves zero amounts without division by zero', () => {
    expect(ledgerComparison('0', '0')).toEqual({
      incomeWidth: 0,
      expenseWidth: 0,
      difference: 0n,
    });
  });

  it('uses absolute magnitude for bar width and signed ledger difference', () => {
    expect(ledgerComparison('-100', '200')).toEqual({
      incomeWidth: 50,
      expenseWidth: 100,
      difference: -300n,
    });
  });

  it('keeps large minor-unit values exact', () => {
    expect(ledgerComparison('900719925474099300', '900719925474099200').difference).toBe(100n);
  });
});
