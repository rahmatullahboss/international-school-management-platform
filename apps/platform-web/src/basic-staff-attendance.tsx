import { ManagementReadStatus } from './management-read-status';
import { readBasicJson } from './basic-json';
import { ReportCsv } from './basic-report-csv';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import './basic-staff-attendance.css';
const endpoint = '/auth/v1/school/staff-attendance';
type Mark = 'present' | 'late' | 'absent' | 'leave';
type Row = {
  id: string;
  number: string;
  name: string;
  employment: string;
  status: Mark | null;
  minutes: number | null;
  note: string | null;
  version: string;
};
type Day = {
  ok: true;
  date: string;
  selectedDate: string;
  canManage: boolean;
  canCorrect: boolean;
  rows: Row[];
};
type Monthly = {
  ok: true;
  date: string;
  month: string;
  rows: {
    id: string;
    number: string;
    name: string;
    present: number;
    late: number;
    absent: number;
    leave: number;
    recorded: number;
    minutes: number;
  }[];
};
type Edit = { status: Mark | ''; minutes: string; note: string };
const labels: Record<Mark, string> = {
  present: 'উপস্থিত',
  late: 'দেরি',
  absent: 'অনুপস্থিত',
  leave: 'ছুটি',
};
export function BasicStaffAttendance(): ReactElement {
  const [day, setDay] = useState('');
  const [month, setMonth] = useState('');
  const [mode, setMode] = useState<'day' | 'month'>('day');
  const [data, setData] = useState<Day>();
  const [monthly, setMonthly] = useState<Monthly>();
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [correction, setCorrection] = useState(false);
  const [rev, setRev] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [readError, setReadError] = useState('');
  const [loading, setLoading] = useState(true);
  const pending = useRef<{ body: string; key: string } | undefined>(undefined);
  const active = useRef(false);
  useEffect(() => {
    const c = new AbortController();
    setEdits({});
    setData(undefined);
    setMonthly(undefined);
    setReadError('');
    if (mode === 'month' && !month) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const query =
      mode === 'month'
        ? '?' + new URLSearchParams({ month }).toString()
        : day
          ? '?' + new URLSearchParams({ date: day }).toString()
          : '';
    void fetch(endpoint + query, { credentials: 'include', cache: 'no-store', signal: c.signal })
      .then(async (r) => {
        const v = await readBasicJson<Day | Monthly>(r);
        if (!r.ok || !v.ok) throw Error();
        if (c.signal.aborted) return;
        if ('selectedDate' in v) {
          setData(v);
        } else setMonthly(v);
      })
      .catch(() => {
        if (!c.signal.aborted) setReadError('হাজিরা পাওয়া যায়নি। অনুমতি বা সংযোগ যাচাই করুন।');
      })
      .finally(() => {
        if (!c.signal.aborted) setLoading(false);
      });
    return () => c.abort();
  }, [day, month, mode, rev]);
  const disabled = busy || !!pending.current;
  const changedCount = Object.keys(edits).length;
  const markedCount =
    data?.rows.filter((row) => !!(edits[row.id]?.status ?? row.status)).length ?? 0;
  const editable = (r: Row) =>
    !!data &&
    (correction
      ? data.canCorrect && r.version !== '0'
      : data.canManage && data.selectedDate === data.date && r.version === '0');
  function change(r: Row, patch: Partial<Edit>) {
    setEdits((v) => ({
      ...v,
      [r.id]: {
        status: r.status ?? '',
        minutes: String(r.minutes ?? 0),
        note: '',
        ...v[r.id],
        ...patch,
      },
    }));
  }
  async function send(body: string) {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    const key = pending.current?.key ?? 'staff-attendance:' + crypto.randomUUID();
    pending.current = { body, key };
    try {
      const r = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'content-type': 'application/json', 'idempotency-key': key },
        body,
      });
      const v = await readBasicJson<{ ok: boolean; reason?: string; changed?: number }>(r);
      if (r.ok && v.ok) {
        pending.current = undefined;
        setRev((x) => x + 1);
        setMessage('হাজিরা সংরক্ষিত: ' + v.changed);
      } else {
        if (r.status >= 400 && r.status < 500) pending.current = undefined;
        setMessage(
          v.reason === 'revision-conflict'
            ? 'রেকর্ড পরিবর্তিত হয়েছে। রিফ্রেশ করুন।'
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
  function save() {
    if (!data || disabled) return;
    const lines = data.rows.flatMap((r) => {
      const e = edits[r.id];
      if (!e || !e.status || !editable(r)) return [];
      return [
        {
          staffId: r.id,
          status: e.status,
          minutes: Number(e.minutes),
          version: r.version,
          note: e.note,
        },
      ];
    });
    if (
      !lines.length ||
      lines.some(
        (l) =>
          !Number.isInteger(l.minutes) ||
          l.minutes < 0 ||
          l.minutes > 1440 ||
          (['absent', 'leave'].includes(l.status) && l.minutes !== 0) ||
          (correction && l.note.trim().length < 3),
      )
    ) {
      setMessage('অবস্থা, মিনিট ও সংশোধনের কারণ যাচাই করুন।');
      return;
    }
    if (
      window.confirm(
        correction ? 'নির্বাচিত হাজিরা সংশোধন করবেন?' : 'নির্বাচিত হাজিরা সংরক্ষণ করবেন?',
      )
    )
      void send(
        JSON.stringify({ action: correction ? 'correct' : 'save', date: data.selectedDate, lines }),
      );
  }
  function switchMode(v: 'day' | 'month') {
    if (disabled) return;
    if (Object.keys(edits).length && !window.confirm('অসম্পূর্ণ পরিবর্তন বাদ দেবেন?')) return;
    if (v === 'month' && !month) setMonth((data?.date ?? day).slice(0, 7));
    setMode(v);
    setCorrection(false);
  }
  return (
    <section className="operator-register basic-staff-attendance">
      <div className="management-module-header">
        <div>
          <h2>শিক্ষক ও কর্মচারীর হাজিরা</h2>
          <p className="management-module-subtitle">
            যাদের হাজিরা দেওয়া হয়নি তাদের অনুপস্থিত ধরা হয় না।
          </p>
        </div>
      </div>
      <div className="staff-attendance-tabs" role="group" aria-label="হাজিরা রিপোর্টের ধরন">
        <button
          type="button"
          disabled={disabled}
          aria-pressed={mode === 'day'}
          onClick={() => switchMode('day')}
        >
          দৈনিক
        </button>
        <button
          type="button"
          disabled={disabled}
          aria-pressed={mode === 'month'}
          onClick={() => switchMode('month')}
        >
          মাসিক
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            if (!Object.keys(edits).length || window.confirm('অসম্পূর্ণ পরিবর্তন বাদ দেবেন?'))
              setRev((x) => x + 1);
          }}
        >
          রিফ্রেশ
        </button>
      </div>
      <ManagementReadStatus
        loading={loading}
        error={readError}
        empty={
          mode === 'day' && data?.rows.length === 0
            ? 'এই তারিখে কোনো কর্মচারী নেই।'
            : mode === 'month' && monthly?.rows.length === 0
              ? 'এই মাসে কোনো রেকর্ড নেই।'
              : undefined
        }
        onRetry={disabled ? undefined : () => setRev((x) => x + 1)}
      />
      {mode === 'day' ? (
        <>
          <label>
            তারিখ
            <input
              type="date"
              value={day || data?.selectedDate || ''}
              max={data?.date}
              disabled={disabled}
              onChange={(e) => {
                if (Object.keys(edits).length && !window.confirm('অসম্পূর্ণ পরিবর্তন বাদ দেবেন?'))
                  return;
                setDay(e.target.value);
              }}
            />
          </label>
          {data?.canCorrect ? (
            <label className="staff-attendance-correction-toggle">
              <input
                type="checkbox"
                checked={correction}
                disabled={disabled}
                onChange={(e) => {
                  if (Object.keys(edits).length && !window.confirm('অসম্পূর্ণ পরিবর্তন বাদ দেবেন?'))
                    return;
                  setEdits({});
                  setCorrection(e.target.checked);
                }}
              />
              আগের রেকর্ড সংশোধন
            </label>
          ) : null}
          {data ? (
            <p className="staff-attendance-progress" role="status" aria-live="polite">
              চিহ্নিত {markedCount.toLocaleString('bn-BD')}/
              {data.rows.length.toLocaleString('bn-BD')} · বাকি{' '}
              {(data.rows.length - markedCount).toLocaleString('bn-BD')}
              {changedCount ? ' · সংরক্ষণ করা হয়নি ' + changedCount.toLocaleString('bn-BD') : ''}
            </p>
          ) : null}
          {data && data.rows.length ? (
            <div
              className="operator-register__table staff-attendance-roster"
              role="region"
              aria-label="দৈনিক কর্মচারী হাজিরা"
              tabIndex={0}
            >
              <table aria-label="দৈনিক কর্মচারী হাজিরা">
                <thead>
                  <tr>
                    <th>নম্বর</th>
                    <th>নাম</th>
                    <th>অবস্থা</th>
                    <th>কাজের মিনিট</th>
                    <th>মন্তব্য / কারণ</th>
                  </tr>
                </thead>
                <tbody>
                  {data?.rows.map((r) => {
                    const e = edits[r.id];
                    const mark = e?.status ?? r.status ?? '';
                    return (
                      <tr key={r.id}>
                        <td data-field="নম্বর">{r.number}</td>
                        <td data-field="নাম">{r.name}</td>
                        <td data-field="অবস্থা">
                          {editable(r) ? (
                            <select
                              aria-label={r.name + ' অবস্থা'}
                              disabled={disabled}
                              value={mark}
                              onChange={(v) =>
                                change(r, {
                                  status: v.target.value as Mark | '',
                                  ...(['absent', 'leave'].includes(v.target.value)
                                    ? { minutes: '0' }
                                    : {}),
                                })
                              }
                            >
                              <option value="">হাজিরা বাকি</option>
                              {Object.entries(labels).map(([k, v]) => (
                                <option key={k} value={k}>
                                  {v}
                                </option>
                              ))}
                            </select>
                          ) : r.status ? (
                            labels[r.status]
                          ) : (
                            'হাজিরা বাকি'
                          )}
                        </td>
                        <td data-field="কাজের মিনিট">
                          {editable(r) ? (
                            <input
                              aria-label={r.name + ' মিনিট'}
                              type="number"
                              min="0"
                              max="1440"
                              disabled={disabled || mark === 'absent' || mark === 'leave'}
                              value={e?.minutes ?? String(r.minutes ?? 0)}
                              onChange={(v) => change(r, { minutes: v.target.value })}
                            />
                          ) : (
                            (r.minutes ?? '—')
                          )}
                        </td>
                        <td data-field="মন্তব্য / কারণ">
                          {editable(r) ? (
                            <input
                              aria-label={r.name + ' কারণ'}
                              maxLength={500}
                              disabled={disabled}
                              value={e?.note ?? ''}
                              onChange={(v) => change(r, { note: v.target.value })}
                            />
                          ) : (
                            (r.note ?? '—')
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}
          <button
            className="staff-attendance-save"
            type="button"
            disabled={disabled || !changedCount}
            onClick={save}
          >
            {correction ? 'সংশোধন সংরক্ষণ' : 'হাজিরা সংরক্ষণ'}
          </button>
        </>
      ) : (
        <>
          <label>
            মাস
            <input
              type="month"
              value={month}
              max={monthly?.date.slice(0, 7)}
              onChange={(e) => setMonth(e.target.value)}
              disabled={disabled}
            />
          </label>
          {monthly ? (
            <ReportCsv
              name={'staff-attendance-' + monthly.month}
              rows={[
                [
                  'Staff number',
                  'Name',
                  'Present',
                  'Late',
                  'Absent',
                  'Leave',
                  'Recorded days',
                  'Minutes',
                ],
                ...monthly.rows.map((r) => [
                  r.number,
                  r.name,
                  r.present,
                  r.late,
                  r.absent,
                  r.leave,
                  r.recorded,
                  r.minutes,
                ]),
              ]}
            />
          ) : null}
          {monthly && monthly.rows.length ? (
            <div
              className="operator-register__table staff-attendance-roster"
              role="region"
              aria-label="মাসিক কর্মচারী হাজিরা"
              tabIndex={0}
            >
              <table aria-label="মাসিক কর্মচারী হাজিরা">
                <thead>
                  <tr>
                    <th>নম্বর</th>
                    <th>নাম</th>
                    <th>উপস্থিত</th>
                    <th>দেরি</th>
                    <th>অনুপস্থিত</th>
                    <th>ছুটি</th>
                    <th>রেকর্ড করা দিন</th>
                    <th>মোট মিনিট</th>
                  </tr>
                </thead>
                <tbody>
                  {monthly?.rows.map((r) => (
                    <tr key={r.id}>
                      <td data-field="নম্বর">{r.number}</td>
                      <td data-field="নাম">{r.name}</td>
                      <td data-field="উপস্থিত">{r.present}</td>
                      <td data-field="দেরি">{r.late}</td>
                      <td data-field="অনুপস্থিত">{r.absent}</td>
                      <td data-field="ছুটি">{r.leave}</td>
                      <td data-field="রেকর্ড করা দিন">{r.recorded}</td>
                      <td data-field="মোট মিনিট">{r.minutes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </>
      )}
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
