import { describe, expect, it } from 'vitest';

import {
  buildAcademicCalendarPreview,
  summarizeAcademicCalendarTerms,
} from './school-calendar-plan';

describe('S06 academic calendar policy preview — no data writes', () => {
  it('provides complete per-term instructional counts for a leap year without double-counting holidays', () => {
    const terms = [
      { sequence: 1, startsOn: '2024-01-01', endsOn: '2024-06-30' },
      { sequence: 2, startsOn: '2024-07-01', endsOn: '2024-12-31' },
    ];
    const snapshot = buildAcademicCalendarPreview(
      '2024-01-01',
      '2024-12-31',
      [5, 6],
      [
        { date: '2024-02-23', label: 'সাপ্তাহিক ও বিশেষ ছুটি' },
        { date: '2024-02-26', label: 'বিশেষ বন্ধ' },
      ],
    );
    const before = structuredClone(terms);
    const result = summarizeAcademicCalendarTerms(snapshot, terms);
    expect(result).toHaveLength(2);
    expect(result.reduce((sum, term) => sum + term.totalDays, 0)).toBe(366);
    expect(result.reduce((sum, term) => sum + term.instructionalDays, 0)).toBe(261);
    expect(result.reduce((sum, term) => sum + term.closedDays, 0)).toBe(105);
    expect(terms).toEqual(before);
  });

  it('rejects incomplete, duplicate, overlapped and out-of-year term plans', () => {
    const snapshot = buildAcademicCalendarPreview('2026-01-01', '2026-12-31', [], []);
    const good = [
      { sequence: 1, startsOn: '2026-01-01', endsOn: '2026-06-30' },
      { sequence: 2, startsOn: '2026-07-01', endsOn: '2026-12-31' },
    ];
    expect(summarizeAcademicCalendarTerms(snapshot, good)).toHaveLength(2);
    for (const terms of [
      [good[0]!],
      [{ ...good[0]!, endsOn: '2026-06-29' }, good[1]!],
      [{ ...good[0]!, endsOn: '2026-07-01' }, good[1]!],
      [good[0]!, { ...good[1]!, sequence: 1 }],
      [good[0]!, { ...good[1]!, endsOn: '2027-01-01' }],
      Array.from({ length: 13 }, (_, i) => ({
        sequence: i + 1,
        startsOn: '2026-01-01',
        endsOn: '2026-12-31',
      })),
    ]) {
      expect(() => summarizeAcademicCalendarTerms(snapshot, terms)).toThrow();
    }
  });
  it('generates inclusive leap-day entries independent of local time zone', () => {
    const plan = buildAcademicCalendarPreview('2024-02-28', '2024-03-01', [], []);
    expect(plan.days.map((day) => day.date)).toEqual(['2024-02-28', '2024-02-29', '2024-03-01']);
    expect(plan.totalDays).toBe(3);
    expect(plan.instructionalDays).toBe(3);
  });

  it('supports Friday-only as a selectable weekly closure', () => {
    const plan = buildAcademicCalendarPreview('2026-12-04', '2026-12-10', [5], []);
    expect(plan.days[0]).toMatchObject({ date: '2026-12-04', weekday: 5, kind: 'weekend' });
    expect(plan.closedDays).toBe(1);
    expect(plan.instructionalDays).toBe(6);
  });

  it('supports Friday and Saturday closure and Sunday instructional', () => {
    const plan = buildAcademicCalendarPreview('2026-12-04', '2026-12-06', [5, 6], []);
    expect(plan.days.map((day) => day.kind)).toEqual(['weekend', 'weekend', 'instructional']);
  });

  it('counts holiday on weekend only once and preserves its special label', () => {
    const plan = buildAcademicCalendarPreview(
      '2026-12-04',
      '2026-12-06',
      [5],
      [
        { date: '2026-12-04', label: 'বিশেষ ছুটি' },
        { date: '2026-12-06', label: 'স্কুল ছুটি' },
      ],
    );
    expect(plan.days[0]).toMatchObject({
      kind: 'holiday',
      instructional: false,
      label: 'বিশেষ ছুটি',
    });
    expect(plan.closedDays).toBe(2);
    expect(plan.holidayClosures).toBe(2);
    expect(plan.weekendClosures).toBe(0);
    expect(plan.instructionalDays).toBe(1);
  });

  it('keeps all days instructional when no closure policy has been selected', () => {
    expect(buildAcademicCalendarPreview('2026-12-01', '2026-12-31', [], [])).toMatchObject({
      totalDays: 31,
      instructionalDays: 31,
      closedDays: 0,
    });
  });

  it('accepts 731 days but rejects a longer period', () => {
    expect(buildAcademicCalendarPreview('2025-01-01', '2027-01-01', [], []).totalDays).toBe(731);
    expect(() => buildAcademicCalendarPreview('2025-01-01', '2027-01-02', [], [])).toThrow();
  });

  it.each(['2024-02-30', '2026-13-01', '2026-00-10', '2026-6-01', 'garbage'])(
    'rejects invalid date %s',
    (date) => {
      expect(() => buildAcademicCalendarPreview(date, '2026-12-31', [], [])).toThrow();
    },
  );

  it('rejects reversed dates', () => {
    expect(() => buildAcademicCalendarPreview('2026-12-31', '2026-12-01', [], [])).toThrow();
  });

  it('rejects invalid and duplicate weekend days', () => {
    for (const days of [[5, 5], [0, 7], [-1], [2.5], Array.from({ length: 8 }, (_, i) => i)]) {
      expect(() => buildAcademicCalendarPreview('2026-12-01', '2026-12-31', days, [])).toThrow();
    }
  });

  it('rejects duplicate or out-of-year holiday dates', () => {
    expect(() =>
      buildAcademicCalendarPreview(
        '2026-12-01',
        '2026-12-31',
        [],
        [
          { date: '2026-12-06', label: 'A' },
          { date: '2026-12-06', label: 'B' },
        ],
      ),
    ).toThrow();
    expect(() =>
      buildAcademicCalendarPreview(
        '2026-12-01',
        '2026-12-31',
        [],
        [{ date: '2027-01-01', label: 'Future' }],
      ),
    ).toThrow();
  });

  it('rejects empty, oversized and control-character holiday labels', () => {
    for (const label of ['', ' '.repeat(3), 'X'.repeat(121), 'X\nY']) {
      expect(() =>
        buildAcademicCalendarPreview(
          '2026-12-01',
          '2026-12-31',
          [],
          [{ date: '2026-12-08', label }],
        ),
      ).toThrow();
    }
  });

  it('bounds special holiday counts', () => {
    const holidays = Array.from({ length: 101 }, (_, i) => ({
      date: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10),
      label: 'Day ' + (i + 1),
    }));
    expect(() => buildAcademicCalendarPreview('2026-01-01', '2026-12-31', [], holidays)).toThrow();
  });

  it('does not mutate caller input arrays', () => {
    const weekendDays = [5];
    const holidays = [{ date: '2026-12-06', label: 'School closed' }];
    buildAcademicCalendarPreview('2026-12-01', '2026-12-31', weekendDays, holidays);
    expect(weekendDays).toEqual([5]);
    expect(holidays).toEqual([{ date: '2026-12-06', label: 'School closed' }]);
  });
});
