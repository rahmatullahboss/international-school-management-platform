import { SecureCsvCodec } from '@school/integrations';

function parseTakaToMinor(raw: string): string | null {
  const value = raw.trim();
  if (!/^\d+(?:\.\d{1,2})?$/u.test(value)) return null;
  const [whole = '0', frac = ''] = value.split('.');
  const minor = BigInt(whole) * 100n + BigInt(frac.padEnd(2, '0'));
  return minor > 0n ? minor.toString() : null;
}

const headers = ['roll', 'month', 'originalDueDate', 'amount', 'reference'] as const;
export const openingDueCsvHeader = headers.join(',');

export const openingDueCsvTemplate =
  '\uFEFF' +
  openingDueCsvHeader +
  '\r\n' +
  '1,2026-11,2026-11-15,1500,আগের খাতা পাতা ১২\r\n' +
  '2,2026-11,2026-11-15,1200.50,আগের খাতা পাতা ১২\r\n';

export interface OpeningDueSectionStudent {
  id: string;
  name: string;
  roll: number | null;
}

export interface OpeningDueCsvRow {
  line: number;
  studentId: string;
  studentName: string;
  roll: number;
  month: string;
  originalDueDate: string;
  amountMinor: string;
  reference: string;
}

export interface OpeningDueCsvError {
  line: number;
  message: string;
}

export interface OpeningDueCsvInspection {
  rows: OpeningDueCsvRow[];
  errors: OpeningDueCsvError[];
  totalMinor: string;
  headerError?: string;
}

export function normalizeCsvDate(raw: string): string | null {
  const value = raw.trim();
  let iso: string;
  if (/^\d{4}-\d{2}-\d{2}$/u.test(value)) {
    iso = value;
  } else {
    const dmy = /^(\d{2})[/-](\d{2})[/-](\d{4})$/u.exec(value);
    if (!dmy) return null;
    iso = `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  }
  const parsed = Date.parse(iso + 'T00:00:00Z');
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString().slice(0, 10) === iso ? iso : null;
}

export function inspectOpeningDueCsv(
  source: string,
  students: readonly OpeningDueSectionStudent[],
  openingCutover: string,
): OpeningDueCsvInspection {
  if (new TextEncoder().encode(source).length > 1024 * 1024) {
    return { rows: [], errors: [], totalMinor: '0', headerError: 'CSV সর্বোচ্চ ১ MB।' };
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
      totalMinor: '0',
      headerError: 'CSV ফরম্যাট সঠিক নয় (কোটেশন বা কলাম যাচাই করুন)।',
    };
  }
  const head = parsedRows.shift();
  if (!head || head.join(',') !== openingDueCsvHeader || !parsedRows.length) {
    return {
      rows: [],
      errors: [],
      totalMinor: '0',
      headerError: `CSV হেডার অবশ্যই "${openingDueCsvHeader}" হতে হবে এবং অন্তত ১টি সারি থাকতে হবে।`,
    };
  }

  const byRoll = new Map<number, OpeningDueSectionStudent[]>();
  for (const student of students) {
    if (student.roll === null) continue;
    const list = byRoll.get(student.roll) ?? [];
    list.push(student);
    byRoll.set(student.roll, list);
  }

  const rows: OpeningDueCsvRow[] = [];
  const errors: OpeningDueCsvError[] = [];
  const seen = new Set<string>();
  let total = 0n;

  for (const [index, cells] of parsedRows.entries()) {
    const line = index + 2;
    if (cells.length !== headers.length) {
      errors.push({ line, message: `কলাম সংখ্যা ${headers.length}টি হতে হবে।` });
      continue;
    }
    const [rollText = '', month = '', dueDateRaw = '', amountRaw = '', reference = ''] = cells;
    const roll = Number(rollText);
    if (!/^\d+$/u.test(rollText) || !Number.isSafeInteger(roll) || roll <= 0) {
      errors.push({ line, message: 'রোল নম্বর সঠিক ধনাত্মক সংখ্যা হতে হবে।' });
      continue;
    }
    const matched = byRoll.get(roll);
    if (!matched || matched.length === 0) {
      errors.push({ line, message: `এই শ্রেণি-শাখায় রোল ${roll} পাওয়া যায়নি।` });
      continue;
    }
    if (matched.length > 1) {
      errors.push({
        line,
        message: `রোল ${roll}-এ একাধিক শিক্ষার্থী পাওয়া গেছে; আলাদাভাবে যাচাই করুন।`,
      });
      continue;
    }
    const student = matched[0]!;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/u.test(month)) {
      errors.push({ line, message: 'মাস YYYY-MM ফরম্যাটে লিখুন (যেমন 2026-11)।' });
      continue;
    }
    const originalDueDate = normalizeCsvDate(dueDateRaw);
    if (!originalDueDate) {
      errors.push({ line, message: 'তারিখ YYYY-MM-DD বা DD/MM/YYYY ফরম্যাটে সঠিক হতে হবে।' });
      continue;
    }
    if (originalDueDate > openingCutover) {
      errors.push({
        line,
        message: `পরিশোধের তারিখ হিসাব শুরুর তারিখ (${openingCutover}) এর পর হতে পারবে না।`,
      });
      continue;
    }
    const amountMinor = parseTakaToMinor(amountRaw);
    if (!amountMinor || amountMinor === '0') {
      errors.push({ line, message: 'বকেয়ার পরিমাণ সঠিক ধনাত্মক টাকা হতে হবে।' });
      continue;
    }
    if (reference.length < 3 || reference.length > 160) {
      errors.push({ line, message: 'তালিকার সূত্র ৩ থেকে ১৬০ অক্ষরের মধ্যে হতে হবে।' });
      continue;
    }
    const dedupKey = `${student.id}:${month}`;
    if (seen.has(dedupKey)) {
      errors.push({ line, message: `রোল ${roll} ও মাস ${month} ফাইলে একাধিকবার রয়েছে।` });
      continue;
    }
    seen.add(dedupKey);
    total += BigInt(amountMinor);
    rows.push({
      line,
      studentId: student.id,
      studentName: student.name,
      roll,
      month,
      originalDueDate,
      amountMinor,
      reference,
    });
  }

  return { rows, errors, totalMinor: total.toString() };
}

export async function openingDueImportKey(
  scheduleId: string,
  studentId: string,
  month: string,
  originalDueDate: string,
): Promise<string> {
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${scheduleId}|${studentId}|${month}|${originalDueDate}`),
  );
  return (
    'opening-due-csv:' +
    Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('')
  );
}
