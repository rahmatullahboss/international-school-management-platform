import { readBasicJson } from './basic-json';
import { ReportCsv } from './basic-report-csv';
import { useEffect, useRef, useState, type ReactElement, type FormEvent } from 'react';
const endpoint = '/auth/v1/finance/expenses';
type Totals = {
  cashInMinor: string;
  cashOutMinor: string;
  feeCollectionsMinor: string;
  refundsMinor: string;
  cashExpensesMinor: string;
  incomeMinor: string;
  expenseMinor: string;
};
type Expense = {
  id: string;
  number: string;
  date: string;
  description: string;
  category: string;
  amountMinor: string;
  own: boolean;
  salary: boolean;
  ownReversal: boolean;
  state: string;
};
type Data = {
  ok: true;
  date: string;
  reportDate: string;
  canWrite: boolean;
  canReview: boolean;
  canSetup: boolean;
  salaryWrite: boolean;
  salaryReview: boolean;
  staff: { id: string; name: string; number: string }[];
  totals: Totals;
  accounts: { id: string; code: string; name: string }[];
  cashierSession: { id: string; expectedMinor: string } | null;
  expenses: Expense[];
};
const money = (v: string | bigint) => {
  const n = BigInt(v);
  const a = n < 0n ? -n : n;
  return (
    (n < 0n ? '-' : '') + '৳' + (a / 100n).toString() + '.' + (a % 100n).toString().padStart(2, '0')
  );
};
const states: Record<string, string> = {
  pending: 'অনুমোদন বাকি',
  approved: 'অনুমোদিত',
  rejected: 'প্রত্যাখ্যাত',
  paid: 'পরিশোধিত',
  cancelled: 'বাতিল',
  reversed: 'ফেরত সম্পন্ন',
  'reverse-pending': 'ফেরত অনুমোদন বাকি',
  'reverse-approved': 'ফেরত অনুমোদিত',
};
export function financeReadFailure(status: number, reason?: string): 'setup' | 'permission' | 'session' | 'unavailable' {
  if (status === 401 || reason === 'session-inactive') return 'session';
  if (status === 403 || reason === 'permission-denied') return 'permission';
  if (reason === 'posting-config-required' || reason === 'opening-period-required') return 'setup';
  return 'unavailable';
}
/** Uses the same authorized, current-day financial read as the expenses workspace. */
export function ManagementFinanceSnapshot({ href, setupHref }: { href: string; setupHref?: string | undefined }): ReactElement {
  const [snapshot, setSnapshot] = useState<{ reportDate: string; totals: Totals }>();
  const [error, setError] = useState<ReturnType<typeof financeReadFailure>>();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const c = new AbortController();
    setError(undefined);
    setSnapshot(undefined);
    void fetch(endpoint, { credentials: 'include', cache: 'no-store', signal: c.signal })
      .then(async (r) => {
        const v = await readBasicJson<Data & { reason?: string }>(r);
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
          <div>
            <dt>ফি আদায়</dt>
            <dd>{money(snapshot.totals.feeCollectionsMinor)}</dd>
          </div>
          <div>
            <dt>নগদ ব্যয়</dt>
            <dd>{money(snapshot.totals.cashExpensesMinor)}</dd>
          </div>
          <div>
            <dt>লেজার আয়</dt>
            <dd>{money(snapshot.totals.incomeMinor)}</dd>
          </div>
          <div>
            <dt>লেজার ব্যয়</dt>
            <dd>{money(snapshot.totals.expenseMinor)}</dd>
          </div>
        </dl>
      ) : (
        <p role="status">{error === 'setup' ? 'প্রাথমিক হিসাব সেটআপ প্রয়োজন। সেটআপ সম্পন্ন হলে দৈনিক হিসাব দেখা যাবে।' : error === 'permission' ? 'দৈনিক হিসাব দেখার বর্তমান অনুমতি নেই।' : error === 'session' ? 'লগইন সেশনের মেয়াদ শেষ হয়েছে।' : error ? 'দৈনিক হিসাব পাওয়া যায়নি। আবার চেষ্টা করুন।' : 'দৈনিক হিসাব লোড হচ্ছে…'}</p>
      )}
      {error === 'setup' && setupHref ? <a href={setupHref}>প্রাথমিক হিসাব সেটআপ</a> : null}
      {error === 'session' ? <a href="/login">আবার লগইন করুন</a> : null}
      {error === 'unavailable' ? (
        <button className="management-summary-action" type="button" onClick={() => setRevision((v) => v + 1)}>
          পুনরায় চেষ্টা করুন
        </button>
      ) : null}
    </section>
  );
}
export function BasicExpenses(): ReactElement {
  const [data, setData] = useState<Data>();
  const [day, setDay] = useState('');
  const [salaryMode, setSalaryMode] = useState(false);
  const [rev, setRev] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [review, setReview] = useState<Expense>();
  const [correction, setCorrection] = useState<{
    row: Expense;
    action: 'cancel' | 'reverse-request';
  }>();
  const pending = useRef<{ body: string; key: string } | undefined>(undefined);
  const active = useRef(false);
  useEffect(() => {
    const c = new AbortController();
    setData(undefined);
    void fetch(endpoint + (day ? '?' + new URLSearchParams({ date: day }).toString() : ''), {
      credentials: 'include',
      cache: 'no-store',
      signal: c.signal,
    })
      .then(async (r) => {
        const v = await readBasicJson<Data>(r);
        if (!r.ok || !v.ok) throw Error();
        if (!c.signal.aborted) setData(v);
      })
      .catch(() => {
        if (!c.signal.aborted)
          setMessage('হিসাব পাওয়া যায়নি। অনুমতি ও প্রাথমিক হিসাব সেটআপ যাচাই করুন।');
      });
    return () => c.abort();
  }, [day, rev]);
  async function send(body: string) {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    const key = pending.current?.key ?? 'expense:' + crypto.randomUUID();
    pending.current = { body, key };
    try {
      const r = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'content-type': 'application/json', 'idempotency-key': key },
        body,
      });
      const v = await readBasicJson<{ ok: boolean; reason?: string }>(r);
      if (r.ok && v.ok) {
        pending.current = undefined;
        setReview(undefined);
        setCorrection(undefined);
        setRev((x) => x + 1);
        setMessage('সংরক্ষণ সফল।');
      } else {
        if (r.status >= 400 && r.status < 500) pending.current = undefined;
        setMessage(
          v.reason === 'salary-month-conflict'
            ? 'এই মাসের বেতন ইতিমধ্যে রেকর্ড করা হয়েছে।'
            : v.reason === 'balance-conflict'
              ? 'ক্যাশ কাউন্টারে পর্যাপ্ত টাকা নেই।'
              : v.reason === 'expense-date-expired'
                ? 'পুরোনো দিনের অনুরোধ আজ পরিশোধ করা যাবে না।'
                : v.reason === 'independent-approval-required'
                  ? 'স্বাধীন অনুমোদন প্রয়োজন।'
                  : 'সংরক্ষণ হয়নি। তথ্য ও অনুমতি যাচাই করুন।',
        );
      }
    } catch {
      setMessage('আগের অনুরোধ পুনরায় যাচাই করুন।');
    } finally {
      active.current = false;
      setBusy(false);
    }
  }
  const disabled = busy || !!pending.current;
  function act(payload: object) {
    if (!disabled) void send(JSON.stringify(payload));
  }
  function submit(e: FormEvent<HTMLFormElement>, action: string) {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.currentTarget));
    if (action === 'request' || action === 'salary-request') {
      const amount = typeof v.amount === 'string' ? v.amount : '';
      if (!/^\d{1,10}(\.\d{1,2})?$/.test(amount) || Number(amount) <= 0) {
        setMessage('সঠিক টাকার পরিমাণ লিখুন।');
        return;
      }
      const [whole, fraction = ''] = amount.split('.');
      act({
        action,
        accountId: v.accountId,
        ...(action === 'salary-request' ? { staffId: v.staffId, month: v.month } : {}),
        description: v.description,
        amountMinor: String(BigInt(whole!) * 100n + BigInt(fraction.padEnd(2, '0'))),
      });
    } else if (action === 'review') {
      if (review) act({ action, expenseId: review.id, ...v });
    } else act({ action, ...v });
  }
  return (
    <section className="operator-register">
      <h2>স্কুল আয়-ব্যয় ও নগদ খরচ</h2>
      <p>খরচের অনুরোধ, স্বাধীন অনুমোদন ও ক্যাশ কাউন্টার থেকে প্রকৃত নগদ পরিশোধ।</p>
      <button type="button" disabled={disabled} onClick={() => setRev((x) => x + 1)}>
        রিফ্রেশ
      </button>
      <label>
        রিপোর্টের তারিখ
        <input
          type="date"
          value={day || data?.reportDate || ''}
          max={data?.date}
          disabled={disabled}
          onChange={(e) => setDay(e.target.value)}
        />
      </label>
      {data ? (
        <>
          <h3>দৈনিক হিসাব — {data.reportDate}</h3>
          <ReportCsv
            name={'daily-finance-' + data.reportDate}
            rows={[
              ['Date', 'Metric', 'Minor BDT'],
              ...Object.entries(data.totals).map(([k, v]) => [data.reportDate, k, v]),
            ]}
          />
          <ReportCsv
            name={'expenses-' + data.reportDate}
            rows={[
              ['Number', 'Date', 'Category', 'Description', 'Amount minor BDT', 'State'],
              ...data.expenses.map((r) => [
                r.number,
                r.date,
                r.category,
                r.description,
                r.amountMinor,
                r.state,
              ]),
            ]}
          />
          <dl className="management-finance-summary">
            <div>
              <dt>ফি আদায়</dt>
              <dd>{money(data.totals.feeCollectionsMinor)}</dd>
            </div>
            <div>
              <dt>নগদ রিফান্ড</dt>
              <dd>{money(data.totals.refundsMinor)}</dd>
            </div>
            <div>
              <dt>নগদ স্কুল খরচ</dt>
              <dd>{money(data.totals.cashExpensesMinor)}</dd>
            </div>
            <div>
              <dt>মোট নগদ প্রবেশ</dt>
              <dd>{money(data.totals.cashInMinor)}</dd>
            </div>
            <div>
              <dt>মোট নগদ বহির্গমন</dt>
              <dd>{money(data.totals.cashOutMinor)}</dd>
            </div>
            <div>
              <dt>নিট নগদ চলাচল</dt>
              <dd>{money(BigInt(data.totals.cashInMinor) - BigInt(data.totals.cashOutMinor))}</dd>
            </div>
            <div>
              <dt>লেজার আয়</dt>
              <dd>{money(data.totals.incomeMinor)}</dd>
            </div>
            <div>
              <dt>লেজার ব্যয়</dt>
              <dd>{money(data.totals.expenseMinor)}</dd>
            </div>
            <div>
              <dt>আয়-ব্যয়ের পার্থক্য</dt>
              <dd>{money(BigInt(data.totals.incomeMinor) - BigInt(data.totals.expenseMinor))}</dd>
            </div>
          </dl>
          <p>নিট নগদ চলাচল ক্যাশের মোট ব্যালেন্স নয়; লেজার আয় এবং আদায়ও এক নয়।</p>
          {data.canSetup ? (
            <form onSubmit={(e) => submit(e, 'account')}>
              <fieldset disabled={disabled}>
                <legend>খরচের খাত তৈরি</legend>
                <label>
                  কোড
                  <input name="code" required maxLength={40} />
                </label>
                <label>
                  খাতের নাম
                  <input name="name" required maxLength={160} />
                </label>
                <button type="submit">খাত সংরক্ষণ</button>
              </fieldset>
            </form>
          ) : null}
          {data.canWrite || data.salaryWrite ? (
            <>
              <p>
                নিজস্ব খোলা ক্যাশ কাউন্টার:{' '}
                {data.cashierSession
                  ? money(data.cashierSession.expectedMinor)
                  : 'নেই — ক্যাশিয়ার পেজ থেকে খুলুন'}
              </p>
              <form
                onSubmit={(e) =>
                  submit(e, salaryMode || !data.canWrite ? 'salary-request' : 'request')
                }
              >
                <fieldset disabled={disabled || !data.accounts.length}>
                  <legend>খরচ / বেতন অনুরোধ</legend>
                  {data.canWrite && data.salaryWrite ? (
                    <label>
                      <input
                        type="checkbox"
                        checked={salaryMode}
                        onChange={(e) => setSalaryMode(e.target.checked)}
                      />
                      মাসিক বেতন
                    </label>
                  ) : null}
                  {salaryMode || !data.canWrite ? (
                    <>
                      <label>
                        কর্মচারী
                        <select name="staffId" required>
                          <option value="">নির্বাচন করুন</option>
                          {data.staff.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.number} · {s.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        বেতনের মাস
                        <input type="month" name="month" max={data.date.slice(0, 7)} required />
                      </label>
                    </>
                  ) : null}
                  <label>
                    খাত
                    <select name="accountId" required>
                      <option value="">নির্বাচন করুন</option>
                      {data.accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} · {a.code}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    বিবরণ / প্রাপক
                    <input name="description" required minLength={3} maxLength={500} />
                  </label>
                  <label>
                    পরিমাণ (টাকা)
                    <input name="amount" inputMode="decimal" required />
                  </label>
                  <button type="submit">অনুমোদনের জন্য পাঠান</button>
                </fieldset>
              </form>
            </>
          ) : null}
          <table>
            <thead>
              <tr>
                <th>নম্বর</th>
                <th>তারিখ</th>
                <th>খাত</th>
                <th>বিবরণ</th>
                <th>টাকা</th>
                <th>অবস্থা</th>
                <th>কাজ</th>
              </tr>
            </thead>
            <tbody>
              {data.expenses.map((x) => (
                <tr key={x.id}>
                  <td>{x.number}</td>
                  <td>{x.date}</td>
                  <td>{x.category}</td>
                  <td>{x.description}</td>
                  <td>{money(x.amountMinor)}</td>
                  <td>{states[x.state] ?? x.state}</td>
                  <td>
                    {(x.salary ? data.salaryReview : data.canReview) &&
                    !x.own &&
                    ['pending', 'approved'].includes(x.state) ? (
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => setCorrection({ row: x, action: 'cancel' })}
                      >
                        বাতিল
                      </button>
                    ) : null}
                    {(x.salary ? data.salaryWrite : data.canWrite) && x.state === 'paid' ? (
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => setCorrection({ row: x, action: 'reverse-request' })}
                      >
                        ফেরত অনুরোধ
                      </button>
                    ) : null}
                    {(x.salary ? data.salaryReview : data.canReview) &&
                    !x.own &&
                    !x.ownReversal &&
                    x.state === 'reverse-pending' ? (
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => {
                          if (window.confirm('ফেরত অনুমোদন করবেন?'))
                            act({ action: 'reverse-approve', expenseId: x.id });
                        }}
                      >
                        ফেরত অনুমোদন
                      </button>
                    ) : null}
                    {(x.salary ? data.salaryWrite : data.canWrite) &&
                    x.ownReversal &&
                    x.state === 'reverse-approved' &&
                    data.cashierSession ? (
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => {
                          if (data.cashierSession && window.confirm('প্রকৃত নগদ ফেরত পাওয়া গেছে?'))
                            act({
                              action: 'reverse-settle',
                              expenseId: x.id,
                              cashierSessionId: data.cashierSession.id,
                              confirmedCashReturned: true,
                            });
                        }}
                      >
                        নগদ ফেরত নিশ্চিত
                      </button>
                    ) : null}
                    {(x.salary ? data.salaryReview : data.canReview) &&
                    !x.own &&
                    x.state === 'pending' ? (
                      <button type="button" disabled={disabled} onClick={() => setReview(x)}>
                        পর্যালোচনা
                      </button>
                    ) : null}
                    {(x.salary ? data.salaryWrite : data.canWrite) &&
                    x.own &&
                    x.state === 'approved' &&
                    x.date === data.date &&
                    data.cashierSession ? (
                      <button
                        type="button"
                        disabled={
                          disabled ||
                          BigInt(data.cashierSession.expectedMinor) < BigInt(x.amountMinor)
                        }
                        onClick={() => {
                          if (
                            data.cashierSession &&
                            window.confirm(
                              'প্রকৃত নগদ ' + money(x.amountMinor) + ' প্রদান করা হয়েছে?',
                            )
                          )
                            act({
                              action: 'pay',
                              expenseId: x.id,
                              cashierSessionId: data.cashierSession.id,
                              confirmedCashPaid: true,
                            });
                        }}
                      >
                        পরিশোধ নিশ্চিত
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {correction ? (
            <form
              key={correction.row.id + correction.action}
              onSubmit={(e) => {
                e.preventDefault();
                const reason = new FormData(e.currentTarget).get('reason');
                act({ action: correction.action, expenseId: correction.row.id, reason });
              }}
            >
              <fieldset disabled={disabled}>
                <legend>
                  {correction.action === 'cancel' ? 'অপরিশোধিত অনুরোধ বাতিল' : 'নগদ ফেরত অনুরোধ'} ·{' '}
                  {correction.row.description}
                </legend>
                <label>
                  কারণ
                  <input name="reason" required minLength={8} maxLength={500} />
                </label>
                <button type="submit">সংরক্ষণ</button>
                <button type="button" onClick={() => setCorrection(undefined)}>
                  বন্ধ করুন
                </button>
              </fieldset>
            </form>
          ) : null}
          {review ? (
            <form key={review.id} onSubmit={(e) => submit(e, 'review')}>
              <fieldset disabled={disabled}>
                <legend>
                  {review.description} · {money(review.amountMinor)}
                </legend>
                <label>
                  সিদ্ধান্ত
                  <select name="decision">
                    <option value="approve">অনুমোদন</option>
                    <option value="reject">প্রত্যাখ্যান</option>
                  </select>
                </label>
                <label>
                  কারণ
                  <input name="reason" required minLength={3} maxLength={500} />
                </label>
                <button type="submit">সিদ্ধান্ত সংরক্ষণ</button>
                <button type="button" onClick={() => setReview(undefined)}>
                  বন্ধ করুন
                </button>
              </fieldset>
            </form>
          ) : null}
        </>
      ) : null}
      <p role="status">{message}</p>
      {pending.current && !busy ? (
        <button
          type="button"
          onClick={() => {
            if (pending.current) void send(pending.current.body);
          }}
        >
          আগের অনুরোধ যাচাই
        </button>
      ) : null}
    </section>
  );
}
