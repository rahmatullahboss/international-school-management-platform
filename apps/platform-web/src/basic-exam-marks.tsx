import { readBasicJson } from './basic-json';
import { ReportCsv } from './basic-report-csv';
import { scopedBasicReportName } from './basic-report-name';
import { BasicComponentMarks, type ComponentExamMode } from './basic-component-marks';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { SchoolPrintHeader, usePrintBrand, type PrintBrand } from './basic-school-branding';
import './basic-exam-marks.css';
const endpoint = '/auth/v1/academics/marks';
const examsEndpoint = '/auth/v1/academics/exams';
type Row = {
  studentId: string;
  name: string;
  roll: number;
  number: string;
  score: number | null;
  state: 'scored' | 'missing' | null;
  resultVersion?: number | null;
};
type Subject = {
  id: string;
  name: string;
  maxMarks: number;
  version: number;
  canWrite: boolean;
  rows: Row[];
};
type Detail = {
  ok: true;
  examId: string;
  title: string;
  section: string;
  prepared: boolean;
  version: number;
  final: boolean;
  canApprove: boolean;
  subjects: Subject[];
  corrections?: {
    id: string;
    subjectId: string;
    studentId: string;
    student: string;
    subject: string;
    state: string;
    score: number | null;
    reason: string;
    status: string;
    own: boolean;
  }[];
};
type Listing = {
  ok: true;
  canApprove: boolean;
  exams: { id: string; title: string; section: string; prepared: boolean }[];
};
type AuthorizedExamListing = {
  ok: true;
  canManage: boolean;
  exams: { id: string; title: string; section: string; state: string }[];
};
type AuthorizedExamDetail = {
  ok: true;
  examId: string;
  state: string;
  subjects: { id: string; name: string; canWrite: boolean }[];
};
type SubjectOption = { id: string; name: string; canWrite: boolean };
export function ExamMarksheet({
  detail,
  student,
  brand,
}: {
  detail: Detail;
  student: string;
  brand: PrintBrand;
}): ReactElement | null {
  const candidate = detail?.subjects[0]?.rows.find((r) => r.studentId === student);
  const resultRows =
    detail?.subjects.map((s) => ({
      name: s.name,
      max: s.maxMarks,
      row: s.rows.find((r) => r.studentId === student),
    })) ?? [];
  const complete = resultRows.every((r) => r.row?.state === 'scored');
  const max = resultRows.reduce((a, r) => a + r.max, 0);
  const total = resultRows.reduce((a, r) => a + (r.row?.score ?? 0), 0);

  if (!candidate || !detail.final || !detail.canApprove || !resultRows.length) return null;
  return (
    <section className="basic-marksheet" data-ready="yes">
      <SchoolPrintHeader school={brand.school} campus={brand.campus} brand={brand} />
      <h3>মার্কশিট — {detail.title}</h3>
      <p>পরীক্ষার রেকর্ড সংস্করণ: {detail.version}</p>
      <p>
        {detail.section} · {candidate.name} · রোল {candidate.roll} · {candidate.number}
      </p>
      <table>
        <thead>
          <tr>
            <th>বিষয়</th>
            <th>পূর্ণমান</th>
            <th>প্রাপ্ত নম্বর</th>
          </tr>
        </thead>
        <tbody>
          {resultRows.map((r) => (
            <tr key={r.name}>
              <td>{r.name}</td>
              <td>{r.max}</td>
              <td>{r.row?.state === 'missing' ? 'অনুপস্থিত' : (r.row?.score ?? '—')}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        {complete
          ? 'মোট: ' +
            total.toFixed(2) +
            ' / ' +
            max +
            ' · ' +
            ((100 * total) / max).toFixed(2) +
            '%'
          : 'অনুপস্থিত বিষয় রয়েছে; মোট ও শতাংশ প্রদর্শিত হয়নি।'}
      </p>
      <p>অনুমোদিত স্বাক্ষর: __________________</p>
      <button type="button" onClick={() => window.print()}>
        মার্কশিট প্রিন্ট
      </button>
    </section>
  );
}
export function BasicExamMarks(): ReactElement {
  const [list, setList] = useState<Listing>();
  const [exam, setExam] = useState('');
  const [detail, setDetail] = useState<Detail>();
  const [componentSubjects, setComponentSubjects] = useState<SubjectOption[]>();
  const [examMode, setExamMode] = useState<'idle' | 'loading' | 'legacy' | 'component' | 'error'>(
    'idle',
  );
  const [componentMode, setComponentMode] = useState<ComponentExamMode>();
  const [subject, setSubject] = useState('');
  const [student, setStudent] = useState('');
  const [correction, setCorrection] = useState<Row>();
  const [decision, setDecision] = useState<string>();
  const [values, setValues] = useState<Record<string, string>>({});
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const retry = useRef<{ body: string; key: string } | undefined>(undefined);
  const running = useRef(false);
  const { brand, error: brandError } = usePrintBrand();
  useEffect(() => {
    const c = new AbortController();
    setList(undefined);
    void (async () => {
      const options: RequestInit = { credentials: 'include', cache: 'no-store', signal: c.signal };
      const response = await fetch(endpoint, options);
      const data = await readBasicJson<Listing & { reason?: string }>(response);
      if (response.ok && data.ok && Array.isArray(data.exams)) {
        if (!c.signal.aborted) setList(data);
        return;
      }
      // The legacy raw-marks reader requires AAL2; its denial must not hide
      // exams that an original native Owner can approve in the S05 component path.
      // Fall back only to the separately authorized exam-management reader.
      if (response.status !== 403 || data.reason !== 'permission-denied') throw Error();
      const fallback = await fetch(examsEndpoint, options);
      const published = await readBasicJson<AuthorizedExamListing>(fallback);
      if (
        !fallback.ok ||
        !published.ok ||
        !published.canManage ||
        !Array.isArray(published.exams) ||
        !published.exams.every(
          (exam) =>
            typeof exam.id === 'string' &&
            typeof exam.title === 'string' &&
            typeof exam.section === 'string' &&
            typeof exam.state === 'string',
        )
      )
        throw Error();
      if (!c.signal.aborted)
        setList({
          ok: true,
          // The component endpoint, never this fallback, decides canApprove.
          canApprove: false,
          exams: published.exams
            .filter((exam) => exam.state === 'published')
            .map((exam) => ({
              id: exam.id,
              title: exam.title,
              section: exam.section,
              prepared: false,
            })),
        });
    })().catch(() => {
      if (!c.signal.aborted) setMessage('পরীক্ষার তালিকা পাওয়া যায়নি।');
    });
    return () => c.abort();
  }, [revision]);
  useEffect(() => {
    setDetail(undefined);
    setComponentSubjects(undefined);
    setValues({});
    if (!exam) return;
    const c = new AbortController();
    void (async () => {
      const options: RequestInit = { credentials: 'include', cache: 'no-store', signal: c.signal };
      const response = await fetch(
        endpoint + '?' + new URLSearchParams({ examId: exam }).toString(),
        options,
      );
      const data = await readBasicJson<Detail & { reason?: string }>(response);
      if (response.ok && data.ok && Array.isArray(data.subjects)) {
        if (!c.signal.aborted) {
          setDetail(data);
          setComponentSubjects(
            data.subjects.map(({ id, name, canWrite }) => ({ id, name, canWrite })),
          );
        }
        return;
      }
      if (response.status !== 403 || data.reason !== 'permission-denied') throw Error();
      // This fallback only supplies the authorized subject choices. A legacy
      // marks response is still mandatory for the legacy UI; component mode
      // and every approval command remain protected by the component API.
      const fallback = await fetch(
        examsEndpoint + '?' + new URLSearchParams({ view: 'detail', examId: exam }).toString(),
        options,
      );
      const detailResponse = await readBasicJson<AuthorizedExamDetail>(fallback);
      if (
        !fallback.ok ||
        !detailResponse.ok ||
        detailResponse.examId !== exam ||
        detailResponse.state !== 'published' ||
        !Array.isArray(detailResponse.subjects) ||
        !detailResponse.subjects.every(
          (subject) =>
            typeof subject.id === 'string' &&
            typeof subject.name === 'string' &&
            typeof subject.canWrite === 'boolean',
        )
      )
        throw Error();
      if (!c.signal.aborted)
        setComponentSubjects(
          detailResponse.subjects.map(({ id, name, canWrite }) => ({ id, name, canWrite })),
        );
    })().catch(() => {
      if (!c.signal.aborted) setMessage('নম্বরের তথ্য পাওয়া যায়নি।');
    });
    return () => c.abort();
  }, [exam, revision]);
  useEffect(() => {
    setComponentMode(undefined);
    setExamMode(exam ? 'loading' : 'idle');
    if (!exam) return;
    const controller = new AbortController();
    void fetch(
      '/auth/v1/academics/component-marks?' + new URLSearchParams({ examId: exam }).toString(),
      {
        credentials: 'include',
        cache: 'no-store',
        signal: controller.signal,
      },
    )
      .then(async (response) => {
        const result = await readBasicJson<ComponentExamMode>(response);
        if (!response.ok || !result.ok || !['legacy', 'component'].includes(result.mode))
          throw Error('Exam marks mode unavailable');
        if (!controller.signal.aborted) {
          setComponentMode(result);
          setExamMode(result.mode);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setExamMode('error');
      });
    return () => controller.abort();
  }, [exam, revision]);
  const current = detail?.subjects.find((s) => s.id === subject);
  useEffect(() => {
    setValues(
      Object.fromEntries(
        (current?.rows ?? []).map((r) => [
          r.studentId,
          r.state === 'missing' ? 'absent' : r.score === null ? '' : String(r.score),
        ]),
      ),
    );
  }, [current]);
  async function send(body: string) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    const key = retry.current?.key ?? 'marks:' + crypto.randomUUID();
    retry.current = { body, key };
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
        retry.current = undefined;
        setRevision((x) => x + 1);
        setCorrection(undefined);
        setDecision(undefined);
        setMessage('সংরক্ষণ সফল।');
      } else {
        if (r.status >= 400 && r.status < 500) retry.current = undefined;
        setMessage(
          v.reason === 'incomplete'
            ? 'সকল বিষয়ে সকল পরীক্ষার্থীর নম্বর বা অনুপস্থিতি চিহ্নিত করুন।'
            : v.reason === 'revision-conflict'
              ? 'তথ্য পরিবর্তিত হয়েছে। রিফ্রেশ করুন।'
              : 'অনুরোধ সম্পন্ন হয়নি। অনুমতি ও নম্বর যাচাই করুন।',
        );
      }
    } catch {
      setMessage('আগের অনুরোধ পুনরায় যাচাই করুন।');
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  const act = (payload: object) => {
    if (!retry.current) void send(JSON.stringify(payload));
  };
  function save() {
    if (!current || !detail || detail.final) return;
    const lines = current.rows.flatMap((r) => {
      const v = values[r.studentId] ?? '';
      return v === ''
        ? []
        : [
            {
              studentId: r.studentId,
              state: v === 'absent' ? 'absent' : 'scored',
              score: v === 'absent' ? null : v,
            },
          ];
    });
    if (
      !lines.length ||
      lines.some(
        (l) =>
          l.score !== null &&
          (!/^\d{1,4}(\.\d{1,2})?$/.test(l.score) || Number(l.score) > current.maxMarks),
      )
    ) {
      setMessage('সঠিক নম্বর লিখুন।');
      return;
    }
    act({ action: 'save', examId: exam, subjectId: current.id, version: current.version, lines });
  }
  const candidate = detail?.subjects[0]?.rows.find((r) => r.studentId === student);
  const invalidIds = new Set(
    current?.rows
      .filter((r) => {
        const value = values[r.studentId] ?? '';
        return (
          value !== '' &&
          value !== 'absent' &&
          (!/^\d{1,4}(?:\.\d{1,2})?$/.test(value) || Number(value) > current.maxMarks)
        );
      })
      .map((r) => r.studentId) ?? [],
  );
  const completedCount =
    current?.rows.filter((r) =>
      detail?.final || !current.canWrite ? r.state !== null : (values[r.studentId] ?? '') !== '',
    ).length ?? 0;
  return (
    <section className="operator-register basic-exam-marks">
      <div className="management-module-header">
        <div>
          <h2>পরীক্ষার নম্বর ও মার্কশিট</h2>
          <p className="management-module-subtitle">
            নম্বর না দেওয়া ও অনুপস্থিতি আলাদা। অনুমোদিত চূড়ান্ত ফলের পর মার্কশিট প্রিন্ট করুন।
          </p>
        </div>
        <button
          type="button"
          className="management-module-refresh"
          disabled={busy || !!retry.current}
          onClick={() => setRevision((x) => x + 1)}
        >
          রিফ্রেশ
        </button>
      </div>
      <label>
        পরীক্ষা
        <select
          value={exam}
          disabled={busy || !!retry.current}
          onChange={(e) => {
            setExam(e.target.value);
            setSubject('');
            setStudent('');
            setCorrection(undefined);
            setDecision(undefined);
          }}
        >
          <option value="">নির্বাচন করুন</option>
          {list?.exams.map((e) => (
            <option key={e.id} value={e.id}>
              {e.title} · {e.section}
            </option>
          ))}
        </select>
      </label>
      {exam && examMode === 'loading' ? (
        <p role="status">পরীক্ষার নম্বরের ধরন যাচাই হচ্ছে…</p>
      ) : null}
      {exam && examMode === 'error' ? (
        <p role="alert">
          পরীক্ষার নম্বরের ধরন যাচাই করা যায়নি; কোনো পরিবর্তন করা যাবে না। রিফ্রেশ করুন।
        </p>
      ) : null}
      {examMode === 'component' && componentMode && componentSubjects ? (
        <BasicComponentMarks
          key={exam}
          examId={exam}
          initial={componentMode}
          brand={brand}
          subjects={componentSubjects}
        />
      ) : null}
      {examMode === 'legacy' && detail ? (
        <>
          <h3>
            {detail.title} · {detail.section}
          </h3>
          {!detail.prepared && detail.canApprove ? (
            <button
              disabled={busy || !!retry.current}
              onClick={() => act({ action: 'prepare', examId: exam })}
            >
              নম্বর এন্ট্রি প্রস্তুত করুন
            </button>
          ) : null}
          {detail.final && detail.corrections?.length ? (
            <section>
              <h3>ফলাফল সংশোধন</h3>
              <table>
                <thead>
                  <tr>
                    <th>শিক্ষার্থী</th>
                    <th>বিষয়</th>
                    <th>প্রস্তাবিত ফল</th>
                    <th>কারণ</th>
                    <th>অবস্থা</th>
                    <th>সিদ্ধান্ত</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.corrections.map((c) => (
                    <tr key={c.id}>
                      <td>{c.student}</td>
                      <td>{c.subject}</td>
                      <td>{c.state === 'missing' ? 'অনুপস্থিত' : c.score}</td>
                      <td>{c.reason}</td>
                      <td>{c.status}</td>
                      <td>
                        {detail.canApprove && !c.own && c.status === 'pending' ? (
                          <button
                            type="button"
                            disabled={busy || !!retry.current}
                            onClick={() => setDecision(c.id)}
                          >
                            পর্যালোচনা
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ) : null}
          {detail.final && decision ? (
            <form
              key={decision}
              onSubmit={(e) => {
                e.preventDefault();
                const v = Object.fromEntries(new FormData(e.currentTarget));
                act({ action: 'correct-decide', examId: exam, requestId: decision, ...v });
              }}
            >
              <fieldset disabled={busy || !!retry.current}>
                <legend>ফলাফল সংশোধনের সিদ্ধান্ত</legend>
                <label>
                  সিদ্ধান্ত
                  <select name="decision">
                    <option value="approved">অনুমোদন</option>
                    <option value="rejected">প্রত্যাখ্যান</option>
                  </select>
                </label>
                <label>
                  কারণ
                  <input name="reason" required minLength={8} maxLength={500} />
                </label>
                <button type="submit">সিদ্ধান্ত সংরক্ষণ</button>
                <button type="button" onClick={() => setDecision(undefined)}>
                  বন্ধ করুন
                </button>
              </fieldset>
            </form>
          ) : null}
          {detail.final && current && correction ? (
            <form
              key={correction.studentId}
              onSubmit={(e) => {
                e.preventDefault();
                const v = Object.fromEntries(new FormData(e.currentTarget));
                const absent = v.state === 'absent';
                const score = absent ? null : typeof v.score === 'string' ? v.score : '';
                if (
                  !absent &&
                  (!/^\d{1,4}(\.\d{1,2})?$/.test(score ?? '') || Number(score) > current.maxMarks)
                ) {
                  setMessage('সঠিক নম্বর লিখুন।');
                  return;
                }
                act({
                  action: 'correct-request',
                  examId: exam,
                  subjectId: current.id,
                  studentId: correction.studentId,
                  version: correction.resultVersion,
                  state: v.state,
                  score,
                  reason: v.reason,
                });
              }}
            >
              <fieldset disabled={busy || !!retry.current}>
                <legend>
                  {correction.name} · {current.name} সংশোধন
                </legend>
                <label>
                  অবস্থা
                  <select
                    name="state"
                    defaultValue={correction.state === 'missing' ? 'absent' : 'scored'}
                  >
                    <option value="scored">নম্বর</option>
                    <option value="absent">অনুপস্থিত</option>
                  </select>
                </label>
                <label>
                  নতুন নম্বর
                  <input name="score" inputMode="decimal" defaultValue={correction.score ?? ''} />
                </label>
                <label>
                  কারণ
                  <input name="reason" required minLength={8} maxLength={500} />
                </label>
                <button type="submit">অনুমোদনের জন্য পাঠান</button>
                <button type="button" onClick={() => setCorrection(undefined)}>
                  বন্ধ করুন
                </button>
              </fieldset>
            </form>
          ) : null}
          {detail.prepared ? (
            <>
              <label>
                বিষয়
                <select
                  value={subject}
                  disabled={busy || !!retry.current}
                  onChange={(e) => {
                    setSubject(e.target.value);
                    setCorrection(undefined);
                  }}
                >
                  <option value="">নির্বাচন করুন</option>
                  {detail.subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} · {s.maxMarks}
                    </option>
                  ))}
                </select>
              </label>
              {current ? (
                <>
                  {detail.final ? (
                    <ReportCsv
                      name={scopedBasicReportName(
                        'exam-marks',
                        [detail.examId, current.id],
                        detail.version,
                      )}
                      rows={[
                        [
                          'Exam',
                          'Section',
                          'Subject',
                          'Student number',
                          'Name',
                          'Roll',
                          'Maximum',
                          'State',
                          'Score',
                        ],
                        ...current.rows.map((r) => [
                          detail.title,
                          detail.section,
                          current.name,
                          r.number,
                          r.name,
                          r.roll,
                          current.maxMarks,
                          r.state,
                          r.score,
                        ]),
                      ]}
                    />
                  ) : null}
                  <p className="management-marks-progress" role="status" aria-live="polite">
                    মোট {current.rows.length} ·{' '}
                    {detail.final || !current.canWrite ? 'সংরক্ষিত' : 'পূরণ হয়েছে'} {completedCount}{' '}
                    · বাকি {current.rows.length - completedCount}
                    {invalidIds.size > 0 ? ' · ভুল নম্বর ' + invalidIds.size : ''}
                  </p>
                  <div className="operator-register__table marks-entry-roster">
                    <table>
                      <thead>
                        <tr>
                          <th>রোল</th>
                          <th>নাম</th>
                          <th>নম্বর (পূর্ণমান {current.maxMarks})</th>
                        </tr>
                      </thead>
                      <tbody>
                        {current.rows.map((r) => (
                          <tr key={r.studentId}>
                            <td data-field="রোল">{r.roll}</td>
                            <td data-field="শিক্ষার্থী">{r.name}</td>
                            <td data-field="নম্বর">
                              {current.canWrite && !detail.final ? (
                                <>
                                  <input
                                    aria-label={r.name + ' নম্বর'}
                                    data-mark-input="true"
                                    aria-invalid={invalidIds.has(r.studentId)}
                                    onKeyDown={(e) => {
                                      if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                                      e.preventDefault();
                                      const inputs = Array.from(
                                        e.currentTarget
                                          .closest('table')
                                          ?.querySelectorAll<HTMLInputElement>(
                                            'input[data-mark-input]:not(:disabled)',
                                          ) ?? [],
                                      );
                                      const index = inputs.indexOf(e.currentTarget);
                                      inputs[index + 1]?.focus();
                                    }}
                                    inputMode="decimal"
                                    value={
                                      values[r.studentId] === 'absent'
                                        ? ''
                                        : (values[r.studentId] ?? '')
                                    }
                                    disabled={
                                      busy || !!retry.current || values[r.studentId] === 'absent'
                                    }
                                    onChange={(e) =>
                                      setValues((v) => ({ ...v, [r.studentId]: e.target.value }))
                                    }
                                  />
                                  {invalidIds.has(r.studentId) ? (
                                    <span className="marks-invalid-hint" role="alert">
                                      ০ থেকে {current.maxMarks} পর্যন্ত নম্বর লিখুন।
                                    </span>
                                  ) : null}
                                  <label>
                                    <input
                                      type="checkbox"
                                      checked={values[r.studentId] === 'absent'}
                                      disabled={busy || !!retry.current}
                                      onChange={(e) =>
                                        setValues((v) => ({
                                          ...v,
                                          [r.studentId]: e.target.checked ? 'absent' : '',
                                        }))
                                      }
                                    />
                                    অনুপস্থিত
                                  </label>
                                </>
                              ) : r.state === 'missing' ? (
                                'অনুপস্থিত'
                              ) : (
                                (r.score ?? 'বাকি')
                              )}
                              {detail.final &&
                              current.canWrite &&
                              r.resultVersion &&
                              !detail.corrections?.some(
                                (c) =>
                                  c.subjectId === current.id &&
                                  c.studentId === r.studentId &&
                                  c.status === 'pending',
                              ) ? (
                                <button
                                  type="button"
                                  disabled={busy || !!retry.current}
                                  onClick={() => setCorrection(r)}
                                >
                                  সংশোধন অনুরোধ
                                </button>
                              ) : null}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {current.canWrite && !detail.final ? (
                    <button
                      className="marks-save-action"
                      type="button"
                      disabled={
                        busy || !!retry.current || completedCount === 0 || invalidIds.size > 0
                      }
                      onClick={save}
                    >
                      নম্বর সংরক্ষণ
                    </button>
                  ) : null}
                </>
              ) : null}
              {detail.canApprove && !detail.final ? (
                <button
                  type="button"
                  disabled={busy || !!retry.current}
                  onClick={() => {
                    if (
                      window.confirm(
                        'সমস্ত নম্বর যাচাই করে চূড়ান্ত করবেন? এরপর নম্বর পরিবর্তন বন্ধ থাকবে।',
                      )
                    )
                      act({ action: 'finalize', examId: exam, version: detail.version });
                  }}
                >
                  ফল চূড়ান্ত করুন
                </button>
              ) : null}
              {detail.final && detail.canApprove ? (
                <>
                  <label>
                    মার্কশিট শিক্ষার্থী
                    <select value={student} onChange={(e) => setStudent(e.target.value)}>
                      <option value="">নির্বাচন করুন</option>
                      {detail.subjects[0]?.rows.map((r) => (
                        <option key={r.studentId} value={r.studentId}>
                          {r.roll} · {r.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  {candidate && brand ? (
                    <ExamMarksheet detail={detail} student={student} brand={brand} />
                  ) : null}
                </>
              ) : null}
            </>
          ) : null}
        </>
      ) : null}
      <p role="status">{message || brandError}</p>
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
