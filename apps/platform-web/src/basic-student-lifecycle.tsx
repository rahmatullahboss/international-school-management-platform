import { ManagementReadStatus } from './management-read-status';
import { readBasicJson } from './basic-json';
import { useEffect, useRef, useState, type FormEvent, type ReactElement } from 'react';
import { brandLogo, usePrintBrand } from './basic-school-branding';
import { useConfirmDialog } from './confirm-dialog';
import {
  bulkPromotionIdempotencyKey,
  bulkPromotionTargets,
  defaultBulkPromotionRolls,
  eligiblePromotionStudents,
  validateBulkPromotionPlan,
} from './basic-bulk-promotion';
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
  const [bulkSource, setBulkSource] = useState('');
  const [bulkTarget, setBulkTarget] = useState('');
  const [bulkSelected, setBulkSelected] = useState<string[]>([]);
  const [bulkRolls, setBulkRolls] = useState<Record<string, string>>({});
  const [bulkReason, setBulkReason] = useState('');
  const [bulkStatus, setBulkStatus] = useState('');
  const [certStudent, setCertStudent] = useState<Student | null>(null);
  const [certKind, setCertKind] = useState<'tc' | 'studentship'>('studentship');
  const { brand } = usePrintBrand();
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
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
  const bulkSourceSection = data?.sections.find((s) => s.id === bulkSource);
  const bulkCandidates = data ? eligiblePromotionStudents(data.students, bulkSource) : [];
  const bulkTargets = data ? bulkPromotionTargets(data.sections, bulkSourceSection) : [];
  const bulkSelectedSet = new Set(bulkSelected);
  function selectBulkSource(sectionId: string) {
    setBulkSource(sectionId);
    setBulkTarget('');
    setBulkStatus('');
    const candidates = data ? eligiblePromotionStudents(data.students, sectionId) : [];
    setBulkSelected(candidates.map((s) => s.id));
    setBulkRolls(defaultBulkPromotionRolls(candidates));
  }
  async function submitBulkPromotion(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (running.current || disabled) return;
    const plan = validateBulkPromotionPlan(
      bulkCandidates,
      bulkSelectedSet,
      bulkRolls,
      bulkTarget,
      bulkReason,
    );
    if (plan.error) {
      setBulkStatus(plan.error);
      return;
    }
    const confirmed = await confirm({
      title: 'একসাথে শ্রেণি প্রমোশন',
      message: `${plan.entries.length} জন শিক্ষার্থীকে নতুন শ্রেণিতে প্রমোশন দেবেন? পুরোনো রেকর্ড ও বকেয়া অক্ষুণ্ণ থাকবে।`,
    });
    if (!confirmed) return;
    running.current = true;
    setBusy(true);
    setBulkStatus('');
    let promoted = 0;
    const failed: string[] = [];
    try {
      for (const entry of plan.entries) {
        const response = await fetch(endpoint, {
          method: 'POST',
          credentials: 'include',
          cache: 'no-store',
          headers: {
            'content-type': 'application/json',
            'idempotency-key': bulkPromotionIdempotencyKey(
              entry.student.id,
              entry.student.rosterId,
              bulkTarget,
            ),
          },
          body: JSON.stringify({
            action: 'promote',
            studentId: entry.student.id,
            rosterId: entry.student.rosterId,
            version: entry.student.version,
            targetSectionId: bulkTarget,
            roll: entry.targetRoll,
            reason: bulkReason.trim(),
          }),
        });
        const v = await readBasicJson<{ ok: boolean; reason?: string }>(response);
        if (response.ok && v.ok) {
          promoted++;
        } else if (response.status >= 400 && response.status < 500) {
          const detail =
            v.reason === 'attendance-exists'
              ? 'আজ হাজিরা আছে'
              : v.reason === 'draft-fees-review'
                ? 'খসড়া ফি বাকি'
                : 'যাচাই প্রয়োজন';
          failed.push(`${entry.student.name} (${detail})`);
        } else {
          throw new Error('bulk promotion interrupted');
        }
      }
      setBulkStatus(
        `একসাথে প্রমোশন সম্পন্ন: সফল ${promoted} জন` +
          (failed.length
            ? `; ব্যর্থ: ${failed.slice(0, 5).join(', ')}।`
            : '। পুরোনো বকেয়া সংরক্ষিত রয়েছে।'),
      );
      if (failed.length === 0) {
        setBulkSelected([]);
        setBulkTarget('');
        setBulkReason('');
      }
    } catch {
      setBulkStatus(
        `প্রমোশন থেমেছে (সফল ${promoted} জন)। তালিকা রিফ্রেশ করে বাকিদের পুনরায় চেষ্টা করুন।`,
      );
    } finally {
      running.current = false;
      setBusy(false);
      setRevision((x) => x + 1);
    }
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!current || disabled) return;
    const v = Object.fromEntries(new FormData(e.currentTarget));
    const confirmed = await confirm({
      title: mode === 'withdraw' ? 'স্কুল ত্যাগ নিশ্চিতকরণ' : 'শ্রেণি পরিবর্তন নিশ্চিতকরণ',
      message: 'আজ থেকে পরিবর্তন কার্যকর হবে। পুরোনো রেকর্ড ও বকেয়া অক্ষুণ্ণ থাকবে। নিশ্চিত করবেন?',
      tone: mode === 'withdraw' ? 'danger' : 'primary',
    });
    if (!confirmed) return;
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
      <div className="management-module-header">
        <div>
          <h2>শিক্ষার্থীর শ্রেণি পরিবর্তন ও প্রস্থান</h2>
          <p className="management-module-subtitle">
            একই স্কুলে শাখা পরিবর্তন, প্রমোশন অথবা স্কুল ত্যাগ। পুরোনো তথ্য ও বকেয়া সংরক্ষিত থাকবে।
          </p>
        </div>
      </div>
      {data && data.sections.length > 1 ? (
        <details>
          <summary>একসাথে শ্রেণি প্রমোশন (পুরো শ্রেণি)</summary>
          <form onSubmit={(e) => void submitBulkPromotion(e)}>
            <fieldset disabled={disabled || loading}>
              <p>
                একটি শ্রেণির সক্রিয় শিক্ষার্থীদের একসাথে পরবর্তী শ্রেণিতে উঠান। পুরোনো বকেয়া ও
                হাজিরার রেকর্ড অক্ষুণ্ণ থাকবে।
              </p>
              <label>
                বর্তমান শ্রেণি / শাখা
                <select value={bulkSource} onChange={(e) => selectBulkSource(e.target.value)}>
                  <option value="">নির্বাচন করুন</option>
                  {data.sections.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.year} · {s.name}
                    </option>
                  ))}
                </select>
              </label>
              {bulkSource ? (
                <label>
                  নতুন শ্রেণি / শাখা
                  <select
                    value={bulkTarget}
                    onChange={(e) => setBulkTarget(e.target.value)}
                    required
                  >
                    <option value="">নির্বাচন করুন</option>
                    {bulkTargets.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.year} · {s.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              {bulkSource && bulkCandidates.length === 0 ? (
                <p>এই শ্রেণি-শাখায় প্রমোশনের যোগ্য কোনো সক্রিয় শিক্ষার্থী নেই।</p>
              ) : null}
              {bulkCandidates.length > 0 ? (
                <>
                  <p>
                    নির্বাচিত: {bulkSelected.length} / {bulkCandidates.length} জন{' '}
                    <button
                      type="button"
                      onClick={() =>
                        setBulkSelected(
                          bulkSelected.length === bulkCandidates.length
                            ? []
                            : bulkCandidates.map((s) => s.id),
                        )
                      }
                    >
                      {bulkSelected.length === bulkCandidates.length
                        ? 'সবাই বাতিল'
                        : 'সবাই নির্বাচন'}
                    </button>
                  </p>
                  <div
                    className="operator-register__table"
                    role="region"
                    aria-label="একসাথে প্রমোশন তালিকা"
                  >
                    <table>
                      <thead>
                        <tr>
                          <th>নির্বাচন</th>
                          <th>আইডি</th>
                          <th>নাম</th>
                          <th>বর্তমান রোল</th>
                          <th>নতুন রোল</th>
                        </tr>
                      </thead>
                      <tbody>
                        {bulkCandidates.map((s) => {
                          const checked = bulkSelectedSet.has(s.id);
                          return (
                            <tr key={s.id}>
                              <td>
                                <input
                                  type="checkbox"
                                  aria-label={`${s.name} নির্বাচন`}
                                  checked={checked}
                                  onChange={() =>
                                    setBulkSelected((prev) =>
                                      prev.includes(s.id)
                                        ? prev.filter((id) => id !== s.id)
                                        : [...prev, s.id],
                                    )
                                  }
                                />
                              </td>
                              <td>{s.number}</td>
                              <td>{s.name}</td>
                              <td>{s.roll}</td>
                              <td>
                                <input
                                  type="number"
                                  aria-label={`${s.name} নতুন রোল`}
                                  min="1"
                                  max="2147483647"
                                  disabled={!checked}
                                  value={bulkRolls[s.id] ?? ''}
                                  onChange={(e) =>
                                    setBulkRolls((prev) => ({ ...prev, [s.id]: e.target.value }))
                                  }
                                />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <label>
                    প্রমোশনের কারণ
                    <input
                      value={bulkReason}
                      onChange={(e) => setBulkReason(e.target.value)}
                      placeholder="যেমন: বার্ষিক প্রমোশন ২০২৭"
                      minLength={3}
                      maxLength={500}
                      required
                    />
                  </label>
                  <button type="submit">
                    নির্বাচিত শিক্ষার্থীদের প্রমোশন দিন ({bulkSelected.length} জন)
                  </button>
                </>
              ) : null}
            </fieldset>
          </form>
          {bulkStatus ? <p role="status">{bulkStatus}</p> : null}
        </details>
      ) : null}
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
                    </button>{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setCertStudent(s);
                        setCertKind(s.status === 'withdrawn' || s.leftOn ? 'tc' : 'studentship');
                      }}
                    >
                      {s.status === 'withdrawn' || s.leftOn ? 'ছাড়পত্র (TC)' : 'প্রত্যয়নপত্র'}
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
          onSubmit={(e) => void submit(e)}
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
      {certStudent ? (
        <article
          className="basic-print-certificate"
          aria-label={certKind === 'tc' ? 'ছাড়পত্র (Transfer Certificate)' : 'অধ্যয়নরত প্রত্যয়নপত্র'}
          style={{
            marginTop: '1.25rem',
            padding: '1.5rem',
            border: '2px double #0f172a',
            borderRadius: '10px',
            background: '#ffffff',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <button
                type="button"
                onClick={() => setCertKind('studentship')}
                aria-pressed={certKind === 'studentship'}
              >
                প্রত্যয়নপত্র (Studentship)
              </button>
              <button
                type="button"
                onClick={() => setCertKind('tc')}
                aria-pressed={certKind === 'tc'}
              >
                ছাড়পত্র (TC)
              </button>
            </div>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <button type="button" onClick={() => window.print()}>
                প্রিন্ট করুন
              </button>
              <button type="button" onClick={() => setCertStudent(null)}>
                বন্ধ করুন
              </button>
            </div>
          </div>
          <header style={{ textAlign: 'center', borderBottom: '1px solid #cbd5e1', paddingBottom: '0.75rem', marginBottom: '1rem' }}>
            {brandLogo(brand) ? (
              <img
                src={brandLogo(brand)}
                alt={brand?.school || 'প্রতিষ্ঠানের লোগো'}
                style={{ maxHeight: '56px', marginBottom: '0.35rem' }}
              />
            ) : null}
            <h3 style={{ margin: 0 }}>{brand?.school || 'শিক্ষা প্রতিষ্ঠান'}</h3>
            {brand?.motto ? <p style={{ margin: '0.2rem 0 0', fontSize: '0.9rem' }}>{brand.motto}</p> : null}
            <p style={{ margin: '0.2rem 0 0', fontSize: '0.85rem', color: '#475569' }}>
              {[brand?.address, brand?.phone, brand?.schoolCode ? `কোড/EIIN: ${brand.schoolCode}` : '']
                .filter(Boolean)
                .join(' · ')}
            </p>
            <h4 style={{ margin: '0.75rem 0 0', textDecoration: 'underline' }}>
              {certKind === 'tc'
                ? 'ছাড়পত্র / TRANSFER CERTIFICATE (TC)'
                : 'অধ্যয়নরত প্রত্যয়নপত্র / STUDENTSHIP CERTIFICATE'}
            </h4>
          </header>
          <p style={{ lineHeight: 1.8 }}>
            {certKind === 'tc'
              ? `এই মর্মে প্রত্যয়ন করা যাচ্ছে যে, ${certStudent.name} (আইডি: ${certStudent.number}, শ্রেণি/শাখা: ${certStudent.section}, রোল: ${certStudent.roll}) অত্র প্রতিষ্ঠানে ${certStudent.joinedOn} তারিখ থেকে অধ্যয়নরত ছিল। ${certStudent.leftOn ? `${certStudent.leftOn} তারিখে` : 'আজ'} তার প্রতিষ্ঠান ত্যাগ নথিভুক্ত হয়েছে। আমাদের জানামতে তার স্বভাব-চরিত্র উত্তম। বকেয়া পাওনা: ৳${(Number(certStudent.dueMinor) / 100).toFixed(2)}।`
              : `এই মর্মে প্রত্যয়ন করা যাচ্ছে যে, ${certStudent.name} (আইডি: ${certStudent.number}, শ্রেণি/শাখা: ${certStudent.section}, রোল: ${certStudent.roll}) অত্র প্রতিষ্ঠানের একজন নিয়মিত শিক্ষার্থী (${certStudent.joinedOn} থেকে অধ্যয়নরত)। আমাদের জানামতে তার স্বভাব-চরিত্র উত্তম এবং সে প্রতিষ্ঠানের নিয়ম-কানুন মেনে চলে।`}
          </p>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '2.5rem', paddingTop: '0.75rem' }}>
            <div>
              <p style={{ margin: 0, fontSize: '0.85rem' }}>ইস্যুর তারিখ: {data?.date || new Date().toISOString().slice(0, 10)}</p>
            </div>
            <div style={{ textAlign: 'center', minWidth: '180px', borderTop: '1px solid #0f172a', paddingTop: '0.35rem' }}>
              <p style={{ margin: 0, fontWeight: 600 }}>প্রতিষ্ঠান প্রধান</p>
              <p style={{ margin: 0, fontSize: '0.82rem' }}>প্রধান শিক্ষক / মুহতামিম</p>
            </div>
          </div>
        </article>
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
      {confirmDialog}
    </section>
  );
}
