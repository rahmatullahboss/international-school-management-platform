import { describe, expect, it } from 'vitest';
import {
  inspectOfficeStudentCsv,
  officeStudentCsvHeader,
  officeStudentCsvTemplate,
  parseOfficeStudentCsv,
  officeStudentImportKey,
} from './basic-office-student-csv';
const row = 'S-001,"Student, One",,Guardian,01700000000,1,2026-12-02,2015-01-01';
describe('office CSV import', () => {
  it('preserves leading zero, quotes and UTF-8 BOM', () => {
    const rows = parseOfficeStudentCsv(
      '\uFEFF' + officeStudentCsvHeader + '\r\n' + row,
      'section-1',
    );
    expect(rows).toEqual([
      {
        studentNumber: 'S-001',
        givenName: 'Student, One',
        familyName: '',
        guardianName: 'Guardian',
        phone: '01700000000',
        roll: 1,
        admissionDate: '2026-12-02',
        birthDate: '2015-01-01',
        sectionId: 'section-1',
      },
    ]);
  });
  it('rejects duplicate identifiers or rolls before submission', () => {
    expect(() =>
      parseOfficeStudentCsv(officeStudentCsvHeader + '\n' + row + '\n' + row, 'section-1'),
    ).toThrow();
    expect(() =>
      parseOfficeStudentCsv(
        officeStudentCsvHeader + '\n' + row + '\n' + row.replace('S-001', 'S-002'),
        'section-1',
      ),
    ).toThrow();
  });
  it('rejects malformed quotes, dates and headers', () => {
    for (const invalid of [
      row.replace('2026-12-02', '2026-02-30'),
      row.replace('"Student, One"', '"Student, One"junk'),
      row.replace('"Student, One"', '"Student, One'),
    ])
      expect(() =>
        parseOfficeStudentCsv(officeStudentCsvHeader + '\n' + invalid, 'section-1'),
      ).toThrow();
    expect(() => parseOfficeStudentCsv('badHeader\n' + row, 'section-1')).toThrow();
  });
  it('derives the same import key for identical case-insensitive student numbers', async () => {
    expect(await officeStudentImportKey('S-001')).toEqual(await officeStudentImportKey('s-001'));
    expect(await officeStudentImportKey('S-001')).not.toEqual(
      await officeStudentImportKey('S-002'),
    );
  });
  it('validates bundled Noorani sample template and reports line-by-line errors', () => {
    const clean = inspectOfficeStudentCsv(officeStudentCsvTemplate, 'section-1');
    expect(clean.headerError).toBeUndefined();
    expect(clean.errors).toEqual([]);
    expect(clean.rows).toHaveLength(2);

    const mixed = inspectOfficeStudentCsv(
      [
        officeStudentCsvHeader,
        'N-01,আব্দুল্লাহ,,করিম,01711000001,1,05/01/2026,12/03/2018',
        'N-02,ফাতিমা,,সেলিম,badphone,2,05/01/2026,20/07/2018',
      ].join('\n'),
      'section-1',
    );
    expect(mixed.rows).toHaveLength(1);
    expect(mixed.rows[0]?.admissionDate).toBe('2026-01-05');
    expect(mixed.rows[0]?.birthDate).toBe('2018-03-12');
    expect(mixed.errors.map((e) => e.line)).toEqual([3]);
  });
});
