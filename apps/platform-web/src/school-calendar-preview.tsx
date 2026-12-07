import { useMemo, useState, type ReactElement } from 'react';
import {
  buildAcademicCalendarPreview,
  summarizeAcademicCalendarTerms,
  type AcademicCalendarPreview,
  type CalendarTermInterval,
  type CalendarTermSummary,
  type CalendarHoliday,
} from './school-calendar-plan';

const EMPTY_TERMS: readonly CalendarTermInterval[] = [];

const WEEKDAYS = [
  'রবিবার',
  'সোমবার',
  'মঙ্গলবার',
  'বুধবার',
  'বৃহস্পতিবার',
  'শুক্রবার',
  'শনিবার',
] as const;

/**
 * S06 draft planner only. Deliberately has no write endpoint or implicit
 * persistence until the signed calendar-day publication workflow is admitted.
 */
export function SchoolCalendarPreview({
  startsOn,
  endsOn,
  terms = EMPTY_TERMS,
}: {
  startsOn: string;
  endsOn: string;
  terms?: readonly CalendarTermInterval[];
}): ReactElement {
  const [weekends, setWeekends] = useState<number[]>([]);
  const [holidays, setHolidays] = useState<CalendarHoliday[]>([]);
  const [date, setDate] = useState('');
  const [label, setLabel] = useState('');
  const [message, setMessage] = useState('');
  const { preview, termSummaries, error } = useMemo((): {
    preview: AcademicCalendarPreview | undefined;
    termSummaries: readonly CalendarTermSummary[];
    error: string;
  } => {
    try {
      const plan = buildAcademicCalendarPreview(startsOn, endsOn, weekends, holidays);
      return {
        preview: plan,
        termSummaries: summarizeAcademicCalendarTerms(plan, terms),
        error: '',
      };
    } catch (cause) {
      return {
        preview: undefined,
        termSummaries: [],
        error: cause instanceof Error ? cause.message : 'ক্যালেন্ডারের তারিখ যাচাই করুন।',
      };
    }
  }, [startsOn, endsOn, weekends, holidays, terms]);

  function addHoliday(): void {
    try {
      // Reuse exactly the same bounded validation before accepting the draft.
      buildAcademicCalendarPreview(startsOn, endsOn, weekends, [
        ...holidays,
        { date, label: label.trim() },
      ]);
      setHolidays((current) => [...current, { date, label: label.trim() }]);
      setDate('');
      setLabel('');
      setMessage('');
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : 'ছুটির তথ্য যাচাই করুন।');
    }
  }

  return (
    <details className="wizard-calendar-preview">
      <summary>সাপ্তাহিক বন্ধ ও বিশেষ ছুটির দিন — পরিকল্পনার প্রিভিউ</summary>
      <p className="wizard-note" role="status">
        এটি কেবল খসড়া পরিকল্পনা। <strong>বন্ধের দিনগুলো এখনো সার্ভারে সংরক্ষিত হবে না।</strong>
        শিক্ষাবর্ষ/টার্ম সংরক্ষণ থেকে এটি আলাদা; পূর্ণ ক্যালেন্ডার প্রকাশের ব্যবস্থা প্রস্তুত হলে
        অনুমোদিত অ্যাকাউন্ট থেকে সংরক্ষণ করা যাবে।
      </p>
      <fieldset>
        <legend>প্রতি সপ্তাহে কোন দিনগুলো বন্ধ?</legend>
        <p className="wizard-note">
          কোনো দিন স্বয়ংক্রিয়ভাবে নির্বাচন করা হয়নি; প্রতিষ্ঠান অনুযায়ী বন্ধের দিন বেছে নিন।
        </p>
        <div className="wizard-choices">
          {WEEKDAYS.map((name, day) => (
            <label key={name} className="wizard-choice">
              <input
                type="checkbox"
                checked={weekends.includes(day)}
                onChange={() =>
                  setWeekends((current) =>
                    current.includes(day)
                      ? current.filter((value) => value !== day)
                      : [...current, day].sort((a, b) => a - b),
                  )
                }
              />
              {name}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>বিশেষ বন্ধের দিন যোগ করুন (ঐচ্ছিক)</legend>
        <div className="wizard-fields">
          <label>
            ছুটির তারিখ
            <input
              type="date"
              value={date}
              min={startsOn || undefined}
              max={endsOn || undefined}
              onChange={(event) => setDate(event.target.value)}
            />
          </label>
          <label>
            ছুটির নাম
            <input
              value={label}
              maxLength={120}
              placeholder="যেমন: বার্ষিক ছুটি"
              onChange={(event) => setLabel(event.target.value)}
            />
          </label>
        </div>
        <button type="button" onClick={addHoliday}>
          + বিশেষ ছুটি যোগ করুন
        </button>
        {message ? <p role="alert">{message}</p> : null}
        {holidays.length ? (
          <ul className="wizard-calendar-holidays" aria-label="খসড়া ছুটির তালিকা">
            {holidays.map((holiday) => (
              <li key={holiday.date}>
                <span>
                  {holiday.date} · {holiday.label}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setHolidays((current) => current.filter((item) => item.date !== holiday.date))
                  }
                  aria-label={`${holiday.date} ছুটি বাদ দিন`}
                >
                  বাদ দিন
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </fieldset>
      {error ? (
        <p className="wizard-note" role="alert">
          {error}
        </p>
      ) : preview ? (
        <div className="wizard-info" aria-label="ক্যালেন্ডার পরিকল্পনার সারাংশ">
          <strong>এই শিক্ষাবর্ষের খসড়া হিসাব</strong>
          <p>
            মোট {preview.totalDays.toLocaleString('bn-BD')} দিন · পাঠদান{' '}
            {preview.instructionalDays.toLocaleString('bn-BD')} দিন · বন্ধ{' '}
            {preview.closedDays.toLocaleString('bn-BD')} দিন
          </p>
          <p>
            সাপ্তাহিক বন্ধ {preview.weekendClosures.toLocaleString('bn-BD')} দিন · বিশেষ ছুটি{' '}
            {preview.holidayClosures.toLocaleString('bn-BD')} দিন (একই দিনে দুটো হলে একবার গণনা)
          </p>
          {termSummaries.length ? (
            <ul className="wizard-calendar-terms" aria-label="টার্মভিত্তিক পাঠদানের দিন">
              {termSummaries.map((term) => (
                <li key={term.sequence}>
                  টার্ম {term.sequence.toLocaleString('bn-BD')}: পাঠদান{' '}
                  {term.instructionalDays.toLocaleString('bn-BD')} দিন · বন্ধ{' '}
                  {term.closedDays.toLocaleString('bn-BD')} দিন
                </li>
              ))}
            </ul>
          ) : null}
          <p className="wizard-note">
            এই খসড়া ফল দিয়ে উপস্থিতি, পরীক্ষার সময়সূচি বা বিদ্যমান শিক্ষা-রেকর্ড পরিবর্তন করা হবে
            না।
          </p>
        </div>
      ) : null}
    </details>
  );
}
