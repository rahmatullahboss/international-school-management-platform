import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SecureCsvCodec } from '@school/integrations';
import { encodeBasicReport, ReportCsv } from './basic-report-csv';
describe('Basic CSV export', () => {
  it('round trips Bengali data and quoted comma, newline and quote', () => {
    const result = encodeBasicReport([
      ['Name', 'Text'],
      ['বাংলা', 'a,b"c\r\nd'],
    ]);
    expect(result.startsWith('\uFEFF')).toBe(true);
    expect(new SecureCsvCodec().parse(result)).toEqual([
      ['Name', 'Text'],
      ['বাংলা', 'a,b"c\nd'],
    ]);
  });
  it('clarifies that the export contains only the displayed rows', () => {
    const html = renderToStaticMarkup(
      createElement(ReportCsv, { name: 'current-list', rows: [['Name'], ['প্রথম'], ['দ্বিতীয়']] }),
    );
    expect(html).toContain('শুধু এই তালিকার ২টি সারি');
    expect(html).not.toContain('disabled=""');
    const empty = renderToStaticMarkup(
      createElement(ReportCsv, { name: 'current-list', rows: [['Name']] }),
    );
    expect(empty).toContain('CSV রপ্তানির মতো তথ্য নেই');
    expect(empty).toContain('disabled=""');
  });
  it('neutralises spreadsheet formulas including whitespace and control prefixes', () => {
    const values = ['=1+1', ' +2', '\t=3', '\r@SUM(1)', '\u200B-2', '\u0000=3'];
    const result = new SecureCsvCodec().parse(encodeBasicReport([values]))[0];
    expect(result?.every((x) => x.startsWith("'"))).toBe(true);
  });
});
