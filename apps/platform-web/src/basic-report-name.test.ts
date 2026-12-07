import { describe, expect, it } from 'vitest';
import { scopedBasicReportName } from './basic-report-name';

describe('S09 stable scoped CSV export filenames', () => {
  it('distinguishes exams, subjects, and revised exam versions without names or PII', () => {
    const exam = '97000000-0000-4000-8000-000000000020';
    const bengali = '97000000-0000-4000-8000-000000000021';
    const english = '97000000-0000-4000-8000-000000000022';
    const first = scopedBasicReportName('exam-marks', [exam, bengali], 4);
    expect(first).toBe('exam-marks-' + exam + '-' + bengali + '-v4');
    expect(scopedBasicReportName('exam-marks', [exam, english], 4)).not.toBe(first);
    expect(scopedBasicReportName('exam-marks', [exam, bengali], 5)).not.toBe(first);
    expect(
      scopedBasicReportName('exam-marks', ['97000000-0000-4000-8000-000000000023', bengali], 4),
    ).not.toBe(first);
    expect(first).toMatch(/^[a-z0-9-]{1,100}$/u);
  });

  it('uses immutable routine version identity instead of routine titles or teacher names', () => {
    expect(
      scopedBasicReportName('class-routine', ['97000000-0000-4000-8000-000000000015'], 12),
    ).toBe('class-routine-97000000-0000-4000-8000-000000000015-v12');
  });

  it('normalizes case for opaque IDs and permits sandbox fixture IDs', () => {
    expect(scopedBasicReportName('exam-marks', ['CASE-01', 'SUBJECT-03'], 2)).toBe(
      'exam-marks-case-01-subject-03-v2',
    );
  });

  it('never copies free text, path traversal or PII to download filenames', () => {
    const inputs = [
      '../private',
      'Abdul Karim',
      'দ্বিতীয় শ্রেণি',
      'teacher@example.com',
      '/etc/passwd',
      'test\nset',
      'x'.repeat(101),
      '',
    ];
    for (const input of inputs) {
      const generated = scopedBasicReportName('exam-marks', ['exam', input], 1);
      expect(generated).toBe('exam-marks-scope-unavailable');
      if (input) expect(generated).not.toContain(input);
    }
  });

  it('fails safely on missing or invalid IDs and revision numbers', () => {
    expect(scopedBasicReportName('class-routine', [])).toBe('class-routine-scope-unavailable');
    expect(scopedBasicReportName('exam-marks', ['one', 'two', 'three'])).toBe(
      'exam-marks-scope-unavailable',
    );
    for (const revision of [0, -1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 54])
      expect(scopedBasicReportName('exam-marks', ['one'], revision)).toBe(
        'exam-marks-scope-unavailable',
      );
  });

  it('prevents overlong combined names even when each individual opaque ID is syntactically safe', () => {
    expect(
      scopedBasicReportName(
        'exam-marks',
        ['a'.repeat(36), 'b'.repeat(36)],
        Number.MAX_SAFE_INTEGER,
      ),
    ).toBe('exam-marks-scope-unavailable');
  });
});
