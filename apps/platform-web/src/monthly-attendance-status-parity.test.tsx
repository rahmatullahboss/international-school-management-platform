import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MonthlyAttendanceTable } from './basic-daily-attendance';

const row = (
  overrides: Partial<{
    late: number;
    remote: number;
    present: number;
    absent: number;
    excused: number;
    days: number;
  }> = {},
) => ({
  studentId: 'student-one',
  name: 'প্রথম শিক্ষার্থী',
  present: 16,
  absent: 2,
  excused: 1,
  late: 0,
  remote: 0,
  days: 19,
  ...overrides,
});

const html = (...rows: ReturnType<typeof row>[]) =>
  renderToStaticMarkup(<MonthlyAttendanceTable monthly={{ ok: true, month: '2026-12', rows }} />);

describe('S08 monthly attendance visible/printed code breakdown parity', () => {
  it('preserves the compact legacy five-column table when no late or remote codes exist', () => {
    const markup = html(row());
    expect(markup).toContain('data-extended="no"');
    expect(markup.match(/<th>/gu)).toHaveLength(5);
    expect(markup).not.toContain('বিলম্বে উপস্থিত');
    expect(markup).not.toContain('দূরবর্তী উপস্থিতি');
    expect(markup).toContain('প্রথম শিক্ষার্থী');
    expect(markup).toContain('>19</td>');
  });

  it('shows late counts only when authoritative rows contain late attendance', () => {
    const markup = html(row({ late: 3 }), { ...row(), studentId: 'second', name: 'দ্বিতীয়' });
    expect(markup).toContain('data-extended="yes"');
    expect(markup.match(/<th>/gu)).toHaveLength(6);
    expect(markup).toContain('বিলম্বে উপস্থিত');
    expect(markup).not.toContain('দূরবর্তী উপস্থিতি');
    expect(markup).toContain('>3</td>');
    expect(markup).toContain('>0</td>');
  });

  it('shows remote counts without assuming remote equals present, and retains source days', () => {
    const markup = html(row({ remote: 4, days: 22 }));
    expect(markup.match(/<th>/gu)).toHaveLength(6);
    expect(markup).not.toContain('বিলম্বে উপস্থিত');
    expect(markup).toContain('দূরবর্তী উপস্থিতি');
    expect(markup).toContain('>4</td>');
    expect(markup).toContain('>22</td>');
  });

  it('shows both nonzero statuses and does not recompute published totals', () => {
    const before = row({ late: 2, remote: 3, days: 26 });
    const snapshot = structuredClone(before);
    const markup = html(before);
    expect(markup.match(/<th>/gu)).toHaveLength(7);
    expect(markup).toContain('বিলম্বে উপস্থিত');
    expect(markup).toContain('দূরবর্তী উপস্থিতি');
    expect(markup).toContain('>26</td>');
    expect(before).toEqual(snapshot);
  });

  it('handles an empty monthly list without creating advanced status columns', () => {
    const markup = html();
    expect(markup).toContain('<tbody></tbody>');
    expect(markup.match(/<th>/gu)).toHaveLength(5);
  });
});
