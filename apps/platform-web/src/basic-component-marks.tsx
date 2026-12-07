import { useEffect, useRef, useState, type ReactElement } from 'react';
import { readBasicJson } from './basic-json';

const endpoint = '/auth/v1/academics/component-marks';
export type ComponentExamMode = {
  ok: true;
  examId: string;
  mode: 'legacy' | 'component';
  prepared: boolean;
  examVersion: number;
  canApprove: boolean;
  final?: boolean;
};
type SubjectOption = { id: string; name: string; canWrite: boolean };
type StudentRow = {
  studentId: string;
  name: string;
  roll: number;
  state: 'scored' | 'late' | 'missing' | null;
  score: number | null;
  absent: boolean;
  resultVersion: number | null;
};
type ComponentAssessment = {
  code: string;
  label: string;
  weight: number;
  assessmentId: string;
  maxMarks: number;
  version: number;
  rows: StudentRow[];
};
type ComponentRead = {
  ok: true;
  mode: 'component';
  examId: string;
  subjectId: string;
  prepared: boolean;
  final: boolean;
  subject: string;
  components: ComponentAssessment[];
};
type PreviewRead = {
  ok: true;
  preview: {
    status:
      | 'graded'
      | 'incomplete'
      | 'scope-not-found'
      | 'not-configured'
      | 'invalid-score'
      | 'invalid-policy';
    percent?: number;
    label?: string;
    passing?: boolean;
    gradePoint?: number | null;
    componentFailures?: string[];
    missing?: string[];
  };
  snapshotPublished: false;
};
type ReleasePlan = {
  ok: true;
  evidenceHash: string;
  evidence: {
    subjects: Array<{ subjectId: string; studentId: string; grade: { passing: boolean } }>;
    students: Array<{ studentId: string; gpa: { status: string; gpa?: number } }>;
  };
};
type PublishedResult = {
  ok: true;
  snapshotPublished: true;
  student: string;
  gpa: { status: string; gpa?: number | null };
  subjects: Array<{ subjectId: string; subject: string; percent: number; label: string; gradePoint: number | null; passing: boolean }>;
};
const errors: Record<string, string> = {
  incomplete: 'সব নম্বর বা GPA নীতির তথ্য সম্পূর্ণ হয়নি।',
  'independent-approval-required': 'নিজের এন্ট্রি করা নম্বর নিজে অনুমোদন করা যাবে না।',
  'not-ready': 'পরীক্ষা এখনো ফল প্রকাশের জন্য প্রস্তুত নয়।',
  'permission-denied': 'এই কাজ করার অনুমতি নেই।',
  'revision-conflict': 'এদিকে তথ্য বদলে গেছে বা ফল চূড়ান্ত হয়েছে। রিফ্রেশ করুন।',
  'scope-not-found': 'এই বিষয়ে বা পরীক্ষার্থীর তথ্য পাওয়া যায়নি।',
  'not-configured': 'এই পরীক্ষার জন্য গ্রেডিং নীতি নির্বাচন করা হয়নি।',
  'invalid-policy': 'নীতির component ও weight যাচাই করুন।',
  invalid: 'সকল নম্বর ও পরীক্ষার্থীর তথ্য যাচাই করুন।',
  conflict: 'আগের অনুরোধের সঙ্গে ভিন্ন তথ্য পাওয়া গেছে।',
};
const scorePattern = /^\d{1,8}(?:\.\d{1,2})?$/u;

