import { ManagementReadStatus } from './management-read-status';
import { readBasicJson } from './basic-json';
import { ReportCsv } from './basic-report-csv';
import { useEffect, useRef, useState, type FormEvent, type ReactElement } from 'react';
import {
  SchoolPrintHeader,
  usePrintBrand,
  brandStyle,
  type PrintBrand,
} from './basic-school-branding';
import { newOperatorIdempotencyKey } from './production-operator-command';
import './basic-cash-counter.css';

const endpoint = '/auth/v1/finance/cash-counter';
interface Invoice {
  invoiceId: string;
  invoiceNumber: string;
  studentName: string;
  totalMinor: string;
  balanceMinor: string;
  dueDate: string;
  className?: string;
  guardianPhone?: string | null;
}
export type ReceiptPrintFormat = 'a5-dual' | 'thermal-80' | 'thermal-58';
function normalizeBdWaPhone(raw?: string | null): string {
  if (!raw) return '';
  const digits = raw.replace(/\D/g, '');
  if (digits.startsWith('880') && digits.length >= 13) return digits;
  if (digits.startsWith('01') && digits.length === 11) return '88' + digits;
  return digits;
}
interface ReceiptSummary {
  paymentId: string;
  receiptNumber: string;
  amountMinor: string;
  status: string;
}
interface Receipt extends ReceiptSummary {
  currency: string;
  receivedAt: string;
  invoiceNumber: string;
  studentName: string;
  schoolName: string;
}
interface RefundSummary {
  refundId: string;
  refundNumber: string;
  receiptNumber: string;
  paymentId: string;
  amountMinor: string;
  reason: string;
  status: string;
  own: boolean;
}
interface CounterData {
  ok: true;
  date: string;
  cashierSession: { id: string; expectedMinor: string; openingMinor: string } | null;
  invoices: Invoice[];
  receipts: ReceiptSummary[];
  refunds: RefundSummary[];
}
const money = (minor: string): string =>
  new Intl.NumberFormat('bn-BD', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(
    Number(minor) / 100,
  );
export function takaToMinor(value: string): string | undefined {
  const normalized = value.trim();
  if (!/^\d{1,10}(?:\.\d{1,2})?$/u.test(normalized)) return undefined;
  const [whole = '', fraction = ''] = normalized.split('.');
  const minor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  return minor.toString();
}
const messages: Record<string, string> = {
  'balance-conflict': 'বর্তমান বকেয়ার চেয়ে বেশি আদায় করা যাবে না। তালিকা রিফ্রেশ করুন।',
  conflict: 'অনুরোধের তথ্য বদলেছে অথবা কাউন্টার ইতিমধ্যে খোলা।',
  'cashier-closed': 'কাউন্টার বন্ধ।',
  'cashier-close-required': 'আগের দিনের কাউন্টার আগে বন্ধ করুন।',
  'posting-config-required': 'হিসাবের অনুমোদিত খাত সেটআপ প্রয়োজন।',
  'posting-period-required': 'চলতি হিসাবকাল খোলা নেই।',
  'receipt-config-required': 'রশিদ নম্বর সেটআপ প্রয়োজন।',
  'permission-denied': 'এই কাজের অনুমতি নেই।',
  'independent-approval-required': 'ভিন্ন অনুমোদিত ব্যক্তির অনুমোদন প্রয়োজন।',
  'unsupported-instalments': 'কিস্তিযুক্ত দাবিটি এই কাউন্টারে আদায়যোগ্য নয়।',
};
function ReceiptCopy({
  receipt,
  brand,
  copyLabel,
  compact,
}: {
  receipt: Receipt;
  brand?: PrintBrand | undefined;
  copyLabel?: string;
  compact: boolean;
}): ReactElement {
  return (
    <div className="cash-receipt-copy">
      <SchoolPrintHeader
        school={receipt.schoolName}
        campus={brand?.campus ?? ''}
        brand={brand}
        compact={compact}
      />
      <h3>
        নগদ ফি রশিদ{copyLabel ? ` — ${copyLabel}` : ''}
      </h3>
      <p>রশিদ নং: {receipt.receiptNumber}</p>
      <p>শিক্ষার্থী: {receipt.studentName}</p>
      <p>ইনভয়েস: {receipt.invoiceNumber}</p>
      <p>
        তারিখ:{' '}
        {new Intl.DateTimeFormat('bn-BD', {
          dateStyle: 'medium',
          timeStyle: 'short',
          timeZone: 'Asia/Dhaka',
        }).format(new Date(receipt.receivedAt))}
      </p>
      <p>
        <strong>আদায়: ৳{money(receipt.amountMinor)}</strong>
      </p>
      <p>অবস্থা: {receipt.status === 'settled' ? 'আদায় হয়েছে' : receipt.status}</p>
      {!compact ? (
        <div className="cash-receipt-signatures">
          <span>আদায়কারীর স্বাক্ষর</span>
          <span>অভিভাবক / শিক্ষার্থীর স্বাক্ষর</span>
        </div>
      ) : null}
    </div>
  );
}
export function CashReceiptDocument({
  receipt,
  brand,
  format = 'a5-dual',
}: {
  receipt: Receipt;
  brand?: PrintBrand | undefined;
  format?: ReceiptPrintFormat;
}): ReactElement {
  const isThermal = format === 'thermal-58' || format === 'thermal-80';
  return (
    <article className="cash-receipt-document" data-format={format}>
      {isThermal ? (
        <ReceiptCopy receipt={receipt} brand={brand} compact />
      ) : (
        <>
          <ReceiptCopy receipt={receipt} brand={brand} copyLabel="অফিস কপি" compact={false} />
          <div className="cash-receipt-cut-line" aria-hidden="true">
            <span>✂ কাটার দাগ</span>
          </div>
          <ReceiptCopy receipt={receipt} brand={brand} copyLabel="অভিভাবক কপি" compact={false} />
        </>
      )}
    </article>
  );
}
export function BasicCashCounter({
  capabilities,
  assurance,
}: {
  capabilities: readonly string[];
  assurance: 'aal1' | 'aal2';
}): ReactElement {
  const { brand, error: brandError } = usePrintBrand();
  const [data, setData] = useState<CounterData>();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);
  const [readError, setReadError] = useState('');
  const [receiptError, setReceiptError] = useState('');
  const [receiptLoading, setReceiptLoading] = useState(false);
  const [receiptRequestId, setReceiptRequestId] = useState('');
  const receiptController = useRef<AbortController | undefined>(undefined);
  const [pending, setPending] = useState(false);
  const [receipt, setReceipt] = useState<Receipt>();
  const [selected, setSelected] = useState('');
  const [amount, setAmount] = useState('');
  const [reversePayment, setReversePayment] = useState<ReceiptSummary>();
  const [reverseReason, setReverseReason] = useState('');
  const [confirmedRefund, setConfirmedRefund] = useState('');
  const inFlight = useRef(false);
  const retry = useRef<{ body: string; key: string } | undefined>(undefined);
  const [view, setView] = useState<'collect' | 'dues' | 'receipts' | 'refunds' | 'session'>(() =>
    capabilities.includes('billing.allocation.write')
      ? 'collect'
      : capabilities.includes('billing.refund.approve')
        ? 'refunds'
        : 'receipts',
  );
  const [classFilter, setClassFilter] = useState('');
  const [receiptFormat, setReceiptFormat] = useState<ReceiptPrintFormat>('a5-dual');
  const searchRef = useRef<HTMLInputElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const canCollect = capabilities.includes('billing.allocation.write');
  useEffect(() => {
    if (view === 'collect' && selected) amountRef.current?.focus();
  }, [view, selected]);
  useEffect(() => () => receiptController.current?.abort(), []);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setReadError('');
    void fetch(endpoint + '?' + new URLSearchParams({ search: query }).toString(), {
      credentials: 'include',
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        const value = await readBasicJson<CounterData>(response);
        if (
          !response.ok ||
          !value.ok ||
          !Array.isArray(value.invoices) ||
          !Array.isArray(value.receipts) ||
          !Array.isArray(value.refunds)
        )
          throw new Error();
        if (!controller.signal.aborted) setData(value);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setData(undefined);
          setReadError('কাউন্টারের তথ্য পাওয়া যায়নি। অনুমতি ও সংযোগ যাচাই করুন।');
          receiptController.current?.abort();
          setReceipt(undefined);
          setReceiptLoading(false);
          setReceiptError('');
          setReceiptRequestId('');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [query, revision]);
  async function loadReceipt(id: string): Promise<void> {
    receiptController.current?.abort();
    const controller = new AbortController();
    receiptController.current = controller;
    setReceipt(undefined);
    setReceiptError('');
    setReceiptLoading(true);
    setReceiptRequestId(id);
    try {
      const response = await fetch(
        endpoint + '?' + new URLSearchParams({ paymentId: id }).toString(),
        {
          credentials: 'include',
          cache: 'no-store',
          signal: controller.signal,
        },
      );
      const value = await readBasicJson<Receipt & { ok: boolean }>(response);
      if (!response.ok || !value.ok || value.paymentId !== id) throw new Error();
      if (!controller.signal.aborted) setReceipt(value);
    } catch {
      if (!controller.signal.aborted)
        setReceiptError('রশিদ পাওয়া যায়নি। আদায়ের ফল আলাদা; শুধু রশিদ পুনরায় লোড করুন।');
    } finally {
      if (!controller.signal.aborted) setReceiptLoading(false);
    }
  }
  async function submit(action: 'open' | 'collect' | 'close', value: string): Promise<void> {
    if (inFlight.current || loading || !data || retry.current) return;
    const minor = takaToMinor(value);
    if (minor === undefined || (action === 'collect' && minor === '0')) {
      setMessage('সঠিক টাকার পরিমাণ লিখুন।');
      return;
    }
    const session = data?.cashierSession;
    if (action !== 'open' && !session) return;
    if (
      action === 'collect' &&
      (!canCollect || !data.invoices.some((i) => i.invoiceId === selected))
    )
      return;
    const body = JSON.stringify({
      action,
      amountMinor: minor,
      ...(action === 'open' ? {} : { cashierSessionId: session?.id }),
      ...(action === 'collect' ? { invoiceId: selected } : {}),
    });
    await execute(action, body);
  }
  async function execute(
    action: 'open' | 'collect' | 'close' | 'reverse-request' | 'reverse-approve' | 'reverse-settle',
    body: string,
  ): Promise<void> {
    if (inFlight.current || loading) return;
    if (retry.current && retry.current.body !== body) {
      setMessage('আগের অনুরোধের ফল অনিশ্চিত। একই তথ্য দিয়ে পুনরায় চেষ্টা করুন।');
      return;
    }
    const key =
      retry.current?.key ??
      newOperatorIdempotencyKey(
        action === 'collect'
          ? 'finance.cash.collect'
          : action === 'open'
            ? 'finance.cash.open'
            : action === 'close'
              ? 'finance.cash.close'
              : action === 'reverse-request'
                ? 'finance.cash.reverse.request'
                : action === 'reverse-approve'
                  ? 'finance.cash.reverse.approve'
                  : 'finance.cash.reverse.settle',
      );
    retry.current = { body, key };
    inFlight.current = true;
    setPending(true);
    setMessage('');
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'content-type': 'application/json', 'idempotency-key': key },
        body,
      });
      const result = await readBasicJson<{
        ok: boolean;
        reason?: string;
        paymentId?: string;
        balanceMinor?: string;
        varianceMinor?: string;
      }>(response);
      if (response.ok && result.ok) {
        retry.current = undefined;
        setRevision((x) => x + 1);
        if (action === 'collect' && result.paymentId) {
          setMessage(
            result.balanceMinor === undefined
              ? 'আদায় সফল। অবশিষ্ট বকেয়া যাচাই করুন।'
              : 'আদায় সফল। অবশিষ্ট ৳' + money(result.balanceMinor),
          );
          setSelected('');
          setAmount('');
          await loadReceipt(result.paymentId);
        } else if (action === 'close') {
          setMessage('কাউন্টার বন্ধ। নগদ পার্থক্য ৳' + money(result.varianceMinor ?? '0'));
        } else if (action === 'reverse-request') {
          setReversePayment(undefined);
          setReverseReason('');
          setMessage('সংশোধনের অনুরোধ অনুমোদনের জন্য পাঠানো হয়েছে।');
        } else if (action === 'reverse-approve') {
          setMessage('সংশোধন অনুমোদিত। নগদ ফেরত নিশ্চিত করা বাকি।');
        } else if (action === 'reverse-settle') {
          setConfirmedRefund('');
          setMessage(
            result.balanceMinor === undefined
              ? 'নগদ ফেরত সম্পন্ন। অবশিষ্ট বকেয়া যাচাই করুন।'
              : 'নগদ ফেরত সম্পন্ন। অবশিষ্ট ৳' + money(result.balanceMinor),
          );
          if (result.paymentId) await loadReceipt(result.paymentId);
        } else setMessage('কাউন্টার খোলা হয়েছে।');
      } else {
        if (response.status >= 400 && response.status < 500) retry.current = undefined;
        setMessage(messages[result.reason ?? ''] ?? 'কাজ সম্পন্ন হয়নি। পুনরায় চেষ্টা করুন।');
      }
    } catch {
      setMessage('সংযোগ বিচ্ছিন্ন। একই তথ্য দিয়ে আবার চেষ্টা করুন।');
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }
  function sessionForm(event: FormEvent<HTMLFormElement>, action: 'open' | 'close'): void {
    event.preventDefault();
    const cash = new FormData(event.currentTarget).get('cash');
    void submit(action, typeof cash === 'string' ? cash : '');
  }
  const invoice = data?.invoices.find((i) => i.invoiceId === selected);
  const amountMinor = takaToMinor(amount);
  const dueMinor =
    invoice && /^\d+$/.test(invoice.balanceMinor) ? BigInt(invoice.balanceMinor) : undefined;
  const totalMinor =
    invoice && /^\d+$/.test(invoice.totalMinor) ? BigInt(invoice.totalMinor) : undefined;
  const enteredMinor = amountMinor === undefined ? undefined : BigInt(amountMinor);
  const exceedsDue =
    enteredMinor !== undefined && dueMinor !== undefined && enteredMinor > dueMinor;
  const remainingMinor =
    enteredMinor !== undefined &&
    dueMinor !== undefined &&
    enteredMinor > 0n &&
    enteredMinor <= dueMinor
      ? (dueMinor - enteredMinor).toString()
      : undefined;
  const locked = pending || loading || !!retry.current;
  return (
    <section
      className="operator-register basic-cash-counter"
      lang="bn"
      aria-label="নগদ ফি কাউন্টার"
    >
      <div className="management-module-header">
        <div>
          <h2>নগদ ফি আদায়</h2>
          <p className="management-module-subtitle">
            শিক্ষার্থী খুঁজে তাৎক্ষণিক ফি আদায়, রশিদ প্রিন্ট ও দৈনিক কাউন্টার হিসাব পরিচালনা করুন।
          </p>
        </div>
        {data?.cashierSession ? (
          <p className="management-counter-badge" data-state="open">
            কাউন্টার খোলা · প্রত্যাশিত নগদ ৳{money(data.cashierSession.expectedMinor)}
          </p>
        ) : data ? (
          <p className="management-counter-badge" data-state="closed">
            কাউন্টার বন্ধ
          </p>
        ) : null}
      </div>
      <nav className="management-work-tabs" aria-label="কাউন্টারের কাজ">
        {(
          [
            ['collect', 'ফি আদায়'],
            ['dues', 'বকেয়া তালিকা'],
            ['receipts', 'রশিদ'],
            ['refunds', 'সংশোধন ও অনুমোদন'],
            ['session', 'কাউন্টার হিসাব'],
          ] as const
        )
          .filter(([key]) =>
            key === 'collect'
              ? canCollect
              : key === 'refunds'
                ? [
                    'billing.refund.request',
                    'billing.refund.approve',
                    'billing.refund.settle',
                  ].some((c) => capabilities.includes(c))
                : key === 'session'
                  ? ['cashier.session.open', 'cashier.session.close'].some((c) =>
                      capabilities.includes(c),
                    )
                  : true,
          )
          .map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={view === key}
              disabled={locked}
              onClick={() => setView(key)}
            >
              {label}
            </button>
          ))}
      </nav>
      <ManagementReadStatus
        loading={loading}
        error={readError}
        onRetry={pending || retry.current ? undefined : () => setRevision((x) => x + 1)}
      />
      {data && !data.cashierSession && capabilities.includes('cashier.session.open') ? (
        <form onSubmit={(e) => sessionForm(e, 'open')}>
          <label>
            প্রারম্ভিক নগদ (টাকা)
            <input name="cash" inputMode="decimal" defaultValue="0" required />
          </label>
          <button disabled={locked}>কাউন্টার খুলুন</button>
        </form>
      ) : null}
      <div className="management-work-panel" hidden={view !== 'dues'}>
        <div className="management-filter-toolbar">
          <label>
            শ্রেণি / শাখা বা শিক্ষার্থী ফিল্টার
            <input
              type="search"
              value={classFilter}
              onChange={(e) => setClassFilter(e.target.value)}
              placeholder="যেমন: ষষ্ঠ, হিফজ বা শিক্ষার্থীর নাম…"
              maxLength={80}
            />
          </label>
          <button type="button" onClick={() => window.print()}>
            বকেয়া তালিকা প্রিন্ট / PDF
          </button>
        </div>
        {(() => {
          const needle = classFilter.normalize('NFKC').trim().toLocaleLowerCase();
          const dueRows = (data?.invoices ?? []).filter((i) => {
            if (BigInt(i.balanceMinor || '0') <= 0n) return false;
            if (!needle) return true;
            return `${i.studentName} ${i.className ?? ''} ${i.invoiceNumber}`
              .normalize('NFKC')
              .toLocaleLowerCase()
              .includes(needle);
          });
          const totalDueMinor = dueRows.reduce(
            (sum, item) => sum + BigInt(item.balanceMinor || '0'),
            0n,
          );
          return (
            <>
              <p role="status">
                মোট বকেয়া শিক্ষার্থী/ইনভয়েস: {dueRows.length.toLocaleString('bn-BD')} · মোট বকেয়া: ৳
                {money(totalDueMinor.toString())}
              </p>
              {data ? (
                <ReportCsv
                  name={'class-dues-' + data.date}
                  rows={[
                    ['Student', 'Class', 'Invoice', 'Due date', 'Balance BDT'],
                    ...dueRows.map((i) => [
                      i.studentName,
                      i.className ?? '',
                      i.invoiceNumber,
                      i.dueDate,
                      (Number(i.balanceMinor) / 100).toFixed(2),
                    ]),
                  ]}
                />
              ) : null}
              <div className="operator-register__table">
                <table>
                  <thead>
                    <tr>
                      <th>শিক্ষার্থী</th>
                      <th>শ্রেণি</th>
                      <th>ইনভয়েস</th>
                      <th>শেষ তারিখ</th>
                      <th>বকেয়া</th>
                      <th>রিমাইন্ডার</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dueRows.map((i) => {
                      const waPhone = normalizeBdWaPhone(i.guardianPhone);
                      const waText = `${brand?.school || 'স্কুল অফিস'}\nসম্মানিত অভিভাবক, শিক্ষার্থী ${i.studentName}-এর ইনভয়েস ${i.invoiceNumber} বাবদ বকেয়া ৳${money(i.balanceMinor)} (শেষ তারিখ: ${i.dueDate})। অনুগ্রহ করে সুবিধামতো সময়ে পরিশোধ করুন।`;
                      return (
                        <tr key={i.invoiceId}>
                          <td>{i.studentName}</td>
                          <td>{i.className || '—'}</td>
                          <td>{i.invoiceNumber}</td>
                          <td>{i.dueDate}</td>
                          <td>
                            <strong>৳{money(i.balanceMinor)}</strong>
                          </td>
                          <td>
                            <a
                              href={`https://wa.me/${waPhone}?text=${encodeURIComponent(waText)}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{ fontWeight: 700, color: '#047857', textDecoration: 'none' }}
                            >
                              WhatsApp ↗
                            </a>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          );
        })()}
      </div>
      <div className="management-work-panel" hidden={view !== 'collect'}>
        <form
          className="management-filter-toolbar"
          onSubmit={(e) => {
            e.preventDefault();
            if (locked) return;
            if (query !== search.trim()) {
              setSelected('');
              setAmount('');
            }
            setQuery(search.trim());
            setRevision((x) => x + 1);
          }}
        >
          <label>
            শিক্ষার্থী নাম, নম্বর বা ইনভয়েস
            <input
              ref={searchRef}
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              maxLength={120}
            />
          </label>
          <button type="submit" disabled={locked}>
            খুঁজুন / রিফ্রেশ
          </button>
        </form>
        {data ? (
          <ReportCsv
            name={'dues-' + data.date}
            rows={[
              ['Student', 'Invoice', 'Due date', 'Total minor BDT', 'Balance minor BDT'],
              ...data.invoices.map((i) => [
                i.studentName,
                i.invoiceNumber,
                i.dueDate,
                i.totalMinor,
                i.balanceMinor,
              ]),
            ]}
          />
        ) : null}
        {data && !loading && !data.invoices.length ? (
          <p role="status">কোনো আদায়যোগ্য ইনভয়েস পাওয়া যায়নি।</p>
        ) : null}
        <div className="management-cash-workspace">
          <div className="operator-register__table">
            <table>
              <thead>
                <tr>
                  <th>শিক্ষার্থী</th>
                  <th>ইনভয়েস</th>
                  <th>তারিখ</th>
                  <th>দাবি</th>
                  <th>অবশিষ্ট</th>
                  <th>আদায়</th>
                </tr>
              </thead>
              <tbody>
                {data?.invoices.map((i) => (
                  <tr key={i.invoiceId} data-selected={selected === i.invoiceId}>
                    <td>{i.studentName}</td>
                    <td>{i.invoiceNumber}</td>
                    <td>{i.dueDate}</td>
                    <td>৳{money(i.totalMinor)}</td>
                    <td>৳{money(i.balanceMinor)}</td>
                    <td>
                      <button
                        type="button"
                        disabled={locked || !data.cashierSession || !canCollect}
                        onClick={() => {
                          if (retry.current) {
                            setMessage('আগের অনুরোধ আগে পুনরায় যাচাই করুন।');
                            return;
                          }
                          setSelected(i.invoiceId);
                          setAmount('');
                        }}
                      >
                        নগদ
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {invoice && data?.cashierSession && canCollect ? (
            <form
              className="management-payment-panel"
              onSubmit={(e) => {
                e.preventDefault();
                void submit('collect', amount);
              }}
            >
              <div className="management-payment-context" aria-label="নির্বাচিত ইনভয়েস">
                <strong>{invoice.studentName}</strong>
                <p>
                  ইনভয়েস: {invoice.invoiceNumber} · শেষ তারিখ: {invoice.dueDate}
                </p>
                <dl>
                  <div>
                    <dt>মোট দাবি</dt>
                    <dd>৳{money(invoice.totalMinor)}</dd>
                  </div>
                  {totalMinor !== undefined && dueMinor !== undefined && totalMinor >= dueMinor ? (
                    <div>
                      <dt>আগে আদায়</dt>
                      <dd>৳{money((totalMinor - dueMinor).toString())}</dd>
                    </div>
                  ) : null}
                  <div>
                    <dt>এখন বকেয়া</dt>
                    <dd>৳{money(invoice.balanceMinor)}</dd>
                  </div>
                </dl>
              </div>
              <label>
                জমা (টাকা)
                <input
                  ref={amountRef}
                  autoComplete="off"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  inputMode="decimal"
                  maxLength={13}
                  required
                  disabled={locked}
                />
              </label>
              {exceedsDue ? (
                <p className="management-payment-warning" role="alert">
                  নির্বাচিত ইনভয়েসের বকেয়ার বেশি আদায় করা যাবে না।
                </p>
              ) : remainingMinor !== undefined ? (
                <p className="management-payment-estimate" role="status" aria-live="polite">
                  এই টাকা আদায় হলে আনুমানিক বাকি ৳{money(remainingMinor)} থাকবে।
                </p>
              ) : null}
              <div className="cash-quick-amounts" role="group" aria-label="দ্রুত টাকার পরিমাণ">
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => {
                    if (!/^\d+$/.test(invoice.balanceMinor)) {
                      setMessage('বকেয়ার তথ্য যাচাই করুন।');
                      return;
                    }
                    const minor = BigInt(invoice.balanceMinor);
                    setAmount(
                      (minor / 100n).toString() + '.' + (minor % 100n).toString().padStart(2, '0'),
                    );
                    amountRef.current?.focus();
                  }}
                >
                  সম্পূর্ণ বকেয়া
                </button>
                {dueMinor !== undefined && dueMinor >= 200n ? (
                  <button
                    type="button"
                    disabled={locked}
                    onClick={() => {
                      const half = dueMinor / 2n;
                      setAmount(
                        (half / 100n).toString() + '.' + (half % 100n).toString().padStart(2, '0'),
                      );
                      amountRef.current?.focus();
                    }}
                  >
                    অর্ধেক (৫০%)
                  </button>
                ) : null}
                {dueMinor !== undefined && dueMinor >= 50000n ? (
                  <button
                    type="button"
                    disabled={locked}
                    onClick={() => {
                      setAmount('500.00');
                      amountRef.current?.focus();
                    }}
                  >
                    ৳৫০০
                  </button>
                ) : null}
                {dueMinor !== undefined && dueMinor >= 100000n ? (
                  <button
                    type="button"
                    disabled={locked}
                    onClick={() => {
                      setAmount('1000.00');
                      amountRef.current?.focus();
                    }}
                  >
                    ৳১,০০০
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => {
                    const schoolLabel = brand?.school || 'স্কুল অফিস';
                    const text = `${schoolLabel}\nসম্মানিত অভিভাবক, শিক্ষার্থী ${invoice.studentName}-এর ইনভয়েস ${invoice.invoiceNumber} বাবদ বকেয়া ৳${money(invoice.balanceMinor)} (শেষ তারিখ: ${invoice.dueDate})। অনুগ্রহ করে সুবিধামতো সময়ে পরিশোধ করুন। ধন্যবাদ।`;
                    void navigator.clipboard
                      ?.writeText(text)
                      .then(() => setMessage('বকেয়া রিমাইন্ডার বার্তা কপি হয়েছে।'))
                      .catch(() => setMessage('বার্তা কপি করা যায়নি।'));
                  }}
                >
                  বকেয়া রিমাইন্ডার কপি
                </button>
              </div>
              <button
                disabled={
                  locked ||
                  dueMinor === undefined ||
                  enteredMinor === undefined ||
                  enteredMinor <= 0n ||
                  exceedsDue
                }
                type="submit"
              >
                জমা গ্রহণ ও রশিদ
              </button>
              <button
                type="button"
                disabled={locked}
                onClick={() => {
                  setSelected('');
                  setAmount('');
                  searchRef.current?.focus();
                }}
              >
                নির্বাচন বাতিল
              </button>
            </form>
          ) : (
            <p className="management-payment-panel">আদায়ের জন্য অনুমোদিত ইনভয়েস নির্বাচন করুন।</p>
          )}
        </div>
      </div>
      <p role="status">{message}</p>
      {retry.current && !pending && !loading ? (
        <button
          type="button"
          onClick={() => {
            const saved = retry.current;
            if (!saved) return;
            const action = (JSON.parse(saved.body) as { action: string }).action;
            if (
              action === 'open' ||
              action === 'collect' ||
              action === 'close' ||
              action === 'reverse-request' ||
              action === 'reverse-approve' ||
              action === 'reverse-settle'
            )
              void execute(action, saved.body);
          }}
        >
          আগের অনুরোধ পুনরায় যাচাই করুন
        </button>
      ) : null}
      <div className="management-work-panel" hidden={view !== 'session'}>
        {data?.cashierSession && capabilities.includes('cashier.session.close') ? (
          <details>
            <summary>দিনের হিসাব বন্ধ করুন</summary>
            <form onSubmit={(e) => sessionForm(e, 'close')}>
              <label>
                গণনাকৃত নগদ (টাকা)
                <input name="cash" inputMode="decimal" required />
              </label>
              <button type="submit" disabled={locked}>
                কাউন্টার বন্ধ করুন
              </button>
            </form>
          </details>
        ) : null}
      </div>
      <div className="management-work-panel" hidden={view !== 'receipts'}>
        <h3>রশিদ পুনর্মুদ্রণ</h3>
        <div className="operator-register__table">
          <table>
            <thead>
              <tr>
                <th>রশিদ</th>
                <th>পরিমাণ</th>
                <th>অবস্থা</th>
                <th>প্রিন্ট</th>
              </tr>
            </thead>
            <tbody>
              {data?.receipts.map((r) => (
                <tr key={r.paymentId}>
                  <td>{r.receiptNumber}</td>
                  <td>৳{money(r.amountMinor)}</td>
                  <td>{r.status === 'settled' ? 'আদায় হয়েছে' : r.status}</td>
                  <td>
                    <button
                      type="button"
                      disabled={locked}
                      onClick={() => void loadReceipt(r.paymentId)}
                    >
                      রশিদ দেখুন
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="management-work-panel" hidden={view !== 'refunds'}>
        {capabilities.includes('billing.refund.request') && data?.cashierSession ? (
          <details>
            <summary>ভুল আদায় সংশোধনের আবেদন</summary>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (reversePayment)
                  void execute(
                    'reverse-request',
                    JSON.stringify({
                      action: 'reverse-request',
                      paymentId: reversePayment.paymentId,
                      reason: reverseReason,
                    }),
                  );
              }}
            >
              <label>
                রশিদ
                <select
                  aria-label="সংশোধনের রশিদ"
                  value={reversePayment?.paymentId ?? ''}
                  onChange={(event) =>
                    setReversePayment(
                      data.receipts.find((item) => item.paymentId === event.target.value),
                    )
                  }
                  required
                  disabled={locked}
                >
                  <option value="">নির্বাচন করুন</option>
                  {data.receipts
                    .filter(
                      (item) =>
                        item.status === 'settled' &&
                        !data.refunds.some(
                          (f) => f.paymentId === item.paymentId && f.status !== 'rejected',
                        ),
                    )
                    .map((item) => (
                      <option key={item.paymentId} value={item.paymentId}>
                        {item.receiptNumber} · ৳{money(item.amountMinor)}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                সংশোধনের কারণ
                <textarea
                  value={reverseReason}
                  onChange={(e) => setReverseReason(e.target.value)}
                  minLength={8}
                  maxLength={500}
                  required
                  disabled={locked}
                />
              </label>
              <button type="submit" disabled={locked || !reversePayment}>
                অনুমোদনের অনুরোধ
              </button>
            </form>
          </details>
        ) : null}
        <h3>সংশোধন ও অনুমোদন</h3>
        <div className="operator-register__table">
          <table>
            <thead>
              <tr>
                <th>রশিদ</th>
                <th>পরিমাণ</th>
                <th>কারণ</th>
                <th>অবস্থা</th>
                <th>কাজ</th>
              </tr>
            </thead>
            <tbody>
              {data?.refunds.map((f) => (
                <tr key={f.refundId}>
                  <td>{f.receiptNumber}</td>
                  <td>৳{money(f.amountMinor)}</td>
                  <td>{f.reason}</td>
                  <td>{f.status}</td>
                  <td>
                    {!f.own &&
                    f.status === 'pending-approval' &&
                    assurance === 'aal2' &&
                    capabilities.includes('billing.refund.approve') ? (
                      <button
                        type="button"
                        disabled={locked}
                        onClick={() =>
                          void execute(
                            'reverse-approve',
                            JSON.stringify({ action: 'reverse-approve', refundId: f.refundId }),
                          )
                        }
                      >
                        অনুমোদন
                      </button>
                    ) : null}
                    {f.own &&
                    f.status === 'approved' &&
                    data.cashierSession &&
                    capabilities.includes('billing.refund.settle') ? (
                      <>
                        <label>
                          <input
                            type="checkbox"
                            checked={confirmedRefund === f.refundId}
                            onChange={(e) => setConfirmedRefund(e.target.checked ? f.refundId : '')}
                            disabled={locked}
                          />{' '}
                          নগদ ফেরত দিয়েছি
                        </label>
                        <button
                          type="button"
                          disabled={locked || confirmedRefund !== f.refundId}
                          onClick={() =>
                            void execute(
                              'reverse-settle',
                              JSON.stringify({
                                action: 'reverse-settle',
                                refundId: f.refundId,
                                confirmedCashReturn: true,
                              }),
                            )
                          }
                        >
                          ফেরত সম্পন্ন করুন
                        </button>
                      </>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <ManagementReadStatus
        loading={receiptLoading}
        error={receiptError}
        onRetry={
          receiptRequestId && !loading && !pending && data
            ? () => void loadReceipt(receiptRequestId)
            : undefined
        }
      />
      {receipt ? (
        <section
          className="basic-cash-receipt"
          aria-label="নগদ রশিদ"
          data-ready={brand ? 'yes' : 'no'}
          data-format={receiptFormat}
          style={brandStyle(brand)}
        >
          {brandError ? <p role="status">{brandError}</p> : null}
          <CashReceiptDocument receipt={receipt} brand={brand} format={receiptFormat} />
          <div className="basic-cash-print-actions">
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
              প্রিন্ট ফরম্যাট:
              <select
                value={receiptFormat}
                onChange={(e) => setReceiptFormat(e.target.value as ReceiptPrintFormat)}
              >
                <option value="a5-dual">A5 দ্বৈত কপি (অফিস + অভিভাবক)</option>
                <option value="thermal-80">POS থার্মাল 80mm</option>
                <option value="thermal-58">POS থার্মাল 58mm</option>
              </select>
            </label>
            <button type="button" disabled={!brand} onClick={() => window.print()}>
              প্রিন্ট / PDF
            </button>
            <button
              type="button"
              onClick={() => {
                const text = `${receipt.schoolName}\nফি রশিদ নং: ${receipt.receiptNumber}\nশিক্ষার্থী: ${receipt.studentName}\nইনভয়েস: ${receipt.invoiceNumber}\nজমা: ৳${money(receipt.amountMinor)}\nঅবস্থা: আদায় সম্পন্ন। ধন্যবাদ।`;
                void navigator.clipboard
                  ?.writeText(text)
                  .then(() => setMessage('রশিদ বার্তা কপি হয়েছে।'))
                  .catch(() => setMessage('রশিদ বার্তা কপি করা যায়নি।'));
              }}
            >
              রশিদ বার্তা কপি
            </button>
            <button
              type="button"
              onClick={() => {
                setReceipt(undefined);
                if (view === 'collect') searchRef.current?.focus();
              }}
            >
              বন্ধ
            </button>
          </div>
        </section>
      ) : null}
    </section>
  );
}
