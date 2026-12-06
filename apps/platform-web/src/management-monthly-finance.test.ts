import { describe, expect, it } from 'vitest';
import { monthlyBarWidths, parseMonthlyTrend } from './management-monthly-finance';

const months = ['2026-08', '2026-09', '2026-10', '2026-11', '2026-12', '2027-01'].map((month) => ({
  month,
  incomeMinor: '0',
  expenseMinor: '0',
}));
const report = { ok: true, reportMonth: '2027-01', asOf: '2027-01-04', months };

describe('monthly ledger report', () => {
  it('validates consecutive months across years and zero values', () => {
    expect(parseMonthlyTrend(report, '2027-01')?.months).toEqual(months);
    expect(monthlyBarWidths(months)).toEqual(Array(12).fill(0));
  });
  it('rejects stale, malformed or incomplete reports instead of inventing zeros', () => {
    for (const bad of [
      { ...report, ok: false },
      { ...report, months: months.slice(1) },
      { ...report, asOf: '2026-12-31' },
      { ...report, months: [{ ...months[0], incomeMinor: 12 }, ...months.slice(1)] },
      { ...report, months: [{ ...months[0], month: '2026-07' }, ...months.slice(1)] },
      { ...report, months: [{ ...months[0], expenseMinor: '1.25' }, ...months.slice(1)] },
    ])
      expect(parseMonthlyTrend(bad, '2027-01')).toBeUndefined();
    expect(parseMonthlyTrend(report, '2026-12')).toBeUndefined();
  });
  it('uses a single exact minor-unit scale including signed reversals', () => {
    expect(
      monthlyBarWidths([
        {
          month: '2026-12',
          incomeMinor: '100000000000000000000',
          expenseMinor: '-50000000000000000000',
        },
        { month: '2027-01', incomeMinor: '0', expenseMinor: '25000000000000000000' },
      ]),
    ).toEqual([100, 50, 0, 25]);
  });
});
