import { readBasicJson } from './basic-json';
import { ReportCsv } from './basic-report-csv';
import { useEffect, useRef, useState, type ReactElement, type FormEvent } from 'react';
import { SchoolPrintHeader, usePrintBrand } from './basic-school-branding';
import { newOperatorIdempotencyKey } from './production-operator-command';
import { useConfirmDialog } from './confirm-dialog';
import './basic-daily-attendance.css';
const endpoint = '/auth/v1/attendance/daily';
type Mark = 'present' | 'absent' | 'excused';
type Action = 'save' | 'submit' | 'correct-request' | 'correct-approve';
interface Sections {
  ok: true;
  date: string;
  canTake: boolean;
  canApprove: boolean;
  sections: { id: string; name: string }[];
}
interface Student {
  studentId: string;
  name: string;
  roll: number | null;
  mark: Mark | null;
  version: number;
  guardianPhone?: string | null;
  gateArrivalAt?: string | null;
}
interface Register {
  ok: true;
  date: string;
  sectionId: string;
  sessionId: string | null;
  version: number;
  state: 'open' | 'finalized';
  policyReady: boolean;
  students: Student[];
  corrections: {
    id: string;
    studentId: string;
    mark: Mark;
    reason: string;
    own: boolean;
    approved: boolean;
  }[];
}
interface Monthly {
  ok: true;
  month: string;
  rows: {
    studentId: string;
    name: string;
    present: number;
    absent: number;
    excused: number;
    late: number;
    remote: number;
    days: number;
  }[];
}
const labels: Record<Mark, string> = { present: 'উপস্থিত', absent: 'অনুপস্থিত', excused: 'ছুটি' };
const shortPills: Record<Mark, string> = { present: 'উ', absent: 'অ', excused: 'ছু' };
function normalizeBdWhatsappPhone(raw?: string | null): string {
  if (!raw) return '';
  const digits = raw.replace(/\D/g, '');
  if (digits.startsWith('880') && digits.length >= 13) return digits;
  if (digits.startsWith('01') && digits.length === 11) return '88' + digits;
  return digits;
}
const commands = {
  save: 'attendance.daily.save',
  submit: 'attendance.daily.submit',
  'correct-request': 'attendance.daily.correct.request',
  'correct-approve': 'attendance.daily.correct.approve',
} as const;
const errors: Record<string, string> = {
  'permission-denied': 'এই কাজের অনুমতি নেই।',
  'scope-not-found': 'শ্রেণি বা তারিখ আপনার অনুমোদিত পরিসরে নেই।',
  'revision-conflict': 'হাজিরা পরিবর্তিত হয়েছে। পুনরায় লোড করে দেখুন।',
  incomplete: 'সব শিক্ষার্থীর হাজিরা চিহ্নিত করুন।',
  'attendance-config-required': 'প্রকাশিত হাজিরা নীতি ও রোস্টার সেটআপ প্রয়োজন।',
  'independent-approval-required': 'নিজের অনুরোধ নিজে অনুমোদন করা যাবে না।',
  conflict: 'অনুরোধের সঙ্গে বিদ্যমান তথ্যের বিরোধ রয়েছে।',
};
async function get<T>(params: Record<string, string>, signal: AbortSignal): Promise<T> {
  const response = await fetch(endpoint + '?' + new URLSearchParams(params).toString(), {
    credentials: 'include',
    cache: 'no-store',
    signal,
  });
  const value = await readBasicJson<T & { ok: boolean; reason?: string }>(response);
  if (!response.ok || !value.ok)
    throw new Error(errors[value.reason ?? ''] ?? 'হাজিরার তথ্য পাওয়া যায়নি।');
  return value;
}
export function MonthlyAttendanceTable({ monthly }: { monthly: Monthly }): ReactElement {
  // These values already come from canonical monthly readback and CSV. Only add
  // columns when used; the standard three-status register stays unchanged.
  const showLate = monthly.rows.some((row) => row.late > 0);
  const showRemote = monthly.rows.some((row) => row.remote > 0);
  return (
    <div
      className="operator-register__table daily-attendance-print-table"
      data-extended={showLate || showRemote ? 'yes' : 'no'}
    >
      <table>
        <thead>
          <tr>
            <th>শিক্ষার্থী</th>
            <th>উপস্থিত</th>
            <th>অনুপস্থিত</th>
            <th>ছুটি</th>
            {showLate ? <th>বিলম্বে উপস্থিত</th> : null}
            {showRemote ? <th>দূরবর্তী উপস্থিতি</th> : null}
            <th>মোট দিন</th>
          </tr>
        </thead>
        <tbody>
          {monthly.rows.map((r) => (
            <tr key={r.studentId}>
              <td>{r.name}</td>
              <td>{r.present}</td>
              <td>{r.absent}</td>
              <td>{r.excused}</td>
              {showLate ? <td>{r.late}</td> : null}
              {showRemote ? <td>{r.remote}</td> : null}
              <td>{r.days}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function BasicDailyAttendance(): ReactElement {
  const { brand, error: brandError } = usePrintBrand();
  const [sections, setSections] = useState<Sections>();
  const [section, setSection] = useState('');
  const [date, setDate] = useState('');
  const [register, setRegister] = useState<Register>();
  const [marks, setMarks] = useState<Record<string, Mark | undefined>>({});
  const [monthly, setMonthly] = useState<Monthly>();
  const [month, setMonth] = useState('');
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [correctId, setCorrectId] = useState('');
  const [correctMark, setCorrectMark] = useState<Mark>('present');
  const [reason, setReason] = useState('');
  const [rosterFilter, setRosterFilter] = useState<'all' | 'absent' | 'unmarked'>('all');
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const busy = useRef(false);
  const retry = useRef<{ action: Action; body: string; key: string } | undefined>(undefined);
  useEffect(() => {
    const ctrl = new AbortController();
    void get<Sections>({ view: 'sections' }, ctrl.signal)
      .then((v) => {
        if (!ctrl.signal.aborted) {
          setSections(v);
          setSection(v.sections[0]?.id ?? '');
          setDate(v.date);
          setMonth(v.date.slice(0, 7));
        }
      })
      .catch((e: unknown) => {
        if (!ctrl.signal.aborted) setMessage(e instanceof Error ? e.message : 'তথ্য পাওয়া যায়নি।');
      });
    return () => ctrl.abort();
  }, []);
  useEffect(() => {
    setRegister(undefined);
    setMarks({});
    setDirty(false);
    setCorrectId('');
    if (!section || !date) return;
    const ctrl = new AbortController();
    void get<Register>({ view: 'register', sectionId: section, date }, ctrl.signal)
      .then((v) => {
        if (!ctrl.signal.aborted) {
          setRegister(v);
          setMarks(Object.fromEntries(v.students.map((s) => [s.studentId, s.mark ?? undefined])));
        }
      })
      .catch((e: unknown) => {
        if (!ctrl.signal.aborted) setMessage(e instanceof Error ? e.message : 'তথ্য পাওয়া যায়নি।');
      });
    return () => ctrl.abort();
  }, [section, date, revision]);
  useEffect(() => {
    setMonthly(undefined);
    if (!section || !month) return;
    const ctrl = new AbortController();
    void get<Monthly>({ view: 'monthly', sectionId: section, month }, ctrl.signal)
      .then((v) => {
        if (!ctrl.signal.aborted) setMonthly(v);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setMonthly(undefined);
      });
    return () => ctrl.abort();
  }, [section, month, revision]);
  const scope = { sectionId: section, date };
  const marked = register?.students.filter((s) => marks[s.studentId] !== undefined).length ?? 0;
  const editable = register?.state === 'open' && sections?.canTake === true && register.policyReady;
  async function execute(action: Action, body: string): Promise<void> {
    if (busy.current) return;
    if (retry.current && retry.current.body !== body) {
      setMessage('আগের অনিশ্চিত অনুরোধ আগে পুনরায় যাচাই করুন।');
      return;
    }
    const key = retry.current?.key ?? newOperatorIdempotencyKey(commands[action]);
    retry.current = { action, body, key };
    busy.current = true;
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
      const value = await readBasicJson<{ ok: boolean; reason?: string }>(response);
      if (response.ok && value.ok) {
        retry.current = undefined;
        setDirty(false);
        setReason('');
        setRevision((x) => x + 1);
        setMessage(
          action === 'submit'
            ? 'হাজিরা চূড়ান্তভাবে জমা হয়েছে।'
            : action === 'save'
              ? 'খসড়া সংরক্ষিত হয়েছে।'
              : action === 'correct-request'
                ? 'সংশোধনের আবেদন পাঠানো হয়েছে।'
                : 'সংশোধন অনুমোদিত হয়েছে।',
        );
      } else {
        if (response.status >= 400 && response.status < 500) retry.current = undefined;
        setMessage(errors[value.reason ?? ''] ?? 'কাজ সম্পন্ন হয়নি। আবার চেষ্টা করুন।');
      }
    } catch {
      setMessage('সংযোগ বিচ্ছিন্ন। একই অনুরোধ পুনরায় যাচাই করুন।');
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  function save(action: 'save' | 'submit'): void {
    if (!register || !editable) return;
    const lines = register.students.flatMap((s) =>
      marks[s.studentId] ? [{ studentId: s.studentId, mark: marks[s.studentId] }] : [],
    );
    void execute(action, JSON.stringify({ action, ...scope, version: register.version, lines }));
  }
  function requestCorrection(e: FormEvent<HTMLFormElement>): void {
    e.preventDefault();
    const s = register?.students.find((x) => x.studentId === correctId);
    if (!s) return;
    void execute(
      'correct-request',
      JSON.stringify({
        action: 'correct-request',
        ...scope,
        studentId: s.studentId,
        version: s.version,
        mark: correctMark,
        reason: reason.trim(),
      }),
    );
  }
  function safeNavigate(change: () => void): void {
    if (retry.current) {
      setMessage('আগের অনুরোধ পুনরায় যাচাই করুন।');
      return;
    }
    if (dirty) {
      void confirm({
        title: 'অসংরক্ষিত পরিবর্তন',
        message: 'সংরক্ষণ না করা পরিবর্তন বাদ দেবেন?',
        tone: 'danger',
      }).then((ok) => {
        if (ok) {
          setMessage('');
          change();
        }
      });
      return;
    }
    setMessage('');
    change();
  }
  return (
    <section
      className="operator-register basic-daily-attendance"
      lang="bn"
      aria-label="দৈনিক হাজিরা"
    >
      <header className="management-module-header">
        <div>
          <h2>দৈনিক হাজিরা</h2>
          <p className="management-module-subtitle">এক শাখা · এক দিনের একটি হাজিরা রেজিস্টার</p>
        </div>
      </header>
      <div className="daily-attendance-controls">
        <label>
          শ্রেণি / শাখা
          <select
            value={section}
            disabled={pending}
            onChange={(e) => {
              const v = e.target.value;
              safeNavigate(() => setSection(v));
            }}
          >
            <option value="">নির্বাচন করুন</option>
            {sections?.sections.map((s) => (
              <option value={s.id} key={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          তারিখ
          <input
            type="date"
            value={date}
            max={sections?.date}
            disabled={pending}
            onChange={(e) => {
              const v = e.target.value;
              safeNavigate(() => setDate(v));
            }}
          />
        </label>
        <button
          type="button"
          disabled={pending}
          onClick={() => safeNavigate(() => setRevision((x) => x + 1))}
        >
          রিফ্রেশ
        </button>
      </div>
      {register ? (
        <>
          <p className="daily-attendance-progress" role="status" aria-live="polite">
            {register.state === 'finalized' ? 'জমা হয়েছে' : 'খসড়া'} · {marked}/
            {register.students.length} চিহ্নিত · বাকি {register.students.length - marked}
            {dirty ? ' · সংরক্ষণ করা হয়নি' : ''}
          </p>
          {(() => {
            const counts = { present: 0, absent: 0, excused: 0, unmarked: 0 };
            for (const s of register.students) {
              const m = editable ? marks[s.studentId] : s.mark ?? undefined;
              if (m === 'present') counts.present += 1;
              else if (m === 'absent') counts.absent += 1;
              else if (m === 'excused') counts.excused += 1;
              else counts.unmarked += 1;
            }
            const absentStudents = register.students.filter(
              (s) => (editable ? marks[s.studentId] : s.mark ?? undefined) === 'absent',
            );
            const sectionLabel =
              sections?.sections.find((s) => s.id === section)?.name ?? section;
            return (
              <div className="daily-attendance-summary-bar">
                <div className="daily-attendance-kpis" aria-label="হাজিরার সারাংশ">
                  <span className="daily-attendance-pill" data-kind="present">
                    উপস্থিত: {counts.present.toLocaleString('bn-BD')}
                  </span>
                  <span className="daily-attendance-pill" data-kind="absent">
                    অনুপস্থিত: {counts.absent.toLocaleString('bn-BD')}
                  </span>
                  <span className="daily-attendance-pill" data-kind="excused">
                    ছুটি: {counts.excused.toLocaleString('bn-BD')}
                  </span>
                  <span className="daily-attendance-pill" data-kind="unmarked">
                    বাকি: {counts.unmarked.toLocaleString('bn-BD')}
                  </span>
                </div>
                <div className="daily-attendance-filter-row">
                  <div className="daily-attendance-filters" role="group" aria-label="তালিকা ফিল্টার">
                    <button
                      type="button"
                      aria-pressed={rosterFilter === 'all'}
                      onClick={() => setRosterFilter('all')}
                    >
                      সবাই ({register.students.length.toLocaleString('bn-BD')})
                    </button>
                    <button
                      type="button"
                      aria-pressed={rosterFilter === 'absent'}
                      onClick={() => setRosterFilter('absent')}
                    >
                      অনুপস্থিত ({counts.absent.toLocaleString('bn-BD')})
                    </button>
                    <button
                      type="button"
                      aria-pressed={rosterFilter === 'unmarked'}
                      onClick={() => setRosterFilter('unmarked')}
                    >
                      বাকি ({counts.unmarked.toLocaleString('bn-BD')})
                    </button>
                  </div>
                  {absentStudents.length > 0 ? (
                    <button
                      type="button"
                      className="daily-attendance-copy-btn"
                      onClick={() => {
                        const schoolLabel = brand?.school || 'স্কুল';
                        const lines = absentStudents.map(
                          (s, idx) =>
                            `${(idx + 1).toLocaleString('bn-BD')}. ${s.name}${s.roll !== null ? ` (রোল ${s.roll.toLocaleString('bn-BD')})` : ''}`,
                        );
                        const text = `${schoolLabel} · অনুপস্থিত শিক্ষার্থী তালিকা\nশ্রেণি: ${sectionLabel} · তারিখ: ${register.date}\nমোট অনুপস্থিত: ${absentStudents.length.toLocaleString('bn-BD')} জন\n${lines.join('\n')}`;
                        void navigator.clipboard
                          ?.writeText(text)
                          .then(() => setMessage('অনুপস্থিত শিক্ষার্থীর তালিকা কপি হয়েছে।'))
                          .catch(() => setMessage('তালিকা কপি করা যায়নি।'));
                      }}
                    >
                      অনুপস্থিত তালিকা কপি
                    </button>
                  ) : null}
                </div>
              </div>
            );
          })()}
          {!register.policyReady ? <p>হাজিরা নীতি সেটআপ প্রয়োজন।</p> : null}
          {editable ? (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  setMarks(
                    Object.fromEntries(register.students.map((s) => [s.studentId, 'present'])),
                  );
                  setDirty(true);
                }}
              >
                সবাই উপস্থিত ধরে শুরু করুন
              </button>
              {register.students.some((s) => Boolean(s.gateArrivalAt)) ? (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => {
                    setMarks((prev) => {
                      const next = { ...prev };
                      for (const s of register.students) {
                        if (s.gateArrivalAt) next[s.studentId] = 'present';
                      }
                      return next;
                    });
                    setDirty(true);
                  }}
                >
                  গেট স্ক্যান থেকে উপস্থিতি নিন
                </button>
              ) : null}
            </div>
          ) : null}
          <div className="operator-register__table daily-attendance-roster">
            <table>
              <thead>
                <tr>
                  <th>রোল</th>
                  <th>শিক্ষার্থী</th>
                  <th>হাজিরা</th>
                </tr>
              </thead>
              <tbody>
                {register.students
                  .filter((s) => {
                    const m = editable ? marks[s.studentId] : s.mark ?? undefined;
                    if (rosterFilter === 'absent') return m === 'absent';
                    if (rosterFilter === 'unmarked') return m === undefined;
                    return true;
                  })
                  .map((s) => {
                    const activeMark = editable ? marks[s.studentId] : s.mark ?? undefined;
                    const waPhone = normalizeBdWhatsappPhone(s.guardianPhone);
                    const waText = `${brand?.school || 'স্কুল'} · অনুপস্থিতি বার্তা\nসম্মানিত অভিভাবক, আজ (${register.date}) আপনার সন্তান ${s.name}${s.roll !== null ? ` (রোল ${s.roll.toLocaleString('bn-BD')})` : ''} অনুপস্থিত ছিল।`;
                    const waHref = `https://wa.me/${waPhone}?text=${encodeURIComponent(waText)}`;
                    return (
                      <tr key={s.studentId}>
                        <td data-field="রোল">{s.roll ?? '—'}</td>
                        <td data-field="শিক্ষার্থী">
                          {s.name}
                          {s.gateArrivalAt ? (
                            <span
                              className="daily-attendance-gate-pill"
                              style={{
                                marginLeft: 8,
                                display: 'inline-block',
                                padding: '2px 7px',
                                borderRadius: 999,
                                fontSize: 11,
                                fontWeight: 700,
                                background: '#d1fae5',
                                color: '#065f46',
                              }}
                            >
                              গেট স্ক্যান: {s.gateArrivalAt}
                            </span>
                          ) : null}
                          {activeMark === 'absent' ? (
                            <a
                              href={waHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="daily-attendance-wa-link"
                              style={{
                                marginLeft: 8,
                                fontSize: 12,
                                fontWeight: 700,
                                color: '#047857',
                                textDecoration: 'none',
                              }}
                              title="WhatsApp-এ অভিভাবককে জানান"
                            >
                              WhatsApp ↗
                            </a>
                          ) : null}
                        </td>
                        <td data-field="হাজিরা">
                          {editable ? (
                            <div
                              className="management-attendance-options"
                              role="group"
                              aria-label={s.name + ' হাজিরা'}
                            >
                              {(Object.entries(labels) as [Mark, string][]).map(([value, label]) => (
                                <button
                                  key={value}
                                  data-mark={value}
                                  type="button"
                                  disabled={pending}
                                  aria-label={label}
                                  aria-pressed={marks[s.studentId] === value}
                                  onClick={() => {
                                    setMarks((m) => ({ ...m, [s.studentId]: value }));
                                    setDirty(true);
                                  }}
                                >
                                  <strong aria-hidden="true">{shortPills[value]}</strong> · {label}
                                </button>
                              ))}
                              <button
                                type="button"
                                disabled={pending}
                                aria-pressed={!marks[s.studentId]}
                                onClick={() => {
                                  setMarks((m) => ({ ...m, [s.studentId]: undefined }));
                                  setDirty(true);
                                }}
                              >
                                চিহ্নিত হয়নি
                              </button>
                            </div>
                          ) : s.mark ? (
                            labels[s.mark]
                          ) : (
                            'চিহ্নিত হয়নি'
                          )}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
          {editable ? (
            <div className="daily-attendance-actions" aria-label="হাজিরা সংরক্ষণ ও জমা">
              <span className="daily-attendance-actions__count" aria-live="polite">
                {register.students.length - marked === 0
                  ? 'সবাই চিহ্নিত'
                  : 'বাকি ' + (register.students.length - marked) + ' জন'}
                {dirty ? ' · পরিবর্তন বাকি' : ''}
              </span>
              <button type="button" disabled={pending} onClick={() => save('save')}>
                খসড়া সংরক্ষণ
              </button>
              <button
                type="button"
                disabled={pending || marked !== register.students.length || marked === 0}
                onClick={() => save('submit')}
              >
                হাজিরা জমা দিন
              </button>
            </div>
          ) : null}
          {register.state === 'finalized' && sections?.canTake ? (
            <details>
              <summary>সংশোধনের আবেদন</summary>
              <form onSubmit={requestCorrection}>
                <label>
                  শিক্ষার্থী
                  <select
                    required
                    value={correctId}
                    disabled={pending}
                    onChange={(e) => setCorrectId(e.target.value)}
                  >
                    <option value="">নির্বাচন করুন</option>
                    {register.students.map((s) => (
                      <option key={s.studentId} value={s.studentId}>
                        {s.roll ?? '—'} · {s.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  সঠিক হাজিরা
                  <select
                    value={correctMark}
                    onChange={(e) => setCorrectMark(e.target.value as Mark)}
                  >
                    {Object.entries(labels).map(([v, l]) => (
                      <option value={v} key={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  কারণ
                  <textarea
                    required
                    minLength={3}
                    maxLength={500}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </label>
                <button disabled={pending}>সংশোধনের অনুরোধ</button>
              </form>
            </details>
          ) : null}
          {register.corrections.length > 0 ? (
            <>
              <h3>সংশোধনের ইতিহাস</h3>
              <div className="operator-register__table">
                <table>
                  <thead>
                    <tr>
                      <th>শিক্ষার্থী</th>
                      <th>সংশোধন</th>
                      <th>কারণ</th>
                      <th>অবস্থা</th>
                    </tr>
                  </thead>
                  <tbody>
                    {register.corrections.map((c) => (
                      <tr key={c.id}>
                        <td>
                          {register.students.find((s) => s.studentId === c.studentId)?.name ?? '—'}
                        </td>
                        <td>{labels[c.mark]}</td>
                        <td>{c.reason}</td>
                        <td>
                          {c.approved ? (
                            'অনুমোদিত'
                          ) : sections?.canApprove && !c.own ? (
                            <button
                              disabled={pending}
                              onClick={() =>
                                void execute(
                                  'correct-approve',
                                  JSON.stringify({
                                    action: 'correct-approve',
                                    ...scope,
                                    requestId: c.id,
                                  }),
                                )
                              }
                            >
                              অনুমোদন
                            </button>
                          ) : (
                            'অপেক্ষমাণ'
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}
        </>
      ) : null}
      <p role="status">{message}</p>
      {retry.current && !pending ? (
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
      <section className="daily-attendance-monthly" data-ready={brand && monthly ? 'yes' : 'no'}>
        {brand ? (
          <SchoolPrintHeader school={brand.school} campus={brand.campus} brand={brand} />
        ) : null}
        <h3>মাসিক হাজিরা সারাংশ</h3>
        <p>{sections?.sections.find((s) => s.id === section)?.name ?? ''}</p>
        <label>
          মাস
          <input
            type="month"
            value={month}
            max={sections?.date.slice(0, 7)}
            onChange={(e) => setMonth(e.target.value)}
          />
        </label>
        {monthly ? (
          <>
            <p>{monthly.month} · শুধু চূড়ান্ত হাজিরা ও অনুমোদিত সংশোধন</p>
            {brandError ? <p role="status">{brandError}</p> : null}
            <ReportCsv
              name={'student-attendance-' + monthly.month}
              rows={[
                ['Name', 'Present', 'Absent', 'Excused', 'Late', 'Remote', 'Recorded days'],
                ...monthly.rows.map((r) => [
                  r.name,
                  r.present,
                  r.absent,
                  r.excused,
                  r.late,
                  r.remote,
                  r.days,
                ]),
              ]}
            />
            <MonthlyAttendanceTable monthly={monthly} />
            <button type="button" disabled={!brand} onClick={() => window.print()}>
              মাসিক সারাংশ প্রিন্ট / PDF
            </button>
          </>
        ) : (
          <p>সারাংশ পাওয়া যায়নি অথবা নির্বাচিত মাসে অনুমোদিত পরিসর নেই।</p>
        )}
      </section>
      {confirmDialog}
    </section>
  );
}
