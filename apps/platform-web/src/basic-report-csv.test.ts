import { describe, it, expect } from 'vitest';
import { SecureCsvCodec } from '@school/integrations';
import { encodeBasicReport } from './basic-report-csv';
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
  it('neutralises spreadsheet formulas including whitespace and control prefixes', () => {
    const values = ['=1+1', ' +2', '\t=3', '\r@SUM(1)', '\u200B-2', '\u0000=3'];
    const result = new SecureCsvCodec().parse(encodeBasicReport([values]))[0];
    expect(result?.every((x) => x.startsWith("'"))).toBe(true);
  });
});
