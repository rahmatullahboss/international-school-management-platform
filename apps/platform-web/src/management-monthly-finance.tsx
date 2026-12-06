import { useEffect, useState } from 'react';
import { endpoint, money } from './finance-summary-shared';
import { readBasicJson } from './basic-json';

type Month = { month: string; incomeMinor: string; expenseMinor: string };
type Trend = { reportMonth: string; asOf: string; months: Month[] };
const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;
const minorPattern = /^-?\d+$/;

export function parseMonthlyTrend(value: unknown, requested: string): Trend | undefined {
  if (!value || typeof value !== 'object') return;
  const v = value as Partial<Trend> & { ok?: unknown };
  if (
    v.ok !== true ||
    v.reportMonth !== requested ||
    !monthPattern.test(requested) ||
    typeof v.asOf !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(v.asOf) ||
    v.asOf.slice(0, 7) < requested ||
    !Array.isArray(v.months) ||
    v.months.length !== 6
  )
    return;
  const [year, month] = requested.split('-').map(Number);
  if (year! < 2) return;
  for (let i = 0; i < 6; i++) {
    const row = v.months[i];
    const index = year! * 12 + month! - 1 - (5 - i);
    const expected =
      String(Math.floor(index / 12)).padStart(4, '0') +
      '-' +
      String((index % 12) + 1).padStart(2, '0');
    if (
      !row ||
      row.month !== expected ||
      typeof row.incomeMinor !== 'string' ||
      !minorPattern.test(row.incomeMinor) ||
      typeof row.expenseMinor !== 'string' ||
      !minorPattern.test(row.expenseMinor)
    )
      return;
  }
  return { reportMonth: requested, asOf: v.asOf, months: v.months };
}

export function monthlyBarWidths(months: Month[]) {
  const abs = (n: bigint) => (n < 0n ? -n : n);
  const values = months.flatMap((row) => [BigInt(row.incomeMinor), BigInt(row.expenseMinor)]);
  const max = values.reduce((m, n) => (abs(n) > m ? abs(n) : m), 0n);
  return values.map((n) => (max === 0n ? 0 : Number((abs(n) * 10000n) / max) / 100));
}

/** Read-only six-month trend, scoped by the same server permissions as daily expenses. */
export function ManagementMonthlyFinance({ reportDate }: { reportDate: string }) {
  const month = reportDate.slice(0, 7);
  const [trend, setTrend] = useState<Trend>();
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const c = new AbortController();
    setTrend(undefined);
    setError(false);
    if (!monthPattern.test(month)) {
      setError(true);
      return () => c.abort();
    }
    void fetch(endpoint + '?' + new URLSearchParams({ month }).toString(), {
      credentials: 'include',
      cache: 'no-store',
      signal: c.signal,
    })
      .then(async (r) => {
        const data = r.ok ? parseMonthlyTrend(await readBasicJson<unknown>(r), month) : undefined;
        if (!data) throw Error('monthly-unavailable');
        if (!c.signal.aborted) setTrend(data);
      })
      .catch(() => {
        if (!c.signal.aborted) setError(true);
      });
    return () => c.abort();
  }, [month, revision]);
  const shown = trend?.reportMonth === month ? trend : undefined;
  const widths = shown ? monthlyBarWidths(shown.months) : [];
  return (
    <section
      className="management-ledger-comparison management-monthly-finance"
      aria-label="মাসভিত্তিক আয়-ব্যয়"
    >
      <header>
        <h3>গত ছয় মাসের আয়-ব্যয়</h3>
        <button
          type="button"
          aria-label="মাসিক হিসাব রিফ্রেশ"
          onClick={() => setRevision((v) => v + 1)}
        >
          রিফ্রেশ
        </button>
      </header>
      {shown ? (
        <>
          <p className="management-list-count">
            পোস্ট করা লেজার হিসাব · {shown.asOf} পর্যন্ত। চলতি মাস আংশিক হতে পারে।
          </p>
          {shown.months.map((row, i) => (
            <div key={row.month} className="management-monthly-row">
              <strong>{row.month}</strong>
              <div className="management-ledger-row">
                <div>
                  <span>আয়</span>
                  <strong>{money(row.incomeMinor)}</strong>
                </div>
                <div className="management-ledger-track" aria-hidden="true">
                  <span data-kind="income" style={{ width: widths[i * 2] + '%' }} />
                </div>
              </div>
              <div className="management-ledger-row">
                <div>
                  <span>ব্যয়</span>
                  <strong>{money(row.expenseMinor)}</strong>
                </div>
                <div className="management-ledger-track" aria-hidden="true">
                  <span data-kind="expense" style={{ width: widths[i * 2 + 1] + '%' }} />
                </div>
              </div>
            </div>
          ))}
          <p className="management-list-count">
            বারের দৈর্ঘ্য একই স্কেলে পরিমাণের তুলনা; ঋণাত্মক অঙ্ক সংশোধিত লেজার ফল নির্দেশ করে।
          </p>
        </>
      ) : (
        <p role="status">
          {error ? 'মাসিক হিসাব পাওয়া যায়নি। পুনরায় চেষ্টা করুন।' : 'মাসিক হিসাব লোড হচ্ছে…'}
        </p>
      )}
    </section>
  );
}
