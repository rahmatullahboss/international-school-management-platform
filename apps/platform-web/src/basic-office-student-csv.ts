import { SecureCsvCodec } from '@school/integrations';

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
export function parseOfficeStudentCsv(source: string, sectionId: string): OfficeStudentCsvRow[] {
  if (new TextEncoder().encode(source).length > 1024 * 1024) throw new Error('CSV সর্বোচ্চ ১ MB।');
  if (!sectionId) throw new Error('শ্রেণি-শাখা নির্বাচন করুন।');
  const codec = new SecureCsvCodec({
    maxBytes: 1024 * 1024,
    maxRows: 1001,
    maxColumns: headers.length,
  });
  const rows = codec
    .parse(source)
    .map((row) => row.map((cell) => cell.trim()))
    .filter((row) => row.some(Boolean));
  const head = rows.shift();
  if (!head || head.join(',') !== officeStudentCsvHeader || !rows.length)
    throw new Error('CSV হেডার বা ডেটা সঠিক নয়।');
  const numbers = new Set<string>();
  const rolls = new Set<number>();
  const validDate = (s: string) =>
    /^\d{4}-\d{2}-\d{2}$/u.test(s) &&
    Number.isFinite(Date.parse(s + 'T00:00:00Z')) &&
    new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
  return rows.map((cells, i) => {
    const [
      studentNumber = '',
      givenName = '',
      familyName = '',
      guardianName = '',
      phone = '',
      rollText = '',
      admissionDate = '',
      birthDate = '',
    ] = cells;
    const roll = Number(rollText);
    if (
      cells.length !== headers.length ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/u.test(studentNumber) ||
      !givenName ||
      givenName.length > 120 ||
      familyName.length > 120 ||
      !guardianName ||
      guardianName.length > 180 ||
      !/^[+]?[0-9]{7,16}$/u.test(phone) ||
      !/^\d+$/u.test(rollText) ||
      !Number.isSafeInteger(roll) ||
      roll <= 0 ||
      roll > 2147483647 ||
      !validDate(admissionDate) ||
      (birthDate !== '' && (!validDate(birthDate) || birthDate >= admissionDate)) ||
      numbers.has(studentNumber.toLowerCase()) ||
      rolls.has(roll)
    )
      throw new Error('CSV সারি ' + (i + 2) + ': তথ্য বা নম্বর/রোল যাচাই করুন।');
    numbers.add(studentNumber.toLowerCase());
    rolls.add(roll);
    return {
      studentNumber,
      givenName,
      familyName,
      guardianName,
      phone,
      roll,
      admissionDate,
      birthDate,
      sectionId,
    };
  });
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
