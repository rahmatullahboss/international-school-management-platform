/** S07 calculation-only planner. Never issues or adjusts an invoice. */
export type FeeCadence = 'one-time' | 'weekly' | 'monthly' | 'quarterly' | 'annually';

/** A display helper, not a financial write authorization. */
export function feeCadenceLabel(frequency: string): string {
  switch (frequency) {
    case 'monthly':
      return 'মাসিক';
    case 'one-time':
      return 'এককালীন';
    case 'weekly':
      return 'সাপ্তাহিক';
    case 'quarterly':
      return 'প্রতি তিন মাসে';
    case 'annually':
      return 'বার্ষিক';
    case 'termly':
      return 'টার্মভিত্তিক';
    default:
      return 'অপরিচিত সময়সূচি';
  }
}

/**
 * Server-issued signed tenant admission only. Missing/false always preserves
 * the existing monthly/one-time live behaviour. UI state grants no DB rights.
 */
export function feeCadenceLiveWritable(
  frequency: string,
  recurringAllowed = false,
  termlyAllowed = false,
): boolean {
  return (
    frequency === 'monthly' ||
    frequency === 'one-time' ||
    (recurringAllowed === true &&
      (frequency === 'weekly' ||
        frequency === 'quarterly' ||
        frequency === 'annually' ||
        (frequency === 'termly' && termlyAllowed === true)))
  );
}

export type FeeOccurrence = Readonly<{
  serviceOn: string;
  dueOn: string;
  amountMinor: string;
}>;

export type FeeCadencePlan = Readonly<{
  occurrences: readonly FeeOccurrence[];
  count: number;
  totalMinor: string;
  endsOn: string;
}>;

const DAY_MS = 86_400_000;
const DAY_PATTERN = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/u;
const MAX_DAYS = 731;

function parseCalendarDate(input: string): number {
  if (!DAY_PATTERN.test(input)) throw Error('তারিখ YYYY-MM-DD আকারে দিন।');
  const timestamp = Date.parse(input + 'T00:00:00Z');
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== input)
    throw Error('অবৈধ ক্যালেন্ডার তারিখ।');
  return timestamp;
}

function dateISO(timestamp: number): string {
  const iso = new Date(timestamp).toISOString().slice(0, 10);
  if (!DAY_PATTERN.test(iso)) throw Error('পরিশোধের তারিখ ক্যালেন্ডারের সীমার বাইরে।');
  return iso;
}

/** Month/year anniversary anchored to the original day, never cumulative drift. */
function monthAnniversary(start: number, months: number): number {
  const original = new Date(start);
  const year = original.getUTCFullYear();
  const month = original.getUTCMonth();
  const anchorDay = original.getUTCDate();
  // Date.UTC treats years 0..99 as 1900..1999; setUTCFullYear avoids that normalization.
  const first = new Date(0);
  first.setUTCFullYear(year, month + months, 1);
  const y = first.getUTCFullYear();
  const m = first.getUTCMonth();
  const last = new Date(0);
  last.setUTCFullYear(y, m + 1, 0);
  const result = new Date(0);
  result.setUTCFullYear(y, m, Math.min(anchorDay, last.getUTCDate()));
  return result.getTime();
}

/**
 * Date-only recurring preview for fee policy discussions. It is deliberately
 * not a direct mapping to the current production monthly/one-time signed writer.
 */
export function previewFeeCadence(input: {
  startsOn: string;
  endsOn: string;
  frequency: FeeCadence;
  amountMinor: string;
  dueDays: number;
}): FeeCadencePlan {
  const start = parseCalendarDate(input.startsOn);
  const end = parseCalendarDate(input.endsOn);
  if ((end - start) / DAY_MS + 1 < 1 || (end - start) / DAY_MS + 1 > MAX_DAYS)
    throw Error('ফি পরিকল্পনার সময় ১–৭৩১ দিনের মধ্যে রাখুন।');
  if (!Number.isInteger(input.dueDays) || input.dueDays < 0 || input.dueDays > 365)
    throw Error('পরিশোধের সময় ০–৩৬৫ দিন নির্ধারণ করুন।');
  if (!/^\d{1,18}$/u.test(input.amountMinor) || BigInt(input.amountMinor) <= 0n)
    throw Error('ফি টাকার পরিমাণ সঠিক নয়।');
  if (!['one-time', 'weekly', 'monthly', 'quarterly', 'annually'].includes(input.frequency))
    throw Error('অসমর্থিত ফি-পুনরাবৃত্তি।');

  const occurrences: FeeOccurrence[] = [];
  const spanMonths =
    input.frequency === 'monthly'
      ? 1
      : input.frequency === 'quarterly'
        ? 3
        : input.frequency === 'annually'
          ? 12
          : 0;
  for (let ordinal = 0; ordinal <= MAX_DAYS; ordinal++) {
    const serviceDate =
      input.frequency === 'one-time'
        ? start
        : input.frequency === 'weekly'
          ? start + ordinal * 7 * DAY_MS
          : monthAnniversary(start, ordinal * spanMonths);
    if (serviceDate > end) break;
    occurrences.push({
      serviceOn: dateISO(serviceDate),
      dueOn: dateISO(serviceDate + input.dueDays * DAY_MS),
      amountMinor: input.amountMinor,
    });
    if (input.frequency === 'one-time') break;
  }
  if (!occurrences.length) throw Error('এই সময়ের মধ্যে ফি নির্ধারিত হয়নি।');
  return {
    occurrences,
    count: occurrences.length,
    totalMinor: (BigInt(input.amountMinor) * BigInt(occurrences.length)).toString(),
    endsOn: input.endsOn,
  };
}
