import { describe, expect, it } from 'vitest';
import {
  inspectOpeningDueCsv,
  normalizeCsvDate,
  openingDueCsvHeader,
  openingDueCsvTemplate,
  openingDueImportKey,
} from './basic-opening-due-csv';

const roster = [
  { id: 'stu-1', name: 'আব্দুল্লাহ', roll: 1 },
  { id: 'stu-2', name: 'ফাতিমা', roll: 2 },
];

describe('opening due CSV import', () => {
  it('parses template rows with UTF-8 BOM and computes exact BigInt total', () => {
    const result = inspectOpeningDueCsv(openingDueCsvTemplate, roster, '2026-12-01');
    expect(result.headerError).toBeUndefined();
    expect(result.errors).toEqual([]);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({
      studentId: 'stu-1',
      studentName: 'আব্দুল্লাহ',
      roll: 1,
      month: '2026-11',
      originalDueDate: '2026-11-15',
      amountMinor: '150000',
    });
    expect(result.totalMinor).toBe('270050');
  });

  it('normalizes DD/MM/YYYY dates and rejects invalid calendar dates', () => {
    expect(normalizeCsvDate('15/11/2026')).toBe('2026-11-15');
    expect(normalizeCsvDate('15-11-2026')).toBe('2026-11-15');
    expect(normalizeCsvDate('30/02/2026')).toBeNull();
    expect(normalizeCsvDate('2026-02-30')).toBeNull();
  });

  it('collects line-by-line errors for unknown rolls, dates after cutover and duplicates', () => {
    const csv = [
      openingDueCsvHeader,
      '99,2026-11,2026-11-15,1000,খাতা-১',
      '1,2026-11,2026-12-10,1000,খাতা-১',
      '2,2026-11,15/11/2026,500,খাতা-১',
      '2,2026-11,15/11/2026,500,খাতা-২',
    ].join('\n');
    const result = inspectOpeningDueCsv(csv, roster, '2026-12-01');
    expect(result.rows).toHaveLength(1);
    expect(result.errors.map((e) => e.line)).toEqual([2, 3, 5]);
  });

  it('derives stable idempotency keys per schedule, student, month and due date', async () => {
    const a = await openingDueImportKey('sch-1', 'stu-1', '2026-11', '2026-11-15');
    const b = await openingDueImportKey('sch-1', 'stu-1', '2026-11', '2026-11-15');
    const c = await openingDueImportKey('sch-1', 'stu-2', '2026-11', '2026-11-15');
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
});
