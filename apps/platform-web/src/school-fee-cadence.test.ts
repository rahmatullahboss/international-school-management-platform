import { describe, expect, it } from 'vitest';
import {
  feeCadenceLabel,
  feeCadenceLiveWritable,
  previewFeeCadence,
  type FeeCadence,
} from './school-fee-cadence';

const calc = (
  frequency: FeeCadence,
  startsOn: string,
  endsOn: string,
  amountMinor = '15000',
  dueDays = 10,
) => previewFeeCadence({ frequency, startsOn, endsOn, amountMinor, dueDays });

describe('S07 fee recurrence draft-only policy calculator', () => {
  it('shows each actual schedule frequency correctly without granting new live writes', () => {
    expect(feeCadenceLabel('monthly')).toBe('মাসিক');
    expect(feeCadenceLabel('one-time')).toBe('এককালীন');
    expect(feeCadenceLabel('weekly')).toBe('সাপ্তাহিক');
    expect(feeCadenceLabel('quarterly')).toBe('প্রতি তিন মাসে');
    expect(feeCadenceLabel('annually')).toBe('বার্ষিক');
    expect(feeCadenceLabel('termly')).toBe('টার্মভিত্তিক');
    expect(feeCadenceLabel('unknown')).toBe('অপরিচিত সময়সূচি');
    for (const frequency of ['monthly', 'one-time'])
      expect(feeCadenceLiveWritable(frequency)).toBe(true);
    for (const frequency of ['weekly', 'quarterly', 'annually', 'termly', 'unknown']) {
      expect(feeCadenceLiveWritable(frequency)).toBe(false);
    }
  });
  it('returns one occurrence and never posts an invoice', () => {
    expect(calc('one-time', '2026-01-01', '2026-12-31')).toEqual({
      occurrences: [{ serviceOn: '2026-01-01', dueOn: '2026-01-11', amountMinor: '15000' }],
      count: 1,
      totalMinor: '15000',
      endsOn: '2026-12-31',
    });
  });

  it('weekly cadence respects inclusive bounds and exact 7-day intervals', () => {
    const result = calc('weekly', '2026-12-01', '2026-12-31');
    expect(result.occurrences.map((day) => day.serviceOn)).toEqual([
      '2026-12-01',
      '2026-12-08',
      '2026-12-15',
      '2026-12-22',
      '2026-12-29',
    ]);
    expect(result.count).toBe(5);
    expect(result.totalMinor).toBe('75000');
  });

  it('monthly recurrence does not drift after a January 31 anniversary', () => {
    const result = calc('monthly', '2024-01-31', '2024-05-31');
    expect(result.occurrences.map((day) => day.serviceOn)).toEqual([
      '2024-01-31',
      '2024-02-29',
      '2024-03-31',
      '2024-04-30',
      '2024-05-31',
    ]);
  });

  it('quarterly cadence follows the original anchor, not consecutive clamped dates', () => {
    const result = calc('quarterly', '2026-01-31', '2027-01-31');
    expect(result.occurrences.map((day) => day.serviceOn)).toEqual([
      '2026-01-31',
      '2026-04-30',
      '2026-07-31',
      '2026-10-31',
      '2027-01-31',
    ]);
  });

  it('annual leap-day recurrence is clamped in non-leap years', () => {
    expect(
      calc('annually', '2024-02-29', '2026-02-28').occurrences.map((d) => d.serviceOn),
    ).toEqual(['2024-02-29', '2025-02-28', '2026-02-28']);
  });

  it('due-date can extend past service date/end without mutating it', () => {
    const result = calc('one-time', '2026-12-31', '2026-12-31', '1', 365);
    expect(result.occurrences[0]).toMatchObject({
      serviceOn: '2026-12-31',
      dueOn: '2027-12-31',
    });
  });

  it('preserves true calendar years below 0100 instead of Date.UTC 1900 normalization', () => {
    expect(
      calc('annually', '0099-02-28', '0101-02-28').occurrences.map((row) => row.serviceOn),
    ).toEqual(['0099-02-28', '0100-02-28', '0101-02-28']);
  });

  it('fails closed if due days would overflow the four-digit ISO calendar', () => {
    expect(() => calc('one-time', '9999-12-31', '9999-12-31', '100', 365)).toThrow();
  });

  it('uses BigInt arithmetic exactly for amounts outside JS safe integer range', () => {
    const amount = '999999999999999999';
    const result = calc('weekly', '2026-12-01', '2026-12-31', amount, 0);
    expect(result.totalMinor).toBe((BigInt(amount) * 5n).toString());
    expect(result.occurrences.every((row) => row.amountMinor === amount)).toBe(true);
  });

  it('allows a full inclusive 731-day window but rejects longer windows', () => {
    expect(calc('monthly', '2025-01-01', '2027-01-01').count).toBe(25);
    expect(() => calc('monthly', '2025-01-01', '2027-01-02')).toThrow();
  });

  it.each(['2026-02-30', '2026-13-01', '2026-00-01', '2026-1-01', 'garbage'])(
    'rejects impossible date %s',
    (date) => {
      expect(() => calc('monthly', date, '2026-12-31')).toThrow();
    },
  );

  it('rejects reversed dates, negative dueDays, fractional dueDays and oversized dueDays', () => {
    expect(() => calc('monthly', '2026-12-31', '2026-01-01')).toThrow();
    for (const due of [-1, 1.5, 366, Number.NaN])
      expect(() => calc('monthly', '2026-01-01', '2026-12-31', '120', due)).toThrow();
  });

  it('rejects invalid minor units and unknown cadences', () => {
    for (const amount of ['0', '-100', '12.99', '', 'Infinity', '1'.repeat(19)])
      expect(() => calc('monthly', '2026-01-01', '2026-12-31', amount)).toThrow();
    expect(() => calc('termly' as FeeCadence, '2026-01-01', '2026-12-31')).toThrow();
  });

  it('does not mutate any provided planner input', () => {
    const input = {
      frequency: 'monthly' as const,
      startsOn: '2026-01-01',
      endsOn: '2026-12-31',
      amountMinor: '30000',
      dueDays: 14,
    };
    const before = structuredClone(input);
    previewFeeCadence(input);
    expect(input).toEqual(before);
  });
});
