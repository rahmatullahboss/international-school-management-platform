import { readBasicJson } from './basic-json';
import { useEffect, useState, type ReactElement } from 'react';
import { endpoint, money, type Totals } from './finance-summary-shared';
import { ManagementMonthlyFinance } from './management-monthly-finance';
export function financeReadFailure(
  status: number,
  reason?: string,
): 'setup' | 'permission' | 'session' | 'unavailable' {
  if (status === 401 || reason === 'session-inactive') return 'session';
  if (status === 403 || reason === 'permission-denied') return 'permission';
  if (reason === 'posting-config-required' || reason === 'opening-period-required') return 'setup';
  return 'unavailable';
}
/** Relative bar lengths use exact minor-unit arithmetic and are not percentages of profit. */
export function ledgerComparison(incomeMinor: string, expenseMinor: string) {
  const income = BigInt(incomeMinor);
  const expense = BigInt(expenseMinor);
  const magnitude = (n: bigint) => (n < 0n ? -n : n);
  const a = magnitude(income);
  const b = magnitude(expense);
  const max = a > b ? a : b;
  return {
    incomeWidth: max === 0n ? 0 : Number((a * 10000n) / max) / 100,
    expenseWidth: max === 0n ? 0 : Number((b * 10000n) / max) / 100,
    difference: income - expense,
  };
}

export function ManagementLedgerComparison({
  totals,
}: {
  totals: Pick<Totals, 'incomeMinor' | 'expenseMinor'>;
}): ReactElement {
  const chart = ledgerComparison(totals.incomeMinor, totals.expenseMinor);
  return (
    <section className="management-ledger-comparison" aria-label="দৈনিক লেজার আয়-ব্যয়ের তুলনা">
      <h3>দৈনিক আয়-ব্যয়ের তুলনা</h3>
      {(
        [
          ['আয়', totals.incomeMinor, chart.incomeWidth, 'income'],
          ['ব্যয়', totals.expenseMinor, chart.expenseWidth, 'expense'],
        ] as const
      ).map(([label, amount, width, kind]) => (
        <div className="management-ledger-row" key={kind}>
          <div>
            <span>{label}</span>
            <strong>{money(amount)}</strong>
          </div>
          <div className="management-ledger-track" aria-hidden="true">
            <span data-kind={kind} style={{ width: width + '%' }} />
          </div>
        </div>
      ))}
      <p className="management-ledger-net">
        নিট লেজার ফল <strong>{money(chart.difference)}</strong>
      </p>
      <p className="management-list-count">বারের দৈর্ঘ্য পরিমাণের তুলনা; এটি নগদ ব্যালেন্স নয়।</p>
    </section>
  );
}

/** Uses the same authorized, current-day financial read as the expenses workspace. */
export function ManagementFinanceSnapshot({
  href,
  setupHref,
}: {
  href: string;
  setupHref?: string | undefined;
}): ReactElement {
  const [snapshot, setSnapshot] = useState<{ reportDate: string; totals: Totals }>();
  const [error, setError] = useState<ReturnType<typeof financeReadFailure>>();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const c = new AbortController();
    setError(undefined);
    setSnapshot(undefined);
    void fetch(endpoint, { credentials: 'include', cache: 'no-store', signal: c.signal })
      .then(async (r) => {
        const v = await readBasicJson<{
          ok: true;
          reportDate: string;
          totals: Totals;
          reason?: string;
        }>(r);
        if (!r.ok || v.ok !== true) {
          if (!c.signal.aborted) setError(financeReadFailure(r.status, v.reason));
          return;
        }
        if (
          v.ok !== true ||
          typeof v.reportDate !== 'string' ||
          !v.totals ||
          ![
            'feeCollectionsMinor',
            'cashExpensesMinor',
            'incomeMinor',
            'expenseMinor',
            'cashInMinor',
            'cashOutMinor',
          ].every((k) => /^-?\d+$/.test(String(v.totals[k as keyof Totals])))
        )
          throw Error();
        if (!c.signal.aborted) setSnapshot({ reportDate: v.reportDate, totals: v.totals });
      })
      .catch(() => {
        if (!c.signal.aborted) {
          setSnapshot(undefined);
          setError('unavailable');
        }
      });
    return () => c.abort();
  }, [revision]);
  return (
    <section className="management-dashboard-finance">
      <header>
        <h2>দৈনিক হিসাব{snapshot ? ' — ' + snapshot.reportDate : ''}</h2>
        <a href={href}>পূর্ণ হিসাব</a>
      </header>
      {snapshot ? (
        <dl className="management-finance-summary">
          <div data-tone="positive">
            <dt>ফি আদায়</dt>
            <dd>{money(snapshot.totals.feeCollectionsMinor)}</dd>
          </div>
          <div data-tone="attention">
            <dt>নগদ ব্যয়</dt>
            <dd>{money(snapshot.totals.cashExpensesMinor)}</dd>
          </div>
          <div data-tone="positive">
            <dt>লেজার আয়</dt>
            <dd>{money(snapshot.totals.incomeMinor)}</dd>
          </div>
          <div data-tone="negative">
            <dt>লেজার ব্যয়</dt>
            <dd>{money(snapshot.totals.expenseMinor)}</dd>
          </div>
        </dl>
      ) : (
        <p role="status">
          {error === 'setup'
            ? 'প্রাথমিক হিসাব সেটআপ প্রয়োজন। সেটআপ সম্পন্ন হলে দৈনিক হিসাব দেখা যাবে।'
            : error === 'permission'
              ? 'দৈনিক হিসাব দেখার বর্তমান অনুমতি নেই।'
              : error === 'session'
                ? 'লগইন সেশনের মেয়াদ শেষ হয়েছে।'
                : error
                  ? 'দৈনিক হিসাব পাওয়া যায়নি। আবার চেষ্টা করুন।'
                  : 'দৈনিক হিসাব লোড হচ্ছে…'}
        </p>
      )}
      {snapshot ? <ManagementLedgerComparison totals={snapshot.totals} /> : null}
      {snapshot ? <ManagementMonthlyFinance reportDate={snapshot.reportDate} /> : null}
      {error === 'setup' && setupHref ? <a href={setupHref}>প্রাথমিক হিসাব সেটআপ</a> : null}
      {error === 'session' ? <a href="/login">আবার লগইন করুন</a> : null}
      {error === 'unavailable' ? (
        <button
          className="management-summary-action"
          type="button"
          onClick={() => setRevision((v) => v + 1)}
        >
          পুনরায় চেষ্টা করুন
        </button>
      ) : null}
    </section>
  );
}
