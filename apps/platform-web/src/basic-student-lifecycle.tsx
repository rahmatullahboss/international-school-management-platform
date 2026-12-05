import { ManagementReadStatus } from './management-read-status';
import { readBasicJson } from './basic-json';
import { useEffect, useRef, useState, type FormEvent, type ReactElement } from 'react';
const endpoint = '/auth/v1/school/student-lifecycle';
type Student = {
  id: string;
  rosterId: string;
  version: string;
  name: string;
  number: string;
  section: string;
  sectionId: string;
  yearId: string;
  programId: string;
  gradeId: string;
  roll: number;
  status: string;
  enrollmentStatus: string;
  joinedOn: string;
  leftOn: string | null;
  dueMinor: string;
};
type Section = {
  id: string;
  name: string;
  year: string;
  yearId: string;
  programId: string;
  gradeId: string;
};
type Listing = { ok: true; date: string; sections: Section[]; students: Student[] };
export function BasicStudentLifecycle(): ReactElement {
  const [data, setData] = useState<Listing>();
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState('');
  const [mode, setMode] = useState('move');
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [readError, setReadError] = useState('');
  const [loading, setLoading] = useState(true);
  const retry = useRef<{ body: string; key: string } | undefined>(undefined);
  const editOpener = useRef<HTMLButtonElement | null>(null);
  const editForm = useRef<HTMLFormElement | null>(null);
  useEffect(() => {
    if (selected) editForm.current?.focus();
  }, [selected]);
  const running = useRef(false);
  useEffect(() => {
    const c = new AbortController();
    setData(undefined);
    setReadError('');
    setLoading(true);
    void fetch(endpoint + '?' + new URLSearchParams({ search }).toString(), {
      credentials: 'include',
      cache: 'no-store',
      signal: c.signal,
    })
      .then(async (r) => {
        const v = await readBasicJson<Listing>(r);
        if (!r.ok || !v.ok) throw Error();
        if (!c.signal.aborted) setData(v);
      })
      .catch(() => {
        if (!c.signal.aborted) setReadError('তালিকা পাওয়া যায়নি। অনুমতি ও ক্যাম্পাস যাচাই করুন।');
      })
      .finally(() => {
        if (!c.signal.aborted) setLoading(false);
      });
    return () => c.abort();
  }, [search, revision]);
  const current = data?.students.find((s) => s.id === selected);
  const targets =
    data?.sections.filter(
      (s) =>
        current &&
        s.id !== current.sectionId &&
        s.programId === current.programId &&
        (mode === 'move'
          ? s.yearId === current.yearId && s.gradeId === current.gradeId
          : s.gradeId !== current.gradeId),
    ) ?? [];
  async function send(body: string) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    const key = retry.current?.key ?? 'lifecycle:' + crypto.randomUUID();
    retry.current = { body, key };
    try {
      const r = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'content-type': 'application/json', 'idempotency-key': key },
        body,
      });
      const v = await readBasicJson<{ ok: boolean; reason?: string; dueMinor?: string }>(r);
      if (r.ok && v.ok) {
        retry.current = undefined;
        setSelected('');
        setRevision((x) => x + 1);
        setMessage(
          typeof v.dueMinor === 'string' && /^\d+$/.test(v.dueMinor)
            ? 'পরিবর্তন সফল। পুরোনো বকেয়া: ৳' + (Number(v.dueMinor) / 100).toFixed(2)
            : 'পরিবর্তন সফল। পুরোনো বকেয়া আবার যাচাই করুন।',
        );
      } else {
        if (r.status >= 400 && r.status < 500) retry.current = undefined;
        setMessage(
          v.reason === 'attendance-exists'
            ? 'আজ হাজিরা তৈরি হয়েছে। পরবর্তী উপযুক্ত দিনে পরিবর্তন করুন।'
            : v.reason === 'draft-fees-review'
              ? 'অসম্পূর্ণ ফি খসড়া আগে নিষ্পত্তি করুন।'
              : v.reason === 'lifecycle-review-required'
                ? 'বর্তমান নিবন্ধন বা একাধিক সক্রিয় রেকর্ড পর্যালোচনা করুন।'
                : v.reason === 'revision-conflict'
                  ? 'তথ্য পরিবর্তিত হয়েছে; রিফ্রেশ করুন।'
                  : 'পরিবর্তন হয়নি। শ্রেণি, রোল, মেয়াদ ও অনুমতি যাচাই করুন।',
        );
      }
    } catch {
      setMessage('আগের অনুরোধ পুনরায় যাচাই করুন।');
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  const disabled = busy || !!retry.current;
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!current || disabled) return;
    const v = Object.fromEntries(new FormData(e.currentTarget));
    if (
      !window.confirm(
        'আজ থেকে পরিবর্তন কার্যকর হবে। পুরোনো রেকর্ড ও বকেয়া অক্ষুণ্ণ থাকবে। নিশ্চিত করবেন?',
      )
    )
      return;
    void send(
      JSON.stringify({
        action: mode,
        studentId: current.id,
        rosterId: current.rosterId,
        version: current.version,
        reason: v.reason,
        ...(mode === 'withdraw'
          ? {}
          : { targetSectionId: v.targetSectionId, roll: Number(v.roll) }),
      }),
    );
  }
  return (
    <section className="operator-register">
      <h2>শিক্ষার্থীর শ্রেণি পরিবর্তন ও প্রস্থান</h2>
      <p>একই স্কুলে শাখা পরিবর্তন, প্রমোশন অথবা স্কুল ত্যাগ। পুরোনো তথ্য ও বকেয়া সংরক্ষিত থাকবে।</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (disabled) return;
          setSelected('');
          setSearch(query.trim());
          setRevision((x) => x + 1);
        }}
      >
        <label>
          শিক্ষার্থী অনুসন্ধান
          <input value={query} onChange={(e) => setQuery(e.target.value)} maxLength={120} />
        </label>
        <button type="submit" disabled={disabled}>
          খুঁজুন
        </button>
      </form>
      <ManagementReadStatus
        loading={loading}
        error={readError}
        empty={data?.students.length === 0 ? 'কোনো শিক্ষার্থী পাওয়া যায়নি।' : undefined}
        onRetry={disabled ? undefined : () => setRevision((x) => x + 1)}
      />
      {data && data.students.length ? (
        <div
          className="operator-register__table management-student-list"
          role="region"
          aria-label="শিক্ষার্থীর শ্রেণি পরিবর্তন তালিকা"
          tabIndex={0}
        >
          <table aria-label="শিক্ষার্থীর শ্রেণি পরিবর্তন তালিকা">
            <thead>
              <tr>
                <th>আইডি</th>
                <th>নাম</th>
                <th>শ্রেণি</th>
                <th>রোল</th>
                <th>অবস্থা</th>
                <th>বকেয়া</th>
                <th>কাজ</th>
              </tr>
            </thead>
            <tbody>
              {data?.students.map((s) => (
                <tr key={s.id}>
                  <td data-field="আইডি">{s.number}</td>
                  <td data-field="নাম">{s.name}</td>
                  <td data-field="শ্রেণি">{s.section}</td>
                  <td data-field="রোল">{s.roll}</td>
                  <td data-field="অবস্থা">
                    {s.status === 'withdrawn'
                      ? 'স্কুল ত্যাগ'
                      : s.status === 'active'
                        ? 'সক্রিয়'
                        : s.status}
                  </td>
                  <td data-field="বকেয়া">৳{(Number(s.dueMinor) / 100).toFixed(2)}</td>
                  <td data-field="কাজ">
                    <button
                      type="button"
                      disabled={
                        disabled ||
                        s.status !== 'active' ||
                        s.enrollmentStatus !== 'active' ||
                        !!s.leftOn
                      }
                      onClick={(event) => {
                        editOpener.current = event.currentTarget;
                        setSelected(s.id);
                        setMode('move');
                      }}
                    >
                      পরিবর্তন
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {current ? (
        <form
          ref={editForm}
          tabIndex={-1}
          aria-label="শিক্ষার্থী অবস্থার পরিবর্তন"
          key={current.id + ':' + current.version + ':' + mode}
          onSubmit={submit}
        >
          <fieldset disabled={disabled}>
            <legend>
              {current.name} · {current.number}
            </legend>
            <p>কার্যকর তারিখ: {data?.date}</p>
            <p className="management-lifecycle-context">
              বর্তমান শ্রেণি: {current.section} · রোল: {current.roll} · বকেয়া ৳
              {(Number(current.dueMinor) / 100).toFixed(2)}। পুরোনো বকেয়া সংরক্ষিত থাকবে।
            </p>
            <label>
              কাজ
              <select value={mode} onChange={(e) => setMode(e.target.value)}>
                <option value="move">শাখা পরিবর্তন</option>
                <option value="promote">প্রমোশন</option>
                <option value="withdraw">স্কুল ত্যাগ</option>
              </select>
            </label>
            {mode !== 'withdraw' ? (
              <>
                <label>
                  নতুন শ্রেণি / শাখা
                  <select name="targetSectionId" required>
                    <option value="">নির্বাচন করুন</option>
                    {targets.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.year} · {s.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  নতুন রোল
                  <input name="roll" type="number" min="1" max="2147483647" required />
                </label>
              </>
            ) : null}
            <label>
              কারণ
              <input name="reason" required minLength={3} maxLength={500} />
            </label>
            <button type="submit">অনুমোদিত পরিবর্তন সংরক্ষণ</button>
            <button
              type="button"
              onClick={() => {
                setSelected('');
                editOpener.current?.focus();
              }}
            >
              বাতিল
            </button>
          </fieldset>
        </form>
      ) : null}
      <p role="status">{message}</p>
      {retry.current && !busy ? (
        <button
          type="button"
          onClick={() => {
            if (retry.current) void send(retry.current.body);
          }}
        >
          আগের অনুরোধ যাচাই
        </button>
      ) : null}
    </section>
  );
}
