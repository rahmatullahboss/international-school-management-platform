/**
 * Pure, read-only S06 date planning. This has no side effects and is not the
 * canonical calendar writer. All date arithmetic is UTC calendar-day based.
 */
export type CalendarHoliday = Readonly<{ date: string; label: string }>;

export type CalendarPlanDay = Readonly<{
  date: string;
  weekday: number; // JavaScript/ISO convention: Sunday=0, Saturday=6
  instructional: boolean;
  kind: 'instructional' | 'weekend' | 'holiday';
  label: string | null;
}>;

export type CalendarTermInterval = Readonly<{
  sequence: number;
  startsOn: string;
  endsOn: string;
}>;

export type CalendarTermSummary = Readonly<{
  sequence: number;
  totalDays: number;
  instructionalDays: number;
  closedDays: number;
}>;

export type AcademicCalendarPreview = Readonly<{
  start: string;
  end: string;
  totalDays: number;
  instructionalDays: number;
  closedDays: number;
  weekendClosures: number;
  holidayClosures: number;
  days: readonly CalendarPlanDay[];
}>;

const MS_PER_DAY = 86_400_000;
const MAX_CALENDAR_DAYS = 731;
const MAX_HOLIDAYS = 100;
const ISO_DAY = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/u;

function parseDay(day: string): number {
  if (!ISO_DAY.test(day)) throw new Error('তারিখ YYYY-MM-DD আকারে লিখুন।');
  const value = Date.parse(day + 'T00:00:00Z');
  if (!Number.isFinite(value) || new Date(value).toISOString().slice(0, 10) !== day)
    throw new Error('অবৈধ ক্যালেন্ডার তারিখ পাওয়া গেছে।');
  return value;
}

const iso = (value: number) => new Date(value).toISOString().slice(0, 10);

export function buildAcademicCalendarPreview(
  start: string,
  end: string,
  weekendDays: readonly number[],
  holidays: readonly CalendarHoliday[],
): AcademicCalendarPreview {
  const from = parseDay(start);
  const to = parseDay(end);
  const total = (to - from) / MS_PER_DAY + 1;
  if (!Number.isInteger(total) || total < 1 || total > MAX_CALENDAR_DAYS)
    throw new Error('শিক্ষাবর্ষের তারিখ ১–৭৩১ দিনের মধ্যে রাখুন।');
  if (
    !Array.isArray(weekendDays) ||
    weekendDays.length > 7 ||
    weekendDays.some((day) => !Number.isInteger(day) || day < 0 || day > 6) ||
    new Set(weekendDays).size !== weekendDays.length
  )
    throw new Error('সাপ্তাহিক বন্ধের দিনগুলো যাচাই করুন।');
  if (!Array.isArray(holidays) || holidays.length > MAX_HOLIDAYS)
    throw new Error('একটি শিক্ষাবর্ষে সর্বোচ্চ ১০০টি বিশেষ ছুটি পরিকল্পনা করা যাবে।');

  const holidayLabels = new Map<string, string>();
  for (const holiday of holidays as readonly CalendarHoliday[]) {
    if (
      !holiday ||
      typeof holiday.date !== 'string' ||
      typeof holiday.label !== 'string' ||
      holiday.label.trim() !== holiday.label ||
      holiday.label.length < 1 ||
      holiday.label.length > 120 ||
      [...holiday.label].some(
        (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
      )
    )
      throw new Error('ছুটির নাম ও তারিখ যাচাই করুন।');
    const day = parseDay(holiday.date);
    if (day < from || day > to || holidayLabels.has(holiday.date))
      throw new Error('একই তারিখের ছুটি পুনরাবৃত্তি করবেন না এবং শিক্ষাবর্ষের মধ্যে রাখুন।');
    holidayLabels.set(holiday.date, holiday.label);
  }

  const weekends = new Set(weekendDays);
  let instructionalDays = 0;
  let weekendClosures = 0;
  let holidayClosures = 0;
  const days: CalendarPlanDay[] = [];
  for (let offset = 0; offset < total; offset++) {
    const timestamp = from + offset * MS_PER_DAY;
    const date = iso(timestamp);
    const weekday = new Date(timestamp).getUTCDay();
    const holidayLabel = holidayLabels.get(date) ?? null;
    const kind =
      holidayLabel !== null ? 'holiday' : weekends.has(weekday) ? 'weekend' : 'instructional';
    if (kind === 'instructional') instructionalDays++;
    if (kind === 'weekend') weekendClosures++;
    if (kind === 'holiday') holidayClosures++;
    days.push({
      date,
      weekday,
      kind,
      instructional: kind === 'instructional',
      label: holidayLabel,
    });
  }
  return {
    start,
    end,
    totalDays: total,
    instructionalDays,
    closedDays: total - instructionalDays,
    weekendClosures,
    holidayClosures,
    days,
  };
}

/** Calculate a term-by-term breakdown from the *same* calendar-day snapshot. */
export function summarizeAcademicCalendarTerms(
  preview: AcademicCalendarPreview,
  terms: readonly CalendarTermInterval[],
): readonly CalendarTermSummary[] {
  if (terms.length > 12) throw Error('সর্বোচ্চ ১২টি টার্ম প্রিভিউ করা যাবে।');
  if (terms.length === 0) return [];
  const ordered = [...terms].sort((a, b) => a.sequence - b.sequence);
  const yearEnd = parseDay(preview.end);
  let expectedStart = parseDay(preview.start);
  const result: CalendarTermSummary[] = [];
  for (const [index, term] of ordered.entries()) {
    if (!term || term.sequence !== index + 1) throw Error('টার্ম ক্রম ঠিক নেই।');
    const start = parseDay(term.startsOn);
    const end = parseDay(term.endsOn);
    if (start !== expectedStart || end < start || end > yearEnd)
      throw Error('টার্মের তারিখে ফাঁক, মিল বা শিক্ষাবর্ষের বাইরের দিন রয়েছে।');
    const matchedDays = preview.days.filter(
      (day) => day.date >= term.startsOn && day.date <= term.endsOn,
    );
    const instructionalDays = matchedDays.filter((day) => day.instructional).length;
    const totalDays = matchedDays.length;
    result.push({
      sequence: term.sequence,
      totalDays,
      instructionalDays,
      closedDays: totalDays - instructionalDays,
    });
    expectedStart = end + MS_PER_DAY;
  }
  if (expectedStart !== yearEnd + MS_PER_DAY)
    throw Error('টার্ম পরিকল্পনায় শিক্ষাবর্ষের কিছু দিন বাদ পড়েছে।');
  return result;
}
