import { SecureCsvCodec } from '@school/integrations';
import { normalizeCsvDate } from './basic-opening-due-csv';

const headers = [
  'studentNumber',
  'givenName',
  'familyName',
  'guardianName',
  'phone',
  'roll',
  'admissionDate',
  'birthDate',
] as const;
export const officeStudentCsvHeader = headers.join(',');
export const officeStudentCsvTemplate =
  '\uFEFF' +
  officeStudentCsvHeader +
  '\r\n' +
  'N-001,আব্দুল্লাহ,রহমান,মোঃ করিম উদ্দিন,01711000001,1,2026-01-05,2018-03-12\r\n' +
  'N-002,ফাতিমা,আক্তার,মোঃ সেলিম মিয়া,01811000002,2,2026-01-05,2018-07-20\r\n';

export interface OfficeStudentCsvRow {
  studentNumber: string;
  givenName: string;
  familyName: string;
  guardianName: string;
  phone: string;
  roll: number;
  admissionDate: string;
  birthDate: string;
  sectionId: string;
}

export interface OfficeStudentCsvError {
  line: number;
  message: string;
}

export interface OfficeStudentCsvInspection {
  rows: OfficeStudentCsvRow[];
  errors: OfficeStudentCsvError[];
  headerError?: string;
}

export function inspectOfficeStudentCsv(
  source: string,
  sectionId: string,
): OfficeStudentCsvInspection {
  if (new TextEncoder().encode(source).length > 1024 * 1024) {
    return { rows: [], errors: [], headerError: 'CSV সর্বোচ্চ ১ MB।' };
  }
  if (!sectionId) {
    return { rows: [], errors: [], headerError: 'শ্রেণি-শাখা নির্বাচন করুন।' };
  }
  const codec = new SecureCsvCodec({
    maxBytes: 1024 * 1024,
    maxRows: 1001,
    maxColumns: headers.length,
  });
  let parsedRows: string[][];
  try {
    parsedRows = codec
      .parse(source)
      .map((row) => row.map((cell) => cell.trim()))
      .filter((row) => row.some(Boolean));
  } catch {
    return {
      rows: [],
      errors: [],
      headerError: 'CSV ফরম্যাট সঠিক নয় (কোটেশন বা কলাম যাচাই করুন)।',
    };
  }
  const head = parsedRows.shift();
  if (!head || head.join(',') !== officeStudentCsvHeader || !parsedRows.length) {
    return { rows: [], errors: [], headerError: 'CSV হেডার বা ডেটা সঠিক নয়।' };
  }
  const numbers = new Set<string>();
  const rolls = new Set<number>();
  const rows: OfficeStudentCsvRow[] = [];
  const errors: OfficeStudentCsvError[] = [];

  for (const [i, cells] of parsedRows.entries()) {
    const line = i + 2;
    if (cells.length !== headers.length) {
      errors.push({ line, message: `কলাম সংখ্যা ${headers.length}টি হতে হবে।` });
      continue;
    }
    const [
      studentNumber = '',
      givenName = '',
      familyName = '',
      guardianName = '',
      phone = '',
      rollText = '',
      admissionDateRaw = '',
      birthDateRaw = '',
    ] = cells;
    const roll = Number(rollText);
    const admissionDate = normalizeCsvDate(admissionDateRaw);
    const birthDate = birthDateRaw === '' ? '' : normalizeCsvDate(birthDateRaw);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/u.test(studentNumber)) {
      errors.push({ line, message: 'শিক্ষার্থী নম্বর ইংরেজি অক্ষর/সংখ্যায় হতে হবে (যেমন N-001)।' });
      continue;
    }
    if (!givenName || givenName.length > 120 || familyName.length > 120) {
      errors.push({ line, message: 'শিক্ষার্থীর নাম সঠিক হতে হবে।' });
      continue;
    }
    if (!guardianName || guardianName.length > 180) {
      errors.push({ line, message: 'অভিভাবকের নাম আবশ্যক।' });
      continue;
    }
    if (!/^[+]?[0-9]{7,16}$/u.test(phone)) {
      errors.push({ line, message: 'ফোন নম্বর ৭–১৬ অঙ্কের হতে হবে (যেমন 01711000001)।' });
      continue;
    }
    if (!/^\d+$/u.test(rollText) || !Number.isSafeInteger(roll) || roll <= 0 || roll > 2147483647) {
      errors.push({ line, message: 'রোল নম্বর সঠিক ধনাত্মক সংখ্যা হতে হবে।' });
      continue;
    }
    if (!admissionDate) {
      errors.push({
        line,
        message: 'ভর্তির তারিখ YYYY-MM-DD বা DD/MM/YYYY ফরম্যাটে সঠিক হতে হবে।',
      });
      continue;
    }
    if (birthDate === null || (birthDate !== '' && birthDate >= admissionDate)) {
      errors.push({ line, message: 'জন্মতারিখ সঠিক এবং ভর্তির তারিখের আগের হতে হবে।' });
      continue;
    }
    if (numbers.has(studentNumber.toLowerCase())) {
      errors.push({ line, message: `শিক্ষার্থী নম্বর ${studentNumber} ফাইলে একাধিকবার রয়েছে।` });
      continue;
    }
    if (rolls.has(roll)) {
      errors.push({ line, message: `রোল ${roll} ফাইলে একাধিকবার রয়েছে।` });
      continue;
    }
    numbers.add(studentNumber.toLowerCase());
    rolls.add(roll);
    rows.push({
      studentNumber,
      givenName,
      familyName,
      guardianName,
      phone,
      roll,
      admissionDate,
      birthDate,
      sectionId,
    });
  }
  return { rows, errors };
}

export function parseOfficeStudentCsv(source: string, sectionId: string): OfficeStudentCsvRow[] {
  const result = inspectOfficeStudentCsv(source, sectionId);
  if (result.headerError) throw new Error(result.headerError);
  if (result.errors.length > 0) {
    const first = result.errors[0]!;
    throw new Error('CSV সারি ' + first.line + ': ' + first.message);
  }
  return result.rows;
}

export async function officeStudentImportKey(studentNumber: string): Promise<string> {
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(studentNumber.toLowerCase()),
  );
  return (
    'office-import:' +
    Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('')
  );
}
