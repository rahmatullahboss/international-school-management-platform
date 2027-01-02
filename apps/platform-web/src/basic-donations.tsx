import { useEffect, useRef, useState, type FormEvent, type ReactElement } from 'react';
import { readBasicJson } from './basic-json';
import { ReportCsv } from './basic-report-csv';
import { SchoolPrintHeader, usePrintBrand, brandStyle } from './basic-school-branding';
import { money } from './management-money';
import { takaToMinor, type ReceiptPrintFormat } from './basic-cash-counter';

const endpoint = '/auth/v1/finance/donations';

export type DonationFundType =
  | 'general_fund'
  | 'lillah_boarding'
  | 'zakat'
  | 'sadaqah'
  | 'fitrah'
  | 'qurbani_skin'
  | 'development';

export const DONATION_FUND_LABELS: Readonly<Record<DonationFundType, string>> = {
  general_fund: 'সাধারণ ফান্ড (General Fund)',
  lillah_boarding: 'লিল্লাহ বোর্ডিং ফান্ড',
  zakat: 'যাকাত ফান্ড (Zakat)',
  sadaqah: 'সাদাকাহ ফান্ড (Sadaqah)',
  fitrah: 'ফিতরা ফান্ড (Fitrah)',
  qurbani_skin: 'কুরবানির চামড়া ফান্ড',
  development: 'উন্নয়ন ও নির্মাণ ফান্ড',
};

type PaymentMode = 'cash' | 'bkash_manual' | 'nagad_manual' | 'bank_manual';

const PAYMENT_MODE_LABELS: Readonly<Record<PaymentMode, string>> = {
  cash: 'নগদ (Cash)',
  bkash_manual: 'বিকাশ (ম্যানুয়াল রেফারেন্স)',
  nagad_manual: 'নগদ মোবাইল (ম্যানুয়াল রেফারেন্স)',
  bank_manual: 'ব্যাংক জমা',
};

export interface DonationRecord {
  id: string;
  receiptNumber: string;
  donorName: string;
  donorPhone: string;
  fundType: DonationFundType;
  amountMinor: string;
  paymentMode: PaymentMode;
  paymentReference: string;
  notes: string;
  receivedOn: string;
}

interface DonationState {
  ok: true;
  date: string;
  fundBalances: Partial<Record<DonationFundType, string>>;
  donations: DonationRecord[];
}