export function BasicComponentMarks({
  examId,
  initial,
  subjects,
}: {
  examId: string;
  initial: ComponentExamMode;
  subjects: SubjectOption[];
}): ReactElement {
  const [mode, setMode] = useState(initial);
  const [subjectId, setSubjectId] = useState('');
  const [detail, setDetail] = useState<ComponentRead>();
  const [componentCode, setComponentCode] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [previewStudent, setPreviewStudent] = useState('');
  const [preview, setPreview] = useState<PreviewRead['preview']>();
  const [loadError, setLoadError] = useState('');
  const [releasePlan, setReleasePlan] = useState<ReleasePlan>();
  const [published, setPublished] = useState<PublishedResult>();
  useEffect(() => {
    setReleasePlan(undefined);
    setPublished(undefined);
  }, [examId, revision]);
  const retry = useRef<{ body: string; key: string } | undefined>(undefined);
  const currentSubject = subjects.find((item) => item.id === subjectId);
  const component = detail?.components.find((item) => item.code === componentCode);

  useEffect(() => {
    const c = new AbortController();
    setLoadError('');
    void fetch(endpoint + '?' + new URLSearchParams({ examId }).toString(), {
      credentials: 'include',
      cache: 'no-store',
      signal: c.signal,
    })
      .then(async (res) => {
        const body = await readBasicJson<ComponentExamMode>(res);
        if (!res.ok || !body.ok || body.mode !== 'component')
          throw Error('Component mode পাওয়া যায়নি।');
        if (!c.signal.aborted) setMode(body);
      })
      .catch(() => {
        if (!c.signal.aborted) setLoadError('পরীক্ষার অবস্থা যাচাই করা যায়নি। আবার রিফ্রেশ করুন।');
      });
    return () => c.abort();
  }, [examId, revision]);

  useEffect(() => {
    setDetail(undefined);
    setComponentCode('');
    setValues({});
    setPreview(undefined);
    if (!subjectId || !mode.prepared) return;
    const c = new AbortController();
    void fetch(endpoint + '?' + new URLSearchParams({ examId, subjectId }).toString(), {
      credentials: 'include',
      cache: 'no-store',
      signal: c.signal,
    })
      .then(async (res) => {
        const body = await readBasicJson<ComponentRead>(res);
        if (!res.ok || !body.ok || body.mode !== 'component' || !Array.isArray(body.components))
          throw Error('বিষয়ের component তথ্য লোড হয়নি।');
        if (!c.signal.aborted) {
          setDetail(body);
          setComponentCode(body.components[0]?.code ?? '');
        }
      })
      .catch(() => {
        if (!c.signal.aborted) setLoadError('Component নম্বরের তথ্য পাওয়া যায়নি।');
      });
    return () => c.abort();
  }, [examId, subjectId, revision, mode.prepared]);

  useEffect(() => {
    setValues(
      Object.fromEntries(
        (component?.rows ?? []).map((row) => [
          row.studentId,
          row.absent
            ? 'absent'
            : row.state === 'scored' || row.state === 'late'
              ? String(row.score ?? '')
              : '',
        ]),
      ),
    );
    setPreview(undefined);
    setPublished(undefined);
    setPreviewStudent('');
  }, [component]);

  async function send(body: string) {
    if (busy || loadError) return;
    if (retry.current && retry.current.body !== body) {
      setMessage('অনিশ্চিত অনুরোধ আগে যাচাই করুন।');
      return;
    }
    const key = retry.current?.key ?? 'school-component-marks:' + crypto.randomUUID();
    retry.current = { body, key };
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'content-type': 'application/json', 'idempotency-key': key },
        body,
      });
      const result = await readBasicJson<{ ok: boolean; reason?: string; snapshotPublished?: boolean }>(response);
      if (!response.ok || !result.ok) {
        if (response.status >= 400 && response.status < 500) retry.current = undefined;
        throw Error(errors[result.reason ?? ''] ?? 'অনুরোধ সম্পন্ন হয়নি।');
      }
      retry.current = undefined;
      setRevision((v) => v + 1);
      setReleasePlan(undefined);
      if (result.snapshotPublished === true) {
        setMode((v) => ({ ...v, final: true }));
        setMessage('চূড়ান্ত ফল প্রকাশ সফল।');
      } else {
        setMessage('সংরক্ষণ সফল। চূড়ান্ত ফল বা GPA এখনো প্রকাশ হয়নি।');
      }
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'অনুরোধ যাচাই করা যায়নি।');
    } finally {
      setBusy(false);
    }
  }
  async function readReleasePlan() {
    if (!mode.canApprove || !mode.prepared || mode.final || busy || retry.current) return;
    setBusy(true);
    setReleasePlan(undefined);
    setMessage('');
    try {
      const response = await fetch(endpoint + '?' + new URLSearchParams({ examId, view: 'release-plan' }), {
        credentials: 'include', cache: 'no-store',
      });
      const body = await readBasicJson<ReleasePlan & { reason?: string }>(response);
      if (!response.ok || !body.ok || !/^[0-9a-f]{64}$/u.test(body.evidenceHash) ||
        !Array.isArray(body.evidence?.students) || !Array.isArray(body.evidence?.subjects))
        throw Error(errors[body.reason ?? ''] ?? 'ফল প্রকাশের প্রস্তুতি যাচাই করা যায়নি।');
      setReleasePlan(body);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'প্রস্তুতি যাচাই ব্যর্থ।');
    } finally {
      setBusy(false);
    }
  }
  function finalize() {
    if (!releasePlan || !mode.canApprove || mode.final || busy || retry.current) return;
    if (!window.confirm('যাচাই করা ফল চূড়ান্তভাবে প্রকাশ করবেন? এরপর সাধারণ নম্বর এন্ট্রি বন্ধ থাকবে।')) return;
    void send(JSON.stringify({ action: 'finalize', examId, evidenceHash: releasePlan.evidenceHash }));
  }
  async function readPublished(studentId: string) {
    setPublished(undefined);
    setPreview(undefined);
    setPreviewStudent(studentId);
    if (!studentId || !mode.canApprove || !mode.final) return;
    setBusy(true);
    try {
      const response = await fetch(endpoint + '?' + new URLSearchParams({ examId, studentId, view: 'published-result' }), {
        credentials: 'include', cache: 'no-store',
      });
      const body = await readBasicJson<PublishedResult>(response);
      if (!response.ok || !body.ok || body.snapshotPublished !== true || !Array.isArray(body.subjects))
        throw Error('প্রকাশিত ফলাফল পাওয়া যায়নি।');
      setPublished(body);
    } catch {
      setMessage('প্রকাশিত ফলাফল যাচাই করা যায়নি।');
    } finally {
      setBusy(false);
    }
  }
  function prepare() {
    if (!mode.canApprove || mode.prepared || busy || loadError) return;
    if (
      !window.confirm(
        'প্রকাশিত grading policy দিয়ে component নম্বরের খাতা তৈরি করবেন? পুরোনো raw-mark নিয়ম থেকে এটি আলাদা হবে।',
      )
    )
      return;
    void send(JSON.stringify({ action: 'prepare', examId, expectedVersion: mode.examVersion }));
  }
  function save() {
    if (!component || !currentSubject?.canWrite || mode.final || detail?.final || busy || loadError) return;
    const lines = component.rows.flatMap((row) => {
      const score = (values[row.studentId] ?? '').trim();
      return score === ''
        ? []
        : [
            {
              studentId: row.studentId,
              state: score === 'absent' ? 'absent' : 'scored',
              score: score === 'absent' ? null : Number(score),
            },
          ];
    });
    const bad = component.rows.some((row) => {
      const score = (values[row.studentId] ?? '').trim();
      return (
        score !== '' &&
        score !== 'absent' &&
        (!scorePattern.test(score) || Number(score) > component.maxMarks)
      );
    });
    if (!lines.length || bad) {
      setMessage('০ থেকে নির্ধারিত পূর্ণমান পর্যন্ত সর্বোচ্চ দুই দশমিকের নম্বর দিন।');
      return;
    }
    void send(
      JSON.stringify({
        action: 'save',
        examId,
        subjectId,
        code: component.code,
        version: component.version,
        lines,
      }),
    );
  }
  async function readPreview(studentId: string) {
    if (!subjectId || !studentId) return;
    setPreview(undefined);
    setPreviewStudent(studentId);
    try {
      const result = await fetch(
        endpoint + '?' + new URLSearchParams({ examId, subjectId, studentId }).toString(),
        {
          credentials: 'include',
          cache: 'no-store',
        },
      );
      const body = await readBasicJson<PreviewRead>(result);
      if (!result.ok || !body.ok || body.snapshotPublished !== false) throw Error();
      setPreview(body.preview);
    } catch {
      setMessage('এই পরীক্ষার্থীর নম্বরের preview পাওয়া যায়নি।');
    }
  }
  const invalidIds = new Set(
    component?.rows
      .filter((row) => {
        const v = (values[row.studentId] ?? '').trim();
        return (
          v !== '' && v !== 'absent' && (!scorePattern.test(v) || Number(v) > component.maxMarks)
        );
      })
      .map((row) => row.studentId) ?? [],
  );
  const completed =
    component?.rows.filter((row) => (values[row.studentId] ?? '').trim() !== '').length ?? 0;
  return (
    <section className="operator-register basic-component-marks" aria-label="বিষয়ভিত্তিক নম্বর">
      <h3>গ্রেডিং নীতি অনুযায়ী নম্বর এন্ট্রি</h3>
      <p className="wizard-info">
        লিখিত, MCQ, ব্যবহারিক বা মৌখিক অংশের নম্বর আলাদাভাবে সংরক্ষণ হবে।
        <strong> {mode.final ? 'পরীক্ষার নম্বর চূড়ান্ত করা হয়েছে।' : 'নিচের ফল শুধুই খসড়া preview—চূড়ান্ত GPA বা মার্কশিট নয়।'}</strong>
      </p>
      <p>প্রস্তুতি: {mode.prepared ? 'Component খাতা প্রস্তুত' : 'এখনো খাতা তৈরি হয়নি'}</p>
      <button
        type="button"
        disabled={busy || !!retry.current}
        onClick={() => setRevision((v) => v + 1)}
      >
        রিফ্রেশ
      </button>
      {!mode.prepared && mode.canApprove ? (
        <button type="button" disabled={busy || !!retry.current || !!loadError} onClick={prepare}>
          Component নম্বর এন্ট্রি প্রস্তুত করুন
        </button>
      ) : null}
      {mode.prepared && mode.canApprove && !mode.final ? (
        <div className="wizard-info">
          <button type="button" disabled={busy || !!retry.current} onClick={() => void readReleasePlan()}>
            ফল প্রকাশের প্রস্তুতি যাচাই
          </button>
          {releasePlan ? (
            <>
              <p>পরীক্ষার্থী {releasePlan.evidence.students.length} · বিষয়ভিত্তিক ফল {releasePlan.evidence.subjects.length} · অনুত্তীর্ণ বিষয়ফল {releasePlan.evidence.subjects.filter((s) => !s.grade.passing).length}</p>
              <button type="button" disabled={busy || !!retry.current} onClick={finalize}>
                চূড়ান্ত ফল প্রকাশ
              </button>
            </>
          ) : null}
        </div>
      ) : null}
      {mode.prepared ? (
        <>
          <label>
            বিষয়
            <select
              value={subjectId}
              disabled={busy || !!retry.current}
              onChange={(e) => {
                setSubjectId(e.target.value);
                setLoadError('');
              }}
            >
              <option value="">নির্বাচন করুন</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          {detail?.components.length ? (
            <>
              <label>
                নম্বরের অংশ
                <select
                  aria-label="নম্বরের অংশ"
                  value={componentCode}
                  disabled={busy || !!retry.current}
                  onChange={(e) => setComponentCode(e.target.value)}
                >
                  {detail.components.map((item) => (
                    <option key={item.code} value={item.code}>
                      {item.label} · ওজন {item.weight}% · পূর্ণমান {item.maxMarks}
                    </option>
                  ))}
                </select>
              </label>
              {component ? (
                <>
                  <p role="status">
                    মোট {component.rows.length} · পূরণ হয়েছে {completed} · বাকি{' '}
                    {component.rows.length - completed}
                    {invalidIds.size ? ' · ভুল নম্বর ' + invalidIds.size : ''}
                  </p>
                  <div className="operator-register__table marks-entry-roster">
                    <table>
                      <thead>
                        <tr>
                          <th>রোল</th>
                          <th>শিক্ষার্থী</th>
                          <th>নম্বর / অনুপস্থিতি</th>
                        </tr>
                      </thead>
                      <tbody>
                        {component.rows.map((row) => (
                          <tr key={row.studentId}>
                            <td data-field="রোল">{row.roll}</td>
                            <td data-field="শিক্ষার্থী">{row.name}</td>
                            <td data-field="নম্বর">
                              {currentSubject?.canWrite && !mode.final && !detail.final ? (
                                <>
                                  <input
                                    aria-label={row.name + ' · ' + component.label}
                                    data-component-mark-input="true"
                                    inputMode="decimal"
                                    aria-invalid={invalidIds.has(row.studentId)}
                                    value={
                                      values[row.studentId] === 'absent'
                                        ? ''
                                        : (values[row.studentId] ?? '')
                                    }
                                    disabled={
                                      busy || !!retry.current || values[row.studentId] === 'absent'
                                    }
                                    onChange={(e) =>
                                      setValues((v) => ({ ...v, [row.studentId]: e.target.value }))
                                    }
                                  />
                                  <label>
                                    <input
                                      type="checkbox"
                                      checked={values[row.studentId] === 'absent'}
                                      disabled={busy || !!retry.current}
                                      onChange={(e) =>
                                        setValues((v) => ({
                                          ...v,
                                          [row.studentId]: e.target.checked ? 'absent' : '',
                                        }))
                                      }
                                    />
                                    অনুপস্থিত
                                  </label>
                                </>
                              ) : row.absent ? (
                                'অনুপস্থিত'
                              ) : (
                                (row.score ?? 'বাকি')
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {currentSubject?.canWrite && !mode.final && !detail.final ? (
                    <button
                      className="marks-save-action"
                      type="button"
                      disabled={
                        busy ||
                        !!retry.current ||
                        invalidIds.size > 0 ||
                        completed === 0 ||
                        !!loadError
                      }
                      onClick={save}
                    >
                      Component নম্বর সংরক্ষণ
                    </button>
                  ) : null}
                  <label>
                    {mode.final && mode.canApprove ? 'প্রকাশিত ফলাফল দেখুন' : 'খসড়া ফলাফল পরীক্ষা করুন'}
                    <select
                      value={previewStudent}
                      disabled={busy}
                      onChange={(e) => void (mode.final && mode.canApprove ? readPublished(e.target.value) : readPreview(e.target.value))}
                    >
                      <option value="">শিক্ষার্থী নির্বাচন করুন</option>
                      {component.rows.map((row) => (
                        <option key={row.studentId} value={row.studentId}>
                          {row.roll} · {row.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  {published ? (
                    <div className="wizard-info">
                      <h4>{published.student} — প্রকাশিত ফলাফল</h4>
                      <p>{published.gpa.status === 'calculated' ? 'GPA: ' + published.gpa.gpa : published.gpa.status === 'failed' ? 'অনুত্তীর্ণ' : 'GPA প্রযোজ্য নয়'}</p>
                      <table>
                        <thead><tr><th>বিষয়</th><th>শতাংশ</th><th>গ্রেড</th><th>পয়েন্ট</th></tr></thead>
                        <tbody>{published.subjects.map((s) => (
                          <tr key={s.subjectId}><td>{s.subject}</td><td>{s.percent}%</td><td>{s.label}</td><td>{s.gradePoint ?? '—'}</td></tr>
                        ))}</tbody>
                      </table>
                    </div>
                  ) : null}
                  {preview ? (
                    <p role="status" className="wizard-info">
                      {preview.status === 'graded'
                        ? `খসড়া: ${preview.percent}% · ${preview.label} · ${preview.passing ? 'উত্তীর্ণ' : 'উত্তীর্ণ নয়'}`
                        : preview.status === 'incomplete'
                          ? 'নম্বর এখনো অসম্পূর্ণ।'
                          : 'ফল গণনার জন্য নীতি/তথ্য যাচাই করুন।'}
                    </p>
                  ) : null}
                </>
              ) : null}
            </>
          ) : subjectId ? (
            <p>এই বিষয়ের component assessment এখনো পাওয়া যায়নি।</p>
          ) : null}
        </>
      ) : null}
      {loadError ? <p role="alert">{loadError}</p> : null}
      <p role="status">{message}</p>
      {retry.current && !busy ? (
        <button type="button" onClick={() => void send(retry.current!.body)}>
          আগের অনুরোধ যাচাই
        </button>
      ) : null}
    </section>
  );
}
