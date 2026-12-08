import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { readBasicJson } from './basic-json';
import {
  buildAcademicCalendarPreview,
  summarizeAcademicCalendarTerms,
  type AcademicCalendarPreview,
  type CalendarTermInterval,
  type CalendarTermSummary,
  type CalendarHoliday,
} from './school-calendar-plan';

const EMPTY_TERMS: readonly CalendarTermInterval[] = [];
const endpoint = '/auth/v1/school/instructional-calendar';
type PublishedCalendar = {
  id: string;
  yearId: string;
  state: string;
  version: number;
  weekends: number[];
  specialHolidays: CalendarHoliday[];
  days: number;
  closed: number;
};
type CalendarListReply = { ok: boolean; reason?: string; calendars?: PublishedCalendar[] };
const messages: Record<string, string> = {
  'permission-denied':
    'ক্যালেন্ডারের অনুমতি নেই। মূল Owner-এর MFA ঐচ্ছিক; অন্য Admin-এর AAL2 প্রয়োজন হতে পারে। সক্রিয় সেশন ও অনুমতি যাচাই করুন।',
  'tenant-admin-required': 'একাধিক ক্যাম্পাসের ক্যালেন্ডার কেন্দ্রীয় প্রশাসক নির্ধারণ করবেন।',
  'scope-not-found': 'এই শিক্ষাবর্ষ পাওয়া যায়নি। সেটিংস রিফ্রেশ করুন।',
  'revision-conflict': 'এই শিক্ষাবর্ষের ক্যালেন্ডার ইতিমধ্যে সংরক্ষিত। রিফ্রেশ করুন।',
  conflict: 'একই অনুরোধের সঙ্গে পরিবর্তন মিলেনি।',
  invalid: 'শিক্ষাবর্ষ, সাপ্তাহিক বন্ধ ও ছুটির তারিখ যাচাই করুন।',
  'no-change': 'কোনো পরিবর্তন পাওয়া যায়নি। নতুন সংস্করণ প্রকাশের আগে তথ্য বদলান।',
};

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
  yearId,
}: {
  startsOn: string;
  endsOn: string;
  terms?: readonly CalendarTermInterval[];
  yearId?: string | undefined;
}): ReactElement {
  const [weekends, setWeekends] = useState<number[]>([]);
  const [holidays, setHolidays] = useState<CalendarHoliday[]>([]);
  const [date, setDate] = useState('');
  const [label, setLabel] = useState('');
  const [message, setMessage] = useState('');
  const [published, setPublished] = useState<boolean | null>(null);
  const [activeVersion, setActiveVersion] = useState(0);
  const [editing, setEditing] = useState(false);
  const [amendmentReason, setAmendmentReason] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [serverError, setServerError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!yearId) {
      setActiveVersion(0);
      setEditing(false);
      setPublished(null);
      setServerError('');
      return;
    }
    const controller = new AbortController();
    setPublished(null);
    setEditing(false);
    setLoading(true);
    setServerError('');
    void (async () => {
      try {
        const response = await fetch(endpoint, {
          credentials: 'include',
          cache: 'no-store',
          signal: controller.signal,
        });
        const result = await readBasicJson<CalendarListReply>(response);
        if (!response.ok || result.ok !== true || !Array.isArray(result.calendars))
          throw Error(messages[result.reason ?? ''] ?? 'প্রকাশিত ক্যালেন্ডার যাচাই করা যায়নি।');
        if (!controller.signal.aborted) {
          const saved = result.calendars.find((calendar) => calendar.yearId === yearId);
          if (saved) {
            if (!Array.isArray(saved.weekends) || !Array.isArray(saved.specialHolidays))
              throw Error('প্রকাশিত ক্যালেন্ডারের তথ্য যাচাই করা যায়নি।');
            const source = buildAcademicCalendarPreview(
              startsOn,
              endsOn,
              saved.weekends,
              saved.specialHolidays,
            );
            if (saved.days !== source.totalDays || saved.closed !== source.closedDays)
              throw Error('প্রকাশিত ক্যালেন্ডারের দিনের হিসাব মেলেনি।');
            setWeekends([...saved.weekends]);
            setHolidays([...saved.specialHolidays]);
            setActiveVersion(saved.version);
          }
          if (!saved) setActiveVersion(0);
          setPublished(Boolean(saved));
        }
      } catch (cause) {
        if (!controller.signal.aborted)
          setServerError(
            cause instanceof Error ? cause.message : 'প্রকাশিত ক্যালেন্ডার যাচাই করা যায়নি।',
          );
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [yearId, startsOn, endsOn, reload]);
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

  async function publish(): Promise<void> {
    if (!yearId || published !== false || loading || saving || serverError || !preview) return;
    if (
      !window.confirm(
        'এই শিক্ষাবর্ষের সাপ্তাহিক বন্ধ ও বিশেষ ছুটির তারিখ স্থায়ীভাবে প্রকাশ করবেন? প্রকাশিত ক্যালেন্ডার সরাসরি পরিবর্তন করা যাবে না। বিদ্যমান হাজিরা, রুটিন ও ফলাফল পরিবর্তন হবে না।',
      )
    )
      return;
    setSaving(true);
    setNotice('');
    setServerError('');
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': 'school-calendar:' + crypto.randomUUID(),
        },
        body: JSON.stringify({
          action: 'publish',
          yearId,
          weekends,
          holidays,
          expectedVersion: 0,
        }),
      });
      const result = await readBasicJson<{ ok: boolean; reason?: string; id?: string }>(response);
      if (!response.ok || result.ok !== true || typeof result.id !== 'string')
        throw Error(messages[result.reason ?? ''] ?? 'ক্যালেন্ডার প্রকাশ করা যায়নি।');
      setPublished(true);
      setNotice(
        'শিক্ষাবর্ষের ক্যালেন্ডার প্রকাশিত হয়েছে। পুরোনো হাজিরা, রুটিন ও ফলাফল অপরিবর্তিত রয়েছে।',
      );
    } catch (cause) {
      setServerError(cause instanceof Error ? cause.message : 'ক্যালেন্ডার প্রকাশ করা যায়নি।');
    } finally {
      setSaving(false);
    }
  }

  async function amend(): Promise<void> {
    const reason = amendmentReason.trim();
    if (
      !yearId ||
      published !== true ||
      !editing ||
      loading ||
      saving ||
      serverError ||
      !preview ||
      activeVersion < 1 ||
      reason.length < 10 ||
      reason.length > 500
    )
      return;
    if (
      !window.confirm(
        'প্রকাশিত ক্যালেন্ডারের নতুন সংস্করণ তৈরি করবেন? আগের সংস্করণ ও দিনের তথ্য অক্ষত থাকবে। পুরোনো হাজিরা, রুটিন ও পরীক্ষার রেকর্ড পরিবর্তন হবে না।',
      )
    )
      return;
    setSaving(true);
    setServerError('');
    setNotice('');
    try {
      const response = await fetch('/auth/v1/school/calendar-amendment', {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': 'school-calendar-amendment:' + crypto.randomUUID(),
        },
        body: JSON.stringify({
          action: 'amend',
          yearId,
          weekends,
          holidays,
          expectedVersion: activeVersion,
          reason,
        }),
      });
      const result = await readBasicJson<{
        ok: boolean;
        reason?: string;
        id?: string;
        version?: number;
      }>(response);
      if (
        !response.ok ||
        result.ok !== true ||
        typeof result.id !== 'string' ||
        typeof result.version !== 'number' ||
        result.version !== activeVersion + 1
      )
        throw Error(
          messages[result.reason ?? ''] ?? 'ক্যালেন্ডারের নতুন সংস্করণ প্রকাশ করা যায়নি।',
        );
      setActiveVersion(result.version);
      setEditing(false);
      setAmendmentReason('');
      setNotice(
        'ক্যালেন্ডারের নতুন সংস্করণ প্রকাশিত হয়েছে। আগের সংস্করণ, হাজিরা, রুটিন ও ফলাফল অপরিবর্তিত আছে।',
      );
      setReload((value) => value + 1);
    } catch (cause) {
      setServerError(
        cause instanceof Error ? cause.message : 'ক্যালেন্ডারের নতুন সংস্করণ প্রকাশ করা যায়নি।',
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <details className="wizard-calendar-preview">
      <summary>সাপ্তাহিক বন্ধ ও বিশেষ ছুটির দিন — পরিকল্পনার প্রিভিউ</summary>
      <p className="wizard-note" role="status">
        এটি কেবল খসড়া পরিকল্পনা।{' '}
        <strong>প্রকাশ না করা পর্যন্ত বন্ধের দিনগুলো সার্ভারে সংরক্ষিত হবে না।</strong>
        শিক্ষাবর্ষ/টার্ম সংরক্ষণ থেকে ক্যালেন্ডার প্রকাশ আলাদা। সংশোধন হলে আগের প্রকাশিত সংস্করণ
        অপরিবর্তিত থেকে নতুন সংস্করণ তৈরি হবে; বিদ্যমান হাজিরা, রুটিন ও ফলাফল বদলাবে না।
      </p>
      <fieldset disabled={published === true && !editing}>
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
      <fieldset disabled={published === true && !editing}>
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
      <div className="wizard-calendar-publication">
        {!yearId ? (
          <p className="wizard-note">ক্যালেন্ডার প্রকাশ করতে আগে শিক্ষাবর্ষ সংরক্ষণ করুন।</p>
        ) : loading ? (
          <p role="status">প্রকাশিত ক্যালেন্ডারের অবস্থা যাচাই হচ্ছে…</p>
        ) : published === true ? (
          <>
            <p role="status">
              এই শিক্ষাবর্ষের ক্যালেন্ডার ইতিমধ্যে প্রকাশিত। বর্তমান সংস্করণ{' '}
              {activeVersion.toLocaleString('bn-BD')}। পুরোনো নীতি সরাসরি সম্পাদনা করা যায় না।
            </p>
            {editing ? (
              <div className="wizard-calendar-amendment">
                <p className="wizard-note">
                  পরিবর্তিত সাপ্তাহিক বন্ধ ও বিশেষ ছুটি বেছে নিন। নতুন সংস্করণ প্রকাশ করলে আগের
                  সংস্করণ এবং ঐতিহাসিক শিক্ষা-রেকর্ড অক্ষত থাকবে।
                </p>
                <label>
                  সংশোধনের কারণ (কমপক্ষে ১০ অক্ষর)
                  <textarea
                    value={amendmentReason}
                    rows={3}
                    maxLength={500}
                    onChange={(event) => setAmendmentReason(event.target.value)}
                  />
                </label>
                <button
                  type="button"
                  disabled={
                    !preview || saving || amendmentReason.trim().length < 10 || Boolean(serverError)
                  }
                  onClick={() => void amend()}
                >
                  {saving ? 'নতুন সংস্করণ প্রকাশ হচ্ছে…' : 'সংশোধিত সংস্করণ প্রকাশ করুন'}
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    setEditing(false);
                    setAmendmentReason('');
                    setReload((value) => value + 1);
                  }}
                >
                  সংশোধন বাতিল
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={saving || Boolean(serverError)}
                onClick={() => {
                  setEditing(true);
                  setAmendmentReason('');
                }}
              >
                ক্যালেন্ডার সংশোধন করুন (নতুন সংস্করণ)
              </button>
            )}
          </>
        ) : published === false && !serverError ? (
          <button type="button" disabled={!preview || saving} onClick={() => void publish()}>
            {saving ? 'ক্যালেন্ডার প্রকাশ হচ্ছে…' : 'এই শিক্ষাবর্ষের ক্যালেন্ডার প্রকাশ করুন'}
          </button>
        ) : null}
        {notice ? <p role="status">{notice}</p> : null}
        {serverError ? (
          <>
            <p role="alert">{serverError}</p>
            {serverError === messages['permission-denied'] ? (
              <p className="wizard-note">
                মূল Owner MFA ছাড়াই নিজের বিদ্যালয়ের ক্যালেন্ডার প্রকাশ করতে পারেন। পুনরায় লগইন করে
                অনুমতি যাচাই করুন। অন্য Admin-এর জন্য{' '}
                <a href="/account-security">ঐচ্ছিক MFA সেটিংস</a> কাজে আসতে পারে; MFA চালু করলেই
                অন্য ব্যবহারকারীর অনুমতি বৃদ্ধি পাবে না।
              </p>
            ) : null}
            <button type="button" onClick={() => setReload((value) => value + 1)}>
              প্রকাশিত ক্যালেন্ডার আবার যাচাই করুন
            </button>
          </>
        ) : null}
      </div>
    </details>
  );
}
