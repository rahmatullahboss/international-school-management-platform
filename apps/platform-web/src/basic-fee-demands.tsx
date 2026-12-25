import { ManagementReadStatus } from './management-read-status';
import { readBasicJson } from './basic-json';
import { useEffect, useRef, useState, type FormEvent, type ReactElement } from 'react';
import { takaToMinor } from './basic-cash-counter';
import { newOperatorIdempotencyKey } from './production-operator-command';
import { formatOperatorMinorAmount } from './production-operator-money';
import { SchoolFeeCadencePreview } from './school-fee-cadence-preview';
import { feeCadenceLabel, feeCadenceLiveWritable } from './school-fee-cadence';
import {
  inspectOpeningDueCsv,
  openingDueCsvHeader,
  openingDueCsvTemplate,
  openingDueImportKey,
  type OpeningDueCsvError,
  type OpeningDueCsvRow,
} from './basic-opening-due-csv';

const endpoint = '/auth/v1/finance/fee-demands';
type Action = 'fee-item' | 'fee-schedule' | 'fee-generate' | 'fee-post' | 'fee-opening';
type BasicOption = { id: string; name: string };
interface FeeData {
  ok: true;
  date: string;
  openingCutover: string | null;
  recurringAllowed?: boolean;
  termlyEnabled?: boolean;
  terms?: { id: string; sectionId: string; name: string; startsOn: string; endsOn: string }[];
  students: (BasicOption & { sectionId: string; roll: number | null })[];
  sections: BasicOption[];
  items: (BasicOption & { code: string; amountMinor: string })[];
  accounts: (BasicOption & { code: string })[];
  schedules: (BasicOption & {
    sectionName: string;
    sectionId: string;
    frequency: string;
    amountMinor: string;
    startsOn: string;
    endsOn: string | null;
  })[];
  drafts: {
    invoiceId: string;
    invoiceNumber: string;
    studentName: string;
    description: string;
    totalMinor: string;
    dueDate: string;
    own: boolean;
  }[];
}
const money = (value: string) => formatOperatorMinorAmount('BDT', value);
const commands = {
  'fee-item': 'finance.fee.item',
  'fee-schedule': 'finance.fee.schedule',
  'fee-generate': 'finance.fee.generate',
  'fee-post': 'finance.fee.post',
  'fee-opening': 'finance.fee.opening',
} as const;
const errors: Record<string, string> = {
  'permission-denied': 'এই কাজের অনুমতি নেই।',
  'release-not-authorized': 'এই প্রতিষ্ঠানের পুনরাবৃত্ত ফি বিলিং অনুমোদন নেই অথবা বাতিল হয়েছে।',
  'scope-not-found': 'নির্বাচিত তথ্য এই ক্যাম্পাসের নয় অথবা যোগ্য শিক্ষার্থী নেই।',
  conflict: 'বিদ্যমান তথ্যের সঙ্গে বিরোধ রয়েছে।',
  'independent-approval-required': 'অন্য অনুমোদিত ব্যক্তিকে দিয়ে দাবি চূড়ান্ত করুন।',
  'posting-config-required': 'অনুমোদিত হিসাব খাত সেটআপ প্রয়োজন।',
  'posting-period-required': 'চলতি হিসাবকাল খোলা নেই।',
  'receipt-config-required': 'ইনভয়েস নম্বর সেটআপ প্রয়োজন।',
  'basic-fee-legacy-reconcile': 'পুরোনো ইনভয়েসের ফি-মাস যাচাই প্রয়োজন; দ্বৈত দাবি তৈরি হয়নি।',
  'basic-fee-guardian-required': 'অভিভাবকের তথ্য অনুপস্থিত। আগে শিক্ষার্থীর তথ্য সংশোধন করুন।',
  'basic-fee-assignment-review': 'বিদ্যমান ফি বরাদ্দ বা ছাড় যাচাই প্রয়োজন।',
  'basic-fee-ambiguous-account': 'একাধিক বিলিং অ্যাকাউন্ট পাওয়া গেছে; আগে মিলিয়ে নিন।',
  'opening-period-required': 'এই সময়ের জন্য অনুমোদিত পুরনো বকেয়া আমদানি ব্যবহার করুন।',
  'basic-fee-opening-conflict': 'আগের বকেয়ার তথ্যের সঙ্গে পরিমাণ বা সূত্র মিলছে না।',
  'basic-fee-account-permission': 'নতুন বিলিং অ্যাকাউন্ট তৈরির অনুমতি প্রয়োজন।',
};
export function BasicFeeDemands({
  capabilities,
  assurance,
  cashierHref = '/finance/cashier',
}: {
  capabilities: readonly string[];
  assurance: 'aal1' | 'aal2';
  cashierHref?: '/admin/cashier' | '/finance/cashier';
}): ReactElement {
  const [data, setData] = useState<FeeData>();
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);
  const [readError, setReadError] = useState('');
  const [pending, setPending] = useState(false);
  const [openingSchedule, setOpeningSchedule] = useState('');
  const [openingCsvRows, setOpeningCsvRows] = useState<OpeningDueCsvRow[]>([]);
  const [openingCsvErrors, setOpeningCsvErrors] = useState<OpeningDueCsvError[]>([]);
  const [openingCsvTotal, setOpeningCsvTotal] = useState('0');
  const openingCsvGen = useRef(0);
  const [generateSchedule, setGenerateSchedule] = useState('');
  const [scheduleSection, setScheduleSection] = useState('');
  const [scheduleFrequency, setScheduleFrequency] = useState('monthly');
  const inFlight = useRef(false);
  const retry = useRef<{ action: Action; body: string; key: string } | undefined>(undefined);
  const canConfigure = capabilities.includes('billing.fee.write');
  const canGenerate = capabilities.includes('billing.invoice.write');
  const canPost = capabilities.includes('billing.invoice.post') && assurance === 'aal2';
  const recurringAllowed = data?.recurringAllowed === true;
  const termlyAllowed = recurringAllowed && data?.termlyEnabled === true;
  const terms = data?.terms ?? [];
  const selectedGenerate = data?.schedules.find((schedule) => schedule.id === generateSchedule);
  const publishedGenerateTerm = terms.find(
    (term) =>
      term.sectionId === selectedGenerate?.sectionId &&
      term.startsOn === selectedGenerate.startsOn &&
      (selectedGenerate.endsOn === null || term.endsOn <= selectedGenerate.endsOn),
  );
  const writable = (schedule: NonNullable<typeof selectedGenerate>) =>
    feeCadenceLiveWritable(schedule.frequency, recurringAllowed, termlyAllowed) &&
    (schedule.frequency !== 'termly' ||
      (publishedGenerateTerm !== undefined && schedule.id === selectedGenerate?.id));
  const generatingRecurring =
    selectedGenerate !== undefined &&
    ['weekly', 'quarterly', 'annually', 'termly'].includes(selectedGenerate.frequency);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setReadError('');
    void fetch(endpoint, { credentials: 'include', cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const value = await readBasicJson<FeeData>(response);
        if (
          !response.ok ||
          !value.ok ||
          !Array.isArray(value.sections) ||
          !Array.isArray(value.items) ||
          !Array.isArray(value.accounts) ||
          !Array.isArray(value.schedules) ||
          !Array.isArray(value.drafts) ||
          !Array.isArray(value.students) ||
          (value.recurringAllowed !== undefined && typeof value.recurringAllowed !== 'boolean') ||
          (value.termlyEnabled !== undefined && typeof value.termlyEnabled !== 'boolean') ||
          (value.terms !== undefined &&
            (!Array.isArray(value.terms) ||
              !value.terms.every(
                (term) =>
                  typeof term.id === 'string' &&
                  typeof term.sectionId === 'string' &&
                  typeof term.name === 'string' &&
                  typeof term.startsOn === 'string' &&
                  /^\d{4}-\d{2}-\d{2}$/.test(term.startsOn) &&
                  typeof term.endsOn === 'string' &&
                  /^\d{4}-\d{2}-\d{2}$/.test(term.endsOn) &&
                  term.endsOn >= term.startsOn,
              )))
        )
          throw new Error();
        if (!controller.signal.aborted) setData(value);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setData(undefined);
          setReadError('ফি সেটআপের তথ্য পাওয়া যায়নি।');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [revision]);
  async function execute(action: Action, body: string): Promise<void> {
    if (inFlight.current || loading) return;
    if (retry.current && retry.current.body !== body) {
      setMessage('আগের অনিশ্চিত অনুরোধ পুনরায় যাচাই করুন।');
      return;
    }
    const key = retry.current?.key ?? newOperatorIdempotencyKey(commands[action]);
    retry.current = { action, body, key };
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
      const value = await readBasicJson<{
        ok: boolean;
        reason?: string;
        created?: number;
        existing?: number;
        invoiceNumber?: string;
      }>(response);
      if (response.ok && value.ok) {
        retry.current = undefined;
        setRevision((x) => x + 1);
        setMessage(
          action === 'fee-generate' || action === 'fee-opening'
            ? 'নতুন খসড়া ' + (value.created ?? 0) + 'টি, বিদ্যমান ' + (value.existing ?? 0) + 'টি।'
            : action === 'fee-post'
              ? 'দাবি চূড়ান্ত হয়েছে; নগদ কাউন্টারে পাওয়া যাবে।'
              : 'ফি সেটআপ সংরক্ষিত হয়েছে।',
        );
      } else {
        if (response.status >= 400 && response.status < 500) retry.current = undefined;
        setMessage(
          errors[value.reason ?? ''] ?? 'কাজ সম্পন্ন হয়নি। সেটআপ যাচাই করুন অথবা আবার চেষ্টা করুন।',
        );
      }
    } catch {
      setMessage('সংযোগ বিচ্ছিন্ন। একই অনুরোধ পুনরায় যাচাই করুন।');
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }
  function submit(event: FormEvent<HTMLFormElement>, action: Action): void {
    event.preventDefault();
    if (loading || pending || retry.current || !data) return;
    const form = new FormData(event.currentTarget);
    const value = (name: string) => {
      const entry = form.get(name);
      return typeof entry === 'string' ? entry : '';
    };
    let payload: Record<string, unknown>;
    if (action === 'fee-item') {
      const amountMinor = takaToMinor(value('amount'));
      if (!amountMinor || amountMinor === '0') {
        setMessage('সঠিক টাকার পরিমাণ লিখুন।');
        return;
      }
      payload = {
        code: value('code').trim(),
        name: value('name').trim(),
        amountMinor,
        incomeAccountId: value('incomeAccountId'),
      };
    } else if (action === 'fee-schedule') {
      const frequency = value('frequency');
      const term =
        frequency === 'termly' && termlyAllowed
          ? terms.find((row) => row.id === value('termId') && row.sectionId === value('sectionId'))
          : undefined;
      if (frequency === 'termly' && !term) {
        setMessage('এই শ্রেণির প্রকাশিত টার্ম ও অনুমোদিত সময়সূচি নির্বাচন করুন।');
        return;
      }
      payload = {
        feeItemId: value('feeItemId'),
        sectionId: value('sectionId'),
        frequency,
        startsOn: term?.startsOn ?? value('startsOn'),
        endsOn: term?.endsOn ?? (value('endsOn') || null),
        dueDays: Number(value('dueDays')),
      };
    } else if (action === 'fee-generate') {
      const selected = data.schedules.find((schedule) => schedule.id === value('scheduleId'));
      if (!selected || !writable(selected)) {
        setMessage('এই ফি সময়সূচিতে এখনো লাইভ দাবি তৈরির অনুমোদন নেই।');
        return;
      }
      payload = ['weekly', 'quarterly', 'annually', 'termly'].includes(selected.frequency)
        ? { scheduleId: selected.id, occurrenceOn: value('occurrenceOn') }
        : { scheduleId: selected.id, month: value('month') };
    } else if (action === 'fee-opening') {
      const selected = data.schedules.find((schedule) => schedule.id === value('scheduleId'));
      if (!selected || !feeCadenceLiveWritable(selected.frequency)) {
        setMessage('এই সময়সূচিতে পুরনো বকেয়া আমদানি সমর্থিত নয়।');
        return;
      }
      const amountMinor = takaToMinor(value('amount'));
      if (!amountMinor || amountMinor === '0') {
        setMessage('সঠিক টাকার পরিমাণ লিখুন।');
        return;
      }
      payload = {
        scheduleId: selected.id,
        studentId: value('studentId'),
        month: value('month'),
        originalDueDate: value('originalDueDate'),
        reference: value('reference').trim(),
        amountMinor,
      };
    } else return;
    void execute(action, JSON.stringify({ action, ...payload }));
  }
  function downloadOpeningTemplate(): void {
    const blob = new Blob([openingDueCsvTemplate], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'opening-dues-template.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function importOpeningCsv(): Promise<void> {
    if (loading || pending || inFlight.current || retry.current || !data || !openingCsvRows.length)
      return;
    const selected = data.schedules.find((s) => s.id === openingSchedule);
    if (!selected || !feeCadenceLiveWritable(selected.frequency)) {
      setMessage('এই সময়সূচিতে পুরনো বকেয়া আমদানি সমর্থিত নয়।');
      return;
    }
    if (
      !window.confirm(
        `${openingCsvRows.length}টি পুরনো বকেয়া (মোট ${money(openingCsvTotal)}) খসড়া হিসেবে তৈরি করবেন?`,
      )
    )
      return;
    inFlight.current = true;
    setPending(true);
    setMessage('');
    let created = 0;
    let existing = 0;
    const failed: string[] = [];
    try {
      for (const row of openingCsvRows) {
        const key = await openingDueImportKey(
          selected.id,
          row.studentId,
          row.month,
          row.originalDueDate,
        );
        const response = await fetch(endpoint, {
          method: 'POST',
          credentials: 'include',
          cache: 'no-store',
          headers: { 'content-type': 'application/json', 'idempotency-key': key },
          body: JSON.stringify({
            action: 'fee-opening',
            scheduleId: selected.id,
            studentId: row.studentId,
            month: row.month,
            originalDueDate: row.originalDueDate,
            reference: row.reference,
            amountMinor: row.amountMinor,
          }),
        });
        const value = await readBasicJson<{
          ok: boolean;
          reason?: string;
          created?: number;
          existing?: number;
        }>(response);
        if (response.ok && value.ok) {
          created += value.created ?? 0;
          existing += value.existing ?? 0;
        } else if (response.status >= 400 && response.status < 500) {
          failed.push(`সারি ${row.line} (${row.studentName})`);
        } else {
          throw new Error('opening csv interrupted');
        }
      }
      setMessage(
        `CSV পুরনো বকেয়া: নতুন খসড়া ${created}টি, বিদ্যমান ${existing}টি` +
          (failed.length ? `, ব্যর্থ: ${failed.slice(0, 5).join(', ')}।` : '।'),
      );
      if (failed.length === 0) {
        setOpeningCsvRows([]);
        setOpeningCsvTotal('0');
      }
    } catch {
      setMessage(
        `আমদানি থেমেছে (নতুন ${created}টি, বিদ্যমান ${existing}টি)। একই CSV দিয়ে পুনরায় চেষ্টা করুন।`,
      );
    } finally {
      inFlight.current = false;
      setPending(false);
      setRevision((x) => x + 1);
    }
  }
  return (
    <section className="operator-register" lang="bn" aria-label="ফি ও দাবি">
      <div className="management-module-header">
        <div>
          <h2>ফি সেটআপ ও দাবি তৈরি</h2>
          <p className="management-module-subtitle">
            শ্রেণির বিদ্যমান শিক্ষার্থী তালিকা থেকে ফি দাবি তৈরি হবে। একই ফি ও সময়ের দাবি পুনরায় তৈরি
            হবে না। অনুমোদনের পর নগদ আদায় করা যাবে।
          </p>
        </div>
        <button
          type="button"
          className="management-module-refresh"
          disabled={loading || pending || !!retry.current}
          onClick={() => setRevision((x) => x + 1)}
        >
          রিফ্রেশ
        </button>
      </div>
      <ManagementReadStatus
        loading={loading}
        error={readError}
        onRetry={pending || retry.current ? undefined : () => setRevision((x) => x + 1)}
      />
      {data && !loading && !readError ? (
        <dl className="management-finance-summary" aria-label="লোড করা ফি সেটআপের সারাংশ">
          <div>
            <dt>ফি খাত</dt>
            <dd>{data.items.length}</dd>
          </div>
          <div>
            <dt>লোড করা ফি বরাদ্দ</dt>
            <dd>{data.schedules.length}</dd>
          </div>
          <div data-tone={data.drafts.length ? 'attention' : 'positive'}>
            <dt>লোড করা খসড়া দাবি</dt>
            <dd>{data.drafts.length}</dd>
          </div>
          <div data-tone={recurringAllowed ? 'positive' : 'attention'}>
            <dt>সাপ্তাহিক / ত্রৈমাসিক / বার্ষিক</dt>
            <dd>{recurringAllowed ? 'স্বাক্ষরিত অনুমোদন সক্রিয়' : 'লাইভ বিলিং বন্ধ'}</dd>
          </div>
        </dl>
      ) : null}
      {data && canConfigure ? (
        <>
          <details>
            <summary>ফি খাত তৈরি</summary>
            <form onSubmit={(e) => submit(e, 'fee-item')}>
              <label>
                কোড
                <input
                  name="code"
                  maxLength={40}
                  required
                  pattern="[A-Za-z0-9][A-Za-z0-9._-]{0,39}"
                />
              </label>
              <label>
                ফি নাম
                <input name="name" maxLength={120} required />
              </label>
              <label>
                পরিমাণ (টাকা)
                <input name="amount" inputMode="decimal" required />
              </label>
              <label>
                আয় হিসাব
                <select name="incomeAccountId" required>
                  <option value="">নির্বাচন করুন</option>
                  {data.accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} · {a.name}
                    </option>
                  ))}
                </select>
              </label>
              <button disabled={loading || pending || !!retry.current}>ফি খাত সংরক্ষণ</button>
            </form>
          </details>
          <SchoolFeeCadencePreview feeItems={data.items} today={data.date} />
          <details>
            <summary>শ্রেণির ফি নির্ধারণ</summary>
            <form onSubmit={(e) => submit(e, 'fee-schedule')}>
              <label>
                শ্রেণি / শাখা
                <select
                  name="sectionId"
                  required
                  value={scheduleSection}
                  onChange={(event) => setScheduleSection(event.target.value)}
                >
                  <option value="">নির্বাচন করুন</option>
                  {data.sections.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                ফি খাত
                <select name="feeItemId" required>
                  <option value="">নির্বাচন করুন</option>
                  {data.items.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name} · {money(i.amountMinor)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                ধরন
                <select
                  name="frequency"
                  value={scheduleFrequency}
                  onChange={(event) => setScheduleFrequency(event.target.value)}
                >
                  <option value="monthly">মাসিক</option>
                  <option value="one-time">এককালীন</option>
                  <option value="weekly" disabled={!recurringAllowed}>
                    সাপ্তাহিক
                  </option>
                  <option value="quarterly" disabled={!recurringAllowed}>
                    প্রতি তিন মাসে
                  </option>
                  <option value="annually" disabled={!recurringAllowed}>
                    বার্ষিক
                  </option>
                  <option
                    value="termly"
                    disabled={
                      !termlyAllowed || !terms.some((term) => term.sectionId === scheduleSection)
                    }
                  >
                    টার্মভিত্তিক (প্রকাশিত শিক্ষাবর্ষ)
                  </option>
                </select>
              </label>
              {scheduleFrequency === 'termly' ? (
                <label>
                  প্রকাশিত একাডেমিক টার্ম
                  <select name="termId" required key={scheduleSection}>
                    <option value="">টার্ম নির্বাচন করুন</option>
                    {terms
                      .filter((term) => term.sectionId === scheduleSection)
                      .map((term) => (
                        <option key={term.id} value={term.id}>
                          {term.name} · {term.startsOn} — {term.endsOn}
                        </option>
                      ))}
                  </select>
                  <small>তারিখগুলো অনুমোদিত একাডেমিক ক্যালেন্ডার থেকে নেওয়া হবে।</small>
                </label>
              ) : (
                <>
                  <label>
                    শুরুর তারিখ
                    <input name="startsOn" type="date" defaultValue={data.date} required />
                  </label>
                  <label>
                    শেষ তারিখ (ঐচ্ছিক)
                    <input name="endsOn" type="date" />
                  </label>
                </>
              )}
              <label>
                মাসের শুরু থেকে পরিশোধের সময় (দিন)
                <input name="dueDays" type="number" min={0} max={365} defaultValue={10} required />
              </label>
              <button disabled={loading || pending || !!retry.current}>ফি নির্ধারণ করুন</button>
            </form>
          </details>
        </>
      ) : null}
      {data && canGenerate ? (
        <form onSubmit={(e) => submit(e, 'fee-generate')}>
          <label>
            নির্ধারিত ফি
            <select
              name="scheduleId"
              required
              value={generateSchedule}
              onChange={(event) => setGenerateSchedule(event.target.value)}
            >
              <option value="">নির্বাচন করুন</option>
              {data.schedules.map((s) => (
                <option
                  key={s.id}
                  value={s.id}
                  disabled={
                    !feeCadenceLiveWritable(s.frequency, recurringAllowed, termlyAllowed) ||
                    (s.frequency === 'termly' &&
                      !terms.some(
                        (term) =>
                          term.sectionId === s.sectionId &&
                          term.startsOn === s.startsOn &&
                          (s.endsOn === null || term.endsOn <= s.endsOn),
                      ))
                  }
                >
                  {s.sectionName} · {s.name} · {feeCadenceLabel(s.frequency)} ·{' '}
                  {money(s.amountMinor)}
                  {!feeCadenceLiveWritable(s.frequency, recurringAllowed, termlyAllowed) ||
                  (s.frequency === 'termly' &&
                    !terms.some(
                      (term) =>
                        term.sectionId === s.sectionId &&
                        term.startsOn === s.startsOn &&
                        (s.endsOn === null || term.endsOn <= s.endsOn),
                    ))
                    ? ' · লাইভ বিলিং বন্ধ'
                    : ''}
                </option>
              ))}
            </select>
          </label>
          {generatingRecurring ? (
            <label>
              নির্ধারিত পুনরাবৃত্ত ফি শুরুর তারিখ
              <input
                type="date"
                name="occurrenceOn"
                key={generateSchedule}
                defaultValue={
                  selectedGenerate?.frequency === 'termly'
                    ? publishedGenerateTerm?.startsOn
                    : selectedGenerate?.startsOn
                }
                readOnly={selectedGenerate?.frequency === 'termly'}
                min={selectedGenerate?.startsOn}
                max={data.date}
                required
              />
              <small>সময়সূচির নির্ধারিত সঠিক শুরুর দিন নির্বাচন করুন।</small>
            </label>
          ) : (
            <label>
              দাবির মাস
              <input
                type="month"
                name="month"
                defaultValue={data.date.slice(0, 7)}
                max={data.date.slice(0, 7)}
                required
              />
            </label>
          )}
          <button disabled={loading || pending || !!retry.current}>শ্রেণির দাবি তৈরি</button>
        </form>
      ) : null}
      {data && capabilities.includes('billing.opening-balance.write') ? (
        <details>
          <summary>পুরনো বকেয়া আমদানি</summary>
          {data.openingCutover ? (
            <>
              <form onSubmit={(e) => submit(e, 'fee-opening')}>
                <p>
                  হিসাব শুরু: {data.openingCutover}। অনুমোদিত পুরনো বকেয়ার তালিকার সূত্রসহ লিখুন;
                  এটি নতুন আয় নয়।
                </p>
                <label>
                  ফি খাত
                  <select
                    name="scheduleId"
                    value={openingSchedule}
                    onChange={(e) => {
                      openingCsvGen.current++;
                      setOpeningSchedule(e.target.value);
                      setOpeningCsvRows([]);
                      setOpeningCsvErrors([]);
                      setOpeningCsvTotal('0');
                    }}
                    required
                  >
                    <option value="">নির্বাচন করুন</option>
                    {data.schedules.map((s) => (
                      <option
                        key={s.id}
                        value={s.id}
                        disabled={!feeCadenceLiveWritable(s.frequency)}
                      >
                        {s.sectionName} · {s.name} · {feeCadenceLabel(s.frequency)}
                        {!feeCadenceLiveWritable(s.frequency) ? ' · পুরনো বকেয়ার জন্য বন্ধ' : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  শিক্ষার্থী
                  <select name="studentId" required key={openingSchedule}>
                    <option value="">নির্বাচন করুন</option>
                    {data.students
                      .filter(
                        (s) =>
                          s.sectionId ===
                          data.schedules.find((f) => f.id === openingSchedule)?.sectionId,
                      )
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.roll ?? '-'} · {s.name}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  পুরনো মাস
                  <input name="month" type="month" required />
                </label>
                <label>
                  মূল পরিশোধের শেষ তারিখ
                  <input name="originalDueDate" type="date" max={data.openingCutover} required />
                </label>
                <label>
                  বকেয়া (টাকা)
                  <input name="amount" inputMode="decimal" required />
                </label>
                <label>
                  অনুমোদিত তালিকার সূত্র
                  <input name="reference" minLength={3} maxLength={160} required />
                </label>
                <button disabled={loading || pending || !!retry.current}>
                  পুরনো বকেয়ার খসড়া তৈরি
                </button>
              </form>
              <fieldset disabled={loading || pending || !!retry.current}>
                <legend>CSV দিয়ে একসাথে পুরনো বকেয়া আমদানি</legend>
                <p>
                  উপরে ফি খাত নির্বাচন করে CSV আপলোড করুন। হেডার: <code>{openingDueCsvHeader}</code>{' '}
                  <button type="button" onClick={downloadOpeningTemplate}>
                    নমুনা বকেয়া CSV ডাউনলোড
                  </button>
                </p>
                <label>
                  পুরনো বকেয়ার CSV ফাইল
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    disabled={!openingSchedule || pending}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      const schedule = data.schedules.find((s) => s.id === openingSchedule);
                      const cutover = data.openingCutover;
                      const gen = ++openingCsvGen.current;
                      setOpeningCsvRows([]);
                      setOpeningCsvErrors([]);
                      setOpeningCsvTotal('0');
                      if (!file || !schedule || !cutover) return;
                      if (!feeCadenceLiveWritable(schedule.frequency)) {
                        setMessage('এই সময়সূচিতে পুরনো বকেয়া আমদানি সমর্থিত নয়।');
                        return;
                      }
                      const roster = data.students.filter(
                        (s) => s.sectionId === schedule.sectionId,
                      );
                      void file
                        .text()
                        .then((source) => {
                          if (gen !== openingCsvGen.current) return;
                          const inspected = inspectOpeningDueCsv(source, roster, cutover);
                          if (inspected.headerError) {
                            setMessage(inspected.headerError);
                            return;
                          }
                          setOpeningCsvErrors(inspected.errors);
                          if (inspected.errors.length > 0) {
                            setMessage(
                              `বকেয়া CSV ফাইলে ${inspected.errors.length}টি সারিতে ভুল রয়েছে। সংশোধন করে পুনরায় আপলোড করুন।`,
                            );
                            return;
                          }
                          setOpeningCsvRows(inspected.rows);
                          setOpeningCsvTotal(inspected.totalMinor);
                          setMessage(
                            `${inspected.rows.length}টি পুরনো বকেয়া (মোট ${money(inspected.totalMinor)}) যাচাই হয়েছে।`,
                          );
                        })
                        .catch(() => {
                          if (gen === openingCsvGen.current) setMessage('বকেয়া CSV পড়া যায়নি।');
                        });
                    }}
                  />
                </label>
                {openingCsvErrors.length > 0 ? (
                  <ul aria-label="বকেয়া CSV ত্রুটির তালিকা">
                    {openingCsvErrors.slice(0, 10).map((err) => (
                      <li key={`${err.line}:${err.message}`}>
                        সারি {err.line}: {err.message}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {openingCsvRows.length > 0 ? (
                  <>
                    <p>
                      যাচাইকৃত বকেয়া: {openingCsvRows.length}টি · মোট {money(openingCsvTotal)}{' '}
                      (প্রথম {Math.min(5, openingCsvRows.length)}টি প্রিভিউ)
                    </p>
                    <div
                      className="operator-register__table"
                      role="region"
                      aria-label="বকেয়া CSV প্রিভিউ"
                    >
                      <table>
                        <thead>
                          <tr>
                            <th>রোল</th>
                            <th>শিক্ষার্থী</th>
                            <th>মাস</th>
                            <th>শেষ তারিখ</th>
                            <th>বকেয়া</th>
                            <th>সূত্র</th>
                          </tr>
                        </thead>
                        <tbody>
                          {openingCsvRows.slice(0, 5).map((r) => (
                            <tr key={`${r.studentId}:${r.month}`}>
                              <td>{r.roll}</td>
                              <td>{r.studentName}</td>
                              <td>{r.month}</td>
                              <td>{r.originalDueDate}</td>
                              <td>{money(r.amountMinor)}</td>
                              <td>{r.reference}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <button type="button" onClick={() => void importOpeningCsv()}>
                      CSV বকেয়া খসড়া তৈরি করুন ({openingCsvRows.length}টি)
                    </button>
                  </>
                ) : null}
              </fieldset>
            </>
          ) : (
            <p>হিসাব শুরুর তারিখ ও Opening Equity Account আগে অনুমোদিতভাবে সেটআপ করতে হবে।</p>
          )}
        </details>
      ) : null}
      <p role="status">{message}</p>
      {retry.current && !pending && !loading ? (
        <button
          type="button"
          onClick={() => {
            const saved = retry.current;
            if (saved) void execute(saved.action, saved.body);
          }}
        >
          আগের অনুরোধ পুনরায় যাচাই
        </button>
      ) : null}
      <h3>অনুমোদনের অপেক্ষায়</h3>
      {data && !loading && !data.drafts.length ? (
        <p role="status">এখন কোনো ফি দাবি অনুমোদনের অপেক্ষায় নেই।</p>
      ) : null}
      {data && data.drafts.length ? (
        <div
          className="operator-register__table"
          role="region"
          aria-label="অনুমোদনের অপেক্ষায় থাকা ফি দাবি"
          tabIndex={0}
        >
          <table aria-label="অনুমোদনের অপেক্ষায় থাকা ফি দাবি">
            <thead>
              <tr>
                <th>শিক্ষার্থী</th>
                <th>ইনভয়েস</th>
                <th>খাত</th>
                <th>টাকা</th>
                <th>শেষ তারিখ</th>
                <th>অনুমোদন</th>
              </tr>
            </thead>
            <tbody>
              {data?.drafts.map((i) => (
                <tr key={i.invoiceId}>
                  <td>{i.studentName}</td>
                  <td>{i.invoiceNumber}</td>
                  <td>{i.description}</td>
                  <td>{money(i.totalMinor)}</td>
                  <td>{i.dueDate}</td>
                  <td>
                    {canPost && !i.own ? (
                      <button
                        type="button"
                        disabled={loading || pending || !!retry.current}
                        onClick={() =>
                          void execute(
                            'fee-post',
                            JSON.stringify({ action: 'fee-post', invoiceId: i.invoiceId }),
                          )
                        }
                      >
                        চূড়ান্ত করুন
                      </button>
                    ) : (
                      'পৃথক অনুমোদন প্রয়োজন'
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {capabilities.includes('billing.payment.verify') ? (
        <a href={cashierHref}>নগদ ফি আদায়</a>
      ) : null}
    </section>
  );
}