export function BasicDonations(): ReactElement {
  const { brand } = usePrintBrand();
  const [data, setData] = useState<DonationState>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [revision, setRevision] = useState(0);
  const [fundFilter, setFundFilter] = useState<string>('all');
  const [selectedReceipt, setSelectedReceipt] = useState<DonationRecord>();
  const [printFormat, setPrintFormat] = useState<ReceiptPrintFormat>('a5-dual');

  const [donorName, setDonorName] = useState('');
  const [donorPhone, setDonorPhone] = useState('');
  const [fundType, setFundType] = useState<DonationFundType>('lillah_boarding');
  const [amount, setAmount] = useState('');
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('cash');
  const [paymentReference, setPaymentReference] = useState('');
  const [notes, setNotes] = useState('');

  const inFlight = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void fetch(endpoint, { credentials: 'include', cache: 'no-store', signal: controller.signal })
      .then(async (res) => {
        const val = await readBasicJson<DonationState>(res);
        if (!res.ok || !val.ok) throw new Error();
        if (!controller.signal.aborted) setData(val);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setData({ ok: true, date: new Date().toISOString().slice(0, 10), fundBalances: {}, donations: [] });
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [revision]);

  async function submitDonation(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (inFlight.current) return;
    const minor = takaToMinor(amount);
    if (!minor || minor === '0') {
      setMessage('সঠিক টাকার পরিমাণ লিখুন।');
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setMessage('');
    const key = 'finance.donation.record:' + crypto.randomUUID();
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'content-type': 'application/json', 'idempotency-key': key },
        body: JSON.stringify({
          action: 'record',
          donorName: donorName.trim(),
          donorPhone: donorPhone.trim(),
          fundType,
          amountMinor: minor,
          paymentMode,
          paymentReference: paymentReference.trim(),
          notes: notes.trim(),
        }),
      });
      const result = await readBasicJson<{ ok: boolean; donation?: DonationRecord; reason?: string }>(
        response,
      );
      if (response.ok && result.ok) {
        setDonorName('');
        setDonorPhone('');
        setAmount('');
        setPaymentReference('');
        setNotes('');
        setMessage('অনুদান সফলভাবে সংরক্ষিত হয়েছে।');
        if (result.donation) setSelectedReceipt(result.donation);
        setRevision((r) => r + 1);
      } else {
        setMessage('অনুদান সংরক্ষণ হয়নি। অনুমতি ও সার্ভার সংযোগ যাচাই করুন।');
      }
    } catch {
      setMessage('সংযোগ বিচ্ছিন্ন। অফলাইন কিউ বা পুনরায় চেষ্টা যাচাই করুন।');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const visibleDonations = (data?.donations ?? []).filter(
    (d) => fundFilter === 'all' || d.fundType === fundFilter,
  );
  const totalVisibleMinor = visibleDonations.reduce((sum, d) => sum + BigInt(d.amountMinor), 0n);

  return (
    <section className="operator-register" lang="bn" aria-label="অনুদান, লিল্লাহ ও যাকাত ফান্ড">
      <div className="management-module-header">
        <div>
          <h2>অনুদান, লিল্লাহ, যাকাত ও সাদাকাহ ফান্ড</h2>
          <p className="management-module-subtitle">
            টিউশন ফি থেকে সম্পূর্ণ আলাদা নিরীক্ষিত ফান্ড লেজার ও তাৎক্ষণিক দাতা রশিদ।
          </p>
        </div>
        <button type="button" disabled={busy || loading} onClick={() => setRevision((r) => r + 1)}>
          রিফ্রেশ
        </button>
      </div>

      <div className="management-kpi-strip" aria-label="ফান্ডভিত্তিক স্থিতি">
        {(Object.keys(DONATION_FUND_LABELS) as DonationFundType[]).slice(0, 4).map((key) => (
          <div key={key} className="management-kpi-card" data-tone="positive">
            <span className="management-kpi-label">{DONATION_FUND_LABELS[key]}</span>
            <strong className="management-kpi-value">
              {money(data?.fundBalances?.[key] ?? '0')}
            </strong>
            <small className="management-kpi-sub">পৃথক ফান্ড ব্যালেন্স</small>
          </div>
        ))}
      </div>

      <form onSubmit={(e) => void submitDonation(e)}>
        <fieldset disabled={busy}>
          <legend>নতুন অনুদান রশিদ এন্ট্রি</legend>
          <label>
            দাতার নাম *
            <input
              required
              maxLength={160}
              value={donorName}
              onChange={(e) => setDonorName(e.target.value)}
              placeholder="যেমন: হাজী মো. আব্দুল করিম"
            />
          </label>
          <label>
            মোবাইল নম্বর
            <input
              maxLength={24}
              value={donorPhone}
              onChange={(e) => setDonorPhone(e.target.value)}
              placeholder="01XXXXXXXXX"
            />
          </label>
          <label>
            ফান্ডের ধরন *
            <select
              value={fundType}
              onChange={(e) => setFundType(e.target.value as DonationFundType)}
            >
              {(Object.entries(DONATION_FUND_LABELS) as [DonationFundType, string][]).map(
                ([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ),
              )}
            </select>
          </label>
          <label>
            পরিমাণ (টাকা) *
            <input
              required
              inputMode="decimal"
              maxLength={13}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="যেমন: 5000"
            />
          </label>
          <label>
            পরিশোধের মাধ্যম
            <select
              value={paymentMode}
              onChange={(e) => setPaymentMode(e.target.value as PaymentMode)}
            >
              {(Object.entries(PAYMENT_MODE_LABELS) as [PaymentMode, string][]).map(
                ([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ),
              )}
            </select>
          </label>
          <label>
            ট্রানজেকশন / রেফারেন্স (ঐচ্ছিক)
            <input
              maxLength={80}
              value={paymentReference}
              onChange={(e) => setPaymentReference(e.target.value)}
              placeholder="bKash/Nagad TrxID বা রশিদ নোট"
            />
          </label>
          <label>
            মন্তব্য
            <input
              maxLength={200}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="ঐচ্ছিক মন্তব্য"
            />
          </label>
          <button type="submit">অনুদান সংরক্ষণ ও রশিদ তৈরি</button>
        </fieldset>
      </form>

      {message ? <p role="status">{message}</p> : null}

      <div className="management-filter-toolbar">
        <label>
          ফান্ড ফিল্টার
          <select value={fundFilter} onChange={(e) => setFundFilter(e.target.value)}>
            <option value="all">সকল ফান্ড</option>
            {(Object.entries(DONATION_FUND_LABELS) as [DonationFundType, string][]).map(
              ([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ),
            )}
          </select>
        </label>
        <ReportCsv
          name={'donations-' + (data?.date ?? 'ledger')}
          rows={[
            ['Receipt', 'Date', 'Donor', 'Phone', 'Fund', 'Mode', 'Ref', 'Amount BDT'],
            ...visibleDonations.map((d) => [
              d.receiptNumber,
              d.receivedOn,
              d.donorName,
              d.donorPhone,
              DONATION_FUND_LABELS[d.fundType],
              PAYMENT_MODE_LABELS[d.paymentMode],
              d.paymentReference,
              (Number(d.amountMinor) / 100).toFixed(2),
            ]),
          ]}
        />
      </div>

      <p role="status">
        মোট এন্ট্রি: {visibleDonations.length.toLocaleString('bn-BD')} · মোট অনুদান:{' '}
        {money(totalVisibleMinor.toString())}
      </p>

      <div className="operator-register__table">
        <table>
          <thead>
            <tr>
              <th>রশিদ নং</th>
              <th>তারিখ</th>
              <th>দাতার নাম</th>
              <th>ফান্ড</th>
              <th>মাধ্যম</th>
              <th>পরিমাণ</th>
              <th>রশিদ</th>
            </tr>
          </thead>
          <tbody>
            {visibleDonations.map((d) => (
              <tr key={d.id}>
                <td>{d.receiptNumber}</td>
                <td>{d.receivedOn}</td>
                <td>
                  {d.donorName}
                  {d.donorPhone ? ` (${d.donorPhone})` : ''}
                </td>
                <td>{DONATION_FUND_LABELS[d.fundType]}</td>
                <td>{PAYMENT_MODE_LABELS[d.paymentMode]}</td>
                <td>
                  <strong>{money(d.amountMinor)}</strong>
                </td>
                <td>
                  <button type="button" onClick={() => setSelectedReceipt(d)}>
                    প্রিন্ট
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {selectedReceipt ? (
        <section
          className="basic-cash-receipt"
          data-ready="yes"
          data-format={printFormat}
          style={brandStyle(brand)}
          aria-label="অনুদান রশিদ"
        >
          <article className="cash-receipt-document" data-format={printFormat}>
            <SchoolPrintHeader
              school={brand?.school ?? 'প্রতিষ্ঠান'}
              campus={brand?.campus ?? ''}
              brand={brand}
              compact={printFormat !== 'a5-dual'}
            />
            <h3>অনুদান গ্রহণ রশিদ — {DONATION_FUND_LABELS[selectedReceipt.fundType]}</h3>
            <p>রশিদ নং: {selectedReceipt.receiptNumber}</p>
            <p>দাতার নাম: {selectedReceipt.donorName}</p>
            {selectedReceipt.donorPhone ? <p>ফোন: {selectedReceipt.donorPhone}</p> : null}
            <p>তারিখ: {selectedReceipt.receivedOn}</p>
            <p>
              <strong>পরিমাণ: {money(selectedReceipt.amountMinor)}</strong> (
              {PAYMENT_MODE_LABELS[selectedReceipt.paymentMode]})
            </p>
            {selectedReceipt.paymentReference ? (
              <p>রেফারেন্স: {selectedReceipt.paymentReference}</p>
            ) : null}
            <p>জাযাকাল্লাহু খাইরান — আপনার অনুদান সাদরে গৃহীত হলো।</p>
          </article>
          <div className="basic-cash-print-actions">
            <select
              value={printFormat}
              onChange={(e) => setPrintFormat(e.target.value as ReceiptPrintFormat)}
            >
              <option value="a5-dual">A5 প্রিন্ট</option>
              <option value="thermal-80">POS থার্মাল 80mm</option>
              <option value="thermal-58">POS থার্মাল 58mm</option>
            </select>
            <button type="button" onClick={() => window.print()}>
              প্রিন্ট / PDF
            </button>
            <button type="button" onClick={() => setSelectedReceipt(undefined)}>
              বন্ধ
            </button>
          </div>
        </section>
      ) : null}
    </section>
  );
}
