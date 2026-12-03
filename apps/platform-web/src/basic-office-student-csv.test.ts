import { describe, expect, it } from 'vitest';
import {
  officeStudentCsvHeader,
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
});
