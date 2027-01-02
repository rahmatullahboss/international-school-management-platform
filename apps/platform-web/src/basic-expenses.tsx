import { ManagementReadStatus } from './management-read-status';
import { readBasicJson } from './basic-json';
import { ReportCsv } from './basic-report-csv';
import { brandLogo, usePrintBrand } from './basic-school-branding';
import { useConfirmDialog } from './confirm-dialog';
import { useEffect, useRef, useState, type ReactElement, type FormEvent } from 'react';
import { endpoint, money, type Totals } from './finance-summary-shared';
import { ManagementLedgerComparison } from './management-finance-snapshot';
import { ManagementMonthlyFinance } from './management-monthly-finance';
export { ManagementFinanceSnapshot, financeReadFailure } from './management-finance-snapshot';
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
export function BasicExpenses(): ReactElement {
  const [data, setData] = useState<Data>();
  const [day, setDay] = useState('');
  const [salaryMode, setSalaryMode] = useState(false);
  const [rev, setRev] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);
  const [readError, setReadError] = useState('');
  const [review, setReview] = useState<Expense>();
  const [payslip, setPayslip] = useState<Expense | null>(null);
  const [correction, setCorrection] = useState<{
    row: Expense;
    action: 'cancel' | 'reverse-request';
  }>();
  const { brand } = usePrintBrand();
  const pending = useRef<{ body: string; key: string } | undefined>(undefined);
  const active = useRef(false);
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  useEffect(() => {
    const c = new AbortController();
    setData(undefined);
    setReview(undefined);
    setCorrection(undefined);
    setLoading(true);
    setReadError('');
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
          setReadError('হিসাব পাওয়া যায়নি। অনুমতি ও প্রাথমিক হিসাব সেটআপ যাচাই করুন।');
      })
      .finally(() => {
        if (!c.signal.aborted) setLoading(false);
      });
    return () => c.abort();
  }, [day, rev]);
  async function send(body: string) {
    if (active.current || loading) return;
    if (pending.current && pending.current.body !== body) {
      setMessage('আগের অনিশ্চিত অনুরোধ আগে একই তথ্য দিয়ে যাচাই করুন।');
      return;
    }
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
  const disabled = loading || busy || !!pending.current;
  function act(payload: object) {
    if (!disabled) void send(JSON.stringify(payload));
  }
  function submit(e: FormEvent<HTMLFormElement>, action: string) {
    e.preventDefault();
    if (disabled || !data) return;
    const v = Object.fromEntries(new FormData(e.currentTarget));
    if (action === 'request' || action === 'salary-request') {
      const amount = typeof v.amount === 'string' ? v.amount : '';
      if (!/^\d{1,10}(\.\d{1,2})?$/.test(amount) || Number(amount) <= 0) {
        setMessage('সঠিক টাকার পরিমাণ লিখুন।');
        return;
      }
      const deductionRaw =
        action === 'salary-request' && typeof v.advanceDeduction === 'string'
          ? v.advanceDeduction.trim()
          : '';
      if (deductionRaw && (!/^\d{1,10}(\.\d{1,2})?$/.test(deductionRaw) || Number(deductionRaw) < 0)) {
        setMessage('অগ্রিম / কর্তনের পরিমাণ সঠিক নয়।');
        return;
      }
      const [whole, fraction = ''] = amount.split('.');
      const grossMinor = BigInt(whole!) * 100n + BigInt(fraction.padEnd(2, '0'));
      let deductionMinor = 0n;
      if (deductionRaw) {
        const [dw, df = ''] = deductionRaw.split('.');
        deductionMinor = BigInt(dw!) * 100n + BigInt(df.padEnd(2, '0'));
      }
      if (deductionMinor >= grossMinor) {
        setMessage('অগ্রিম / কর্তন মোট বেতনের চেয়ে কম হতে হবে।');
        return;
      }
      const netMinor = grossMinor - deductionMinor;
      const baseDesc = typeof v.description === 'string' ? v.description.trim() : '';
      const finalDescription =
        deductionMinor > 0n
          ? `${baseDesc} (মোট বেতন ৳${amount}, অগ্রিম/কর্তন ৳${deductionRaw}, নিট ৳${(Number(netMinor) / 100).toFixed(2)})`
          : baseDesc;
      act({
        action,
        accountId: v.accountId,
        ...(action === 'salary-request' ? { staffId: v.staffId, month: v.month } : {}),
        description: finalDescription,
        amountMinor: String(netMinor),
      });
    } else if (action === 'review') {
      if (review) act({ action, expenseId: review.id, ...v });
    } else act({ action, ...v });
  }
  return (
    <section className="operator-register">
      <div className="management-module-header">
        <div>
          <h2>স্কুল আয়-ব্যয় ও নগদ খরচ</h2>
          <p className="management-module-subtitle">
            খরচের অনুরোধ, স্বাধীন অনুমোদন ও ক্যাশ কাউন্টার থেকে প্রকৃত নগদ পরিশোধ।
          </p>
        </div>
      </div>
      <div className="management-filter-toolbar">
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
        <button type="button" disabled={disabled} onClick={() => setRev((x) => x + 1)}>
          রিফ্রেশ
        </button>
      </div>
      <ManagementReadStatus
        loading={loading}
        error={readError}
        onRetry={busy || pending.current ? undefined : () => setRev((x) => x + 1)}
      />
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
            <div data-tone="positive">
              <dt>ফি আদায়</dt>
              <dd>{money(data.totals.feeCollectionsMinor)}</dd>
            </div>
            <div data-tone="attention">
              <dt>নগদ রিফান্ড</dt>
              <dd>{money(data.totals.refundsMinor)}</dd>
            </div>
            <div data-tone="attention">
              <dt>নগদ স্কুল খরচ</dt>
              <dd>{money(data.totals.cashExpensesMinor)}</dd>
            </div>
            <div data-tone="positive">
              <dt>মোট নগদ প্রবেশ</dt>
              <dd>{money(data.totals.cashInMinor)}</dd>
            </div>
            <div data-tone="negative">
              <dt>মোট নগদ বহির্গমন</dt>
              <dd>{money(data.totals.cashOutMinor)}</dd>
            </div>
            <div>
              <dt>নিট নগদ চলাচল</dt>
              <dd>{money(BigInt(data.totals.cashInMinor) - BigInt(data.totals.cashOutMinor))}</dd>
            </div>
            <div data-tone="positive">
              <dt>লেজার আয়</dt>
              <dd>{money(data.totals.incomeMinor)}</dd>
            </div>
            <div data-tone="negative">
              <dt>লেজার ব্যয়</dt>
              <dd>{money(data.totals.expenseMinor)}</dd>
            </div>
            <div>
              <dt>আয়-ব্যয়ের পার্থক্য</dt>
              <dd>{money(BigInt(data.totals.incomeMinor) - BigInt(data.totals.expenseMinor))}</dd>
            </div>
          </dl>
          <ManagementLedgerComparison totals={data.totals} />
          <ManagementMonthlyFinance reportDate={data.reportDate} />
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
                      <label>
                        অগ্রিম / কর্তন (ঐচ্ছিক, টাকা)
                        <input name="advanceDeduction" inputMode="decimal" placeholder="0" />
                      </label>
                    </>
                  ) : null}
                  <label>
                    খাত
                    <select name="accountId" aria-label="খরচের খাত" required>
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
          {data.expenses.length ? (
            <div
              className="operator-register__table"
              role="region"
              aria-label="খরচ ও বেতন অনুরোধ তালিকা"
              tabIndex={0}
            >
              <table aria-label="খরচ ও বেতন অনুরোধ তালিকা">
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
                              void confirm({
                                title: 'ফেরত অনুমোদন',
                                message: 'ফেরত অনুমোদন করবেন?',
                                tone: 'danger',
                              }).then((ok) => {
                                if (ok) act({ action: 'reverse-approve', expenseId: x.id });
                              });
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
                              const sessionId = data.cashierSession?.id;
                              if (!sessionId) return;
                              void confirm({
                                title: 'নগদ ফেরত নিশ্চিতকরণ',
                                message: 'প্রকৃত নগদ ফেরত পাওয়া গেছে?',
                              }).then((ok) => {
                                if (ok)
                                  act({
                                    action: 'reverse-settle',
                                    expenseId: x.id,
                                    cashierSessionId: sessionId,
                                    confirmedCashReturned: true,
                                  });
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
                              const sessionId = data.cashierSession?.id;
                              if (!sessionId) return;
                              void confirm({
                                title: 'নগদ পরিশোধ নিশ্চিতকরণ',
                                message:
                                  'প্রকৃত নগদ ' + money(x.amountMinor) + ' প্রদান করা হয়েছে?',
                              }).then((ok) => {
                                if (ok)
                                  act({
                                    action: 'pay',
                                    expenseId: x.id,
                                    cashierSessionId: sessionId,
                                    confirmedCashPaid: true,
                                  });
                              });
                            }}
                          >
                            পরিশোধ নিশ্চিত
                          </button>
                        ) : null}
                        {x.salary ? (
                          <button type="button" onClick={() => setPayslip(x)}>
                            বেতন স্লিপ
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p role="status">এই তারিখে কোনো খরচ বা বেতনের অনুরোধ নেই।</p>
          )}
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
          {payslip ? (
            <article
              className="basic-print-payslip"
              aria-label="মাসিক বেতন স্লিপ (Payslip)"
              style={{
                marginTop: '1.25rem',
                padding: '1.25rem',
                border: '1px solid #0f172a',
                borderRadius: '10px',
                background: '#ffffff',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                <strong>বেতন স্লিপ / MONTHLY PAYSLIP</strong>
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <button type="button" onClick={() => window.print()}>
                    প্রিন্ট করুন
                  </button>
                  <button type="button" onClick={() => setPayslip(null)}>
                    বন্ধ করুন
                  </button>
                </div>
              </div>
              <header style={{ textAlign: 'center', borderBottom: '1px solid #cbd5e1', paddingBottom: '0.6rem', marginBottom: '0.75rem' }}>
                {brandLogo(brand) ? (
                  <img
                    src={brandLogo(brand)}
                    alt={brand?.school || 'প্রতিষ্ঠানের লোগো'}
                    style={{ maxHeight: '44px', marginBottom: '0.25rem' }}
                  />
                ) : null}
                <h3 style={{ margin: 0 }}>{brand?.school || 'শিক্ষা প্রতিষ্ঠান'}</h3>
                <p style={{ margin: '0.2rem 0 0', fontSize: '0.85rem', color: '#475569' }}>
                  {[brand?.address, brand?.phone].filter(Boolean).join(' · ')}
                </p>
              </header>
              <dl style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: '0.4rem 0.75rem', margin: 0 }}>
                <dt>ভাউচার নম্বর / Voucher</dt>
                <dd style={{ margin: 0 }}>{payslip.number}</dd>
                <dt>তারিখ / Date</dt>
                <dd style={{ margin: 0 }}>{payslip.date}</dd>
                <dt>খাত / Account</dt>
                <dd style={{ margin: 0 }}>{payslip.category}</dd>
                <dt>বিবরণ / Details</dt>
                <dd style={{ margin: 0 }}>{payslip.description}</dd>
                <dt>নিট প্রদেয় বেতন / Net Payable</dt>
                <dd style={{ margin: 0, fontWeight: 700 }}>{money(payslip.amountMinor)}</dd>
                <dt>অবস্থা / Status</dt>
                <dd style={{ margin: 0 }}>{states[payslip.state] ?? payslip.state}</dd>
              </dl>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '2rem', fontSize: '0.85rem' }}>
                <span style={{ borderTop: '1px solid #0f172a', paddingTop: '0.25rem', minWidth: '130px', textAlign: 'center' }}>
                  গ্রহীতার স্বাক্ষর / Employee
                </span>
                <span style={{ borderTop: '1px solid #0f172a', paddingTop: '0.25rem', minWidth: '130px', textAlign: 'center' }}>
                  প্রধান শিক্ষক / মুহতামিম
                </span>
              </div>
            </article>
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
      {pending.current && !busy && !loading ? (
        <button
          type="button"
          onClick={() => {
            if (pending.current) void send(pending.current.body);
          }}
        >
          আগের অনুরোধ যাচাই
        </button>
      ) : null}
      {confirmDialog}
    </section>
  );
}
