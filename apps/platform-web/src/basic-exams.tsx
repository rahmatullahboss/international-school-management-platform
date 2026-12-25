import { readBasicJson } from './basic-json';
import { useEffect, useRef, useState, type ReactElement, type FormEvent } from 'react';
import { flushSync } from 'react-dom';
import { newOperatorIdempotencyKey } from './production-operator-command';
import { BasicExamGradePolicy } from './basic-exam-grade-policy';
import './basic-exams.css';
import {
  SchoolPrintHeader,
  brandStyle,
  usePrintBrand,
  type PrintBrand,
} from './basic-school-branding';
const endpoint = '/auth/v1/academics/exams';
type Action = 'create' | 'subject' | 'publish' | 'question-save' | 'question-finalize';
type Option = { id: string; name: string };
type Candidate = {
  studentId: string;
  studentNumber: string | null;
  name: string;
  roll: number | null;
};
type Subject = {
  id: string;
  courseId: string;
  name: string;
  teacherId: string;
  teacher: string;
  date: string;
  startsAt: string;
  endsAt: string;
  maxMarks: number;
  canWrite: boolean;
  questionVersion: number;
  questionFinal: boolean;
};
type ExamList = {
  ok: true;
  school: string;
  campus: string;
  date: string;
  canManage: boolean;
  canApprove: boolean;
  canWrite: boolean;
  sections: Option[];
  exams: {
    id: string;
    title: string;
    section: string;
    state: 'draft' | 'published';
    version: number;
  }[];
};
type ExamDetail = {
  ok: true;
  school: string;
  campus: string;
  examId: string;
  title: string;
  section: string;
  state: 'draft' | 'published';
  version: number;
  subjects: Subject[];
  courses: Option[];
  teachers: Option[];
  roster: Candidate[];
  candidates: Candidate[];
};
type Paper = {
  ok: true;
  subjectId: string;
  version: number;
  body: string;
  final: boolean;
  own: boolean;
};
type PrintMode = 'routine' | 'admit' | 'question';
const commands = {
  create: 'academics.exam.create',
  subject: 'academics.exam.subject',
  publish: 'academics.exam.publish',
  'question-save': 'academics.exam.question.save',
  'question-finalize': 'academics.exam.question.finalize',
} as const;
const errors: Record<string, string> = {
  'permission-denied': 'এই কাজের অনুমতি নেই।',
  'scope-not-found': 'নির্বাচিত তথ্য আপনার অনুমোদিত পরিসরে নেই।',
  'revision-conflict': 'তথ্য পরিবর্তিত হয়েছে। পুনরায় লোড করুন।',
  'schedule-conflict': 'অন্য বিষয়ের পরীক্ষার সঙ্গে সময় মিলে যাচ্ছে।',
  'question-exists': 'এই বিষয়ে প্রশ্ন তৈরি হয়েছে; রুটিন পরিবর্তন করা যাচ্ছে না।',
  incomplete: 'রুটিন বা অনুমোদনের জন্য প্রয়োজনীয় তথ্য অসম্পূর্ণ।',
  'independent-approval-required': 'অন্য অনুমোদিত ব্যক্তিকে দিয়ে চূড়ান্ত করুন।',
  conflict: 'একই তথ্য ইতিমধ্যে রয়েছে অথবা অনুরোধের সঙ্গে বিরোধ আছে।',
};
async function read<T>(params: Record<string, string>, signal: AbortSignal): Promise<T> {
  const response = await fetch(endpoint + '?' + new URLSearchParams(params).toString(), {
    credentials: 'include',
    cache: 'no-store',
    signal,
  });
  const v = await readBasicJson<T & { ok: boolean; reason?: string }>(response);
  if (!response.ok || !v.ok)
    throw new Error(errors[v.reason ?? ''] ?? 'পরীক্ষার তথ্য পাওয়া যায়নি।');
  return v;
}
export function ExamRoutine({ subjects }: { subjects: readonly Subject[] }): ReactElement {
  return (
    <table className="basic-exam-routine">
      <thead>
        <tr>
          <th>তারিখ</th>
          <th>বিষয়</th>
          <th>সময়</th>
          <th>পূর্ণমান</th>
        </tr>
      </thead>
      <tbody>
        {subjects.map((s) => (
          <tr key={s.id}>
            <td>{s.date}</td>
            <td>{s.name}</td>
            <td>
              {s.startsAt.slice(0, 5)}–{s.endsAt.slice(0, 5)}
            </td>
            <td>{s.maxMarks}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
export function AdmitCard({
  detail,
  candidate,
  brand,
}: {
  detail: ExamDetail;
  candidate: Candidate;
  brand?: PrintBrand | undefined;
}): ReactElement {
  return (
    <article className="basic-admit-card" style={brandStyle(brand)}>
      <header>
        <SchoolPrintHeader school={detail.school} campus={detail.campus} brand={brand} />
        <p>{detail.title}</p>
        <h3>প্রবেশপত্র</h3>
      </header>
      <dl>
        <div>
          <dt>নাম</dt>
          <dd>{candidate.name}</dd>
        </div>
        <div>
          <dt>শিক্ষার্থী নম্বর</dt>
          <dd>{candidate.studentNumber}</dd>
        </div>
        <div>
          <dt>শ্রেণি-শাখা</dt>
          <dd>{detail.section}</dd>
        </div>
        <div>
          <dt>রোল</dt>
          <dd>{candidate.roll}</dd>
        </div>
      </dl>
      <ExamRoutine subjects={detail.subjects} />
      <footer>পরীক্ষা নিয়ন্ত্রকের স্বাক্ষর: __________________</footer>
    </article>
  );
}
export function QuestionPaper({
  detail,
  subject,
  paper,
  brand,
}: {
  detail: ExamDetail;
  subject: Subject;
  paper: Paper;
  brand?: PrintBrand | undefined;
}): ReactElement | null {
  if (!paper.final || paper.subjectId !== subject.id || detail.state !== 'published') return null;
  return (
    <article className="basic-question-paper" style={brandStyle(brand)}>
      <header>
        <h2>{detail.school}</h2>
        <p>{detail.campus}</p>
        <h3>{detail.title}</h3>
        <p>
          {detail.section} · {subject.name}
        </p>
        <p>
          তারিখ: {subject.date} · সময়: {subject.startsAt.slice(0, 5)}–{subject.endsAt.slice(0, 5)} ·
          পূর্ণমান: {subject.maxMarks}
        </p>
      </header>
      <div className="basic-question-body">{paper.body}</div>
      <footer>অনুমোদিত সংস্করণ {paper.version}</footer>
    </article>
  );
}
export function BasicExams(): ReactElement {
  const { brand, error: brandError } = usePrintBrand();
  const [list, setList] = useState<ExamList>();
  const [examId, setExamId] = useState('');
  const [stage, setStage] = useState<'routine' | 'candidates' | 'questions'>('routine');
  const [detail, setDetail] = useState<ExamDetail>();
  const [subjectId, setSubjectId] = useState('');
  const [paper, setPaper] = useState<Paper>();
  const [body, setBody] = useState('');
  const [candidateIds, setCandidateIds] = useState<string[]>([]);
  const [printIds, setPrintIds] = useState<string[]>([]);
  const [printMode, setPrintMode] = useState<PrintMode>();
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const retry = useRef<{ action: Action; body: string; key: string } | undefined>(undefined);
  const subject = detail?.subjects.find((s) => s.id === subjectId);
  const dirty = paper !== undefined && body !== paper.body;
  const stages = [
    { key: 'routine', label: '১. বিষয় ও রুটিন', allowed: true },
    {
      key: 'candidates',
      label: '২. পরীক্ষার্থী ও প্রবেশপত্র',
      allowed: detail?.state === 'draft' ? list?.canApprove : list?.canManage || list?.canApprove,
    },
    { key: 'questions', label: '৩. প্রশ্নপত্র', allowed: list?.canApprove || list?.canWrite },
  ] as const;
  const visibleStage = stages.some((s) => s.key === stage && s.allowed) ? stage : 'routine';
  useEffect(() => {
    const ctrl = new AbortController();
    void read<ExamList>({ view: 'list' }, ctrl.signal)
      .then((v) => {
        if (!ctrl.signal.aborted) setList(v);
      })
      .catch((e: unknown) => {
        if (!ctrl.signal.aborted) setMessage(e instanceof Error ? e.message : 'তথ্য পাওয়া যায়নি।');
      });
    return () => ctrl.abort();
  }, [revision]);
  useEffect(() => {
    setDetail(undefined);
    setCandidateIds([]);
    setPrintIds([]);
    setPaper(undefined);
    setBody('');
    if (!examId) return;
    const ctrl = new AbortController();
    void read<ExamDetail>({ view: 'detail', examId }, ctrl.signal)
      .then((v) => {
        if (!ctrl.signal.aborted) {
          setDetail(v);
          setSubjectId((s) => (v.subjects.some((x) => x.id === s) ? s : ''));
        }
      })
      .catch((e: unknown) => {
        if (!ctrl.signal.aborted) setMessage(e instanceof Error ? e.message : 'তথ্য পাওয়া যায়নি।');
      });
    return () => ctrl.abort();
  }, [examId, revision]);
  useEffect(() => {
    setPaper(undefined);
    setBody('');
    if (!examId || !subjectId) return;
    const ctrl = new AbortController();
    void read<Paper>({ view: 'question', examId, subjectId }, ctrl.signal)
      .then((v) => {
        if (!ctrl.signal.aborted) {
          setPaper(v);
          setBody(v.body);
        }
      })
      .catch((e: unknown) => {
        if (!ctrl.signal.aborted) setMessage(e instanceof Error ? e.message : 'তথ্য পাওয়া যায়নি।');
      });
    return () => ctrl.abort();
  }, [examId, subjectId, revision]);
  async function execute(action: Action, request: string): Promise<void> {
    if (inFlight.current) return;
    if (retry.current && retry.current.body !== request) {
      setMessage('আগের অনিশ্চিত অনুরোধ আগে পুনরায় যাচাই করুন।');
      return;
    }
    const key = retry.current?.key ?? newOperatorIdempotencyKey(commands[action]);
    retry.current = { action, body: request, key };
    inFlight.current = true;
    setPending(true);
    setMessage('');
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'content-type': 'application/json', 'idempotency-key': key },
        body: request,
      });
      const value = await readBasicJson<{
        ok: boolean;
        reason?: string;
        examId?: string;
      }>(response);
      if (response.ok && value.ok) {
        retry.current = undefined;
        if (action === 'create' && value.examId) setExamId(value.examId);
        setRevision((x) => x + 1);
        setMessage(
          action === 'publish'
            ? 'রুটিন ও পরীক্ষার্থী অনুমোদিত হয়েছে।'
            : action === 'question-finalize'
              ? 'প্রশ্নপত্র চূড়ান্ত হয়েছে।'
              : 'সংরক্ষিত হয়েছে।',
        );
      } else {
        if (response.status >= 400 && response.status < 500) retry.current = undefined;
        setMessage(errors[value.reason ?? ''] ?? 'কাজ সম্পন্ন হয়নি। আবার চেষ্টা করুন।');
      }
    } catch {
      setMessage('সংযোগ বিচ্ছিন্ন। একই অনুরোধ পুনরায় যাচাই করুন।');
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }
  function send(action: Action, payload: Record<string, unknown>): void {
    void execute(action, JSON.stringify({ action, ...payload }));
  }
  function navigate(change: () => void): void {
    if (retry.current) {
      setMessage('আগের অনুরোধ পুনরায় যাচাই করুন।');
      return;
    }
    if (dirty && !window.confirm('প্রশ্নের অসংরক্ষিত পরিবর্তন বাদ দেবেন?')) return;
    setMessage('');
    change();
  }
  function createExam(e: FormEvent<HTMLFormElement>): void {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const title = f.get('title');
    send('create', {
      sectionId: f.get('sectionId'),
      title: typeof title === 'string' ? title.trim() : '',
    });
  }
  function addSubject(e: FormEvent<HTMLFormElement>): void {
    e.preventDefault();
    if (!detail) return;
    const f = new FormData(e.currentTarget);
    send('subject', {
      examId,
      version: detail.version,
      courseId: f.get('courseId'),
      teacherId: f.get('teacherId'),
      date: f.get('date'),
      startsAt: f.get('startsAt'),
      endsAt: f.get('endsAt'),
      maxMarks: Number(f.get('maxMarks')),
    });
  }
  function print(mode: PrintMode): void {
    if (!brand) {
      setMessage(brandError || 'স্কুলের প্রিন্ট সেটিংস লোড হচ্ছে।');
      return;
    }
    if (!detail || detail.state !== 'published' || pending) return;
    if (mode === 'admit' && printIds.length === 0) return;
    if (mode === 'question' && (!paper?.final || !subject || paper.subjectId !== subject.id))
      return;
    flushSync(() => setPrintMode(mode));
    try {
      window.print();
    } finally {
      setPrintMode(undefined);
    }
  }
  return (
    <section className="operator-register basic-exam-workspace" lang="bn" aria-label="পরীক্ষা">
      <div className="management-module-header">
        <div>
          <h2>পরীক্ষা, প্রবেশপত্র ও প্রশ্নপত্র</h2>
          <p className="management-module-subtitle">
            বিদ্যমান শ্রেণি, শিক্ষার্থী, বিষয় ও শিক্ষক বরাদ্দ থেকে পরিচালনা করুন।
          </p>
        </div>
      </div>
      {list?.canManage ? (
        <details>
          <summary>নতুন পরীক্ষা তৈরি</summary>
          <form onSubmit={createExam}>
            <label>
              শ্রেণি-শাখা
              <select name="sectionId" required>
                <option value="">নির্বাচন করুন</option>
                {list.sections.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              পরীক্ষার নাম
              <input name="title" maxLength={160} required />
            </label>
            <button disabled={pending || dirty}>পরীক্ষা তৈরি</button>
          </form>
        </details>
      ) : null}
      <div className="management-filter-toolbar">
        <label>
          পরীক্ষা
          <select
            value={examId}
            disabled={pending}
            onChange={(e) => {
              const v = e.target.value;
              navigate(() => {
                setSubjectId('');
                setStage('routine');
                setExamId(v);
              });
            }}
          >
            <option value="">নির্বাচন করুন</option>
            {list?.exams.map((e) => (
              <option key={e.id} value={e.id}>
                {e.title} · {e.section} · {e.state === 'published' ? 'অনুমোদিত' : 'খসড়া'}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          disabled={pending}
          onClick={() => navigate(() => setRevision((x) => x + 1))}
        >
          রিফ্রেশ
        </button>
      </div>
      {detail ? (
        <>
          <h3>
            {detail.title} · {detail.section}
          </h3>
          <p>
            {detail.state === 'published' ? 'অনুমোদিত' : 'খসড়া'} · সংস্করণ {detail.version}
          </p>
          {list?.canManage && detail.state === 'draft' ? (
            <BasicExamGradePolicy key={examId} examId={examId} />
          ) : null}
          <nav className="management-work-tabs" aria-label="পরীক্ষার ধাপ">
            {stages
              .filter((s) => s.allowed)
              .map((s) => (
                <button
                  key={s.key}
                  type="button"
                  aria-pressed={visibleStage === s.key}
                  disabled={pending}
                  onClick={() => setStage(s.key)}
                >
                  {s.label}
                </button>
              ))}
          </nav>
          <div className="management-work-panel" hidden={visibleStage !== 'routine'}>
            {list?.canManage && detail.state === 'draft' ? (
              <details>
                <summary>বিষয় ও রুটিন নির্ধারণ</summary>
                <form onSubmit={addSubject}>
                  <label>
                    বিষয়
                    <select name="courseId" required>
                      <option value="">নির্বাচন করুন</option>
                      {detail.courses.map((c) => (
                        <option value={c.id} key={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    বরাদ্দপ্রাপ্ত শিক্ষক
                    <select name="teacherId" required>
                      <option value="">নির্বাচন করুন</option>
                      {detail.teachers.map((t) => (
                        <option value={t.id} key={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    তারিখ
                    <input type="date" name="date" defaultValue={list.date} required />
                  </label>
                  <label>
                    শুরু
                    <input type="time" name="startsAt" required />
                  </label>
                  <label>
                    শেষ
                    <input type="time" name="endsAt" required />
                  </label>
                  <label>
                    পূর্ণমান
                    <input
                      type="number"
                      name="maxMarks"
                      min={1}
                      max={1000}
                      defaultValue={100}
                      required
                    />
                  </label>
                  <button disabled={pending || dirty}>বিষয় সংরক্ষণ</button>
                </form>
              </details>
            ) : null}
            <div className="operator-register__table">
              <ExamRoutine subjects={detail.subjects} />
            </div>
            {detail.state === 'published' && (list?.canManage || list?.canApprove) ? (
              <button type="button" disabled={pending} onClick={() => print('routine')}>
                রুটিন প্রিন্ট / PDF
              </button>
            ) : null}
          </div>
          <div className="management-work-panel" hidden={visibleStage !== 'candidates'}>
            {detail.state === 'draft' && list?.canApprove ? (
              <section>
                <h3>পরীক্ষার্থী অনুমোদন</h3>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() =>
                    setCandidateIds(
                      detail.roster
                        .filter((c) => c.studentNumber && c.name && c.roll !== null)
                        .map((c) => c.studentId),
                    )
                  }
                >
                  সম্পূর্ণ তথ্যসহ সবাই নির্বাচন
                </button>
                <div className="operator-register__table">
                  <table>
                    <thead>
                      <tr>
                        <th>নির্বাচন</th>
                        <th>রোল</th>
                        <th>নাম</th>
                        <th>আইডি</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.roster.map((c) => (
                        <tr key={c.studentId}>
                          <td>
                            <input
                              type="checkbox"
                              checked={candidateIds.includes(c.studentId)}
                              aria-label={c.name + ' নির্বাচন'}
                              disabled={pending || !c.studentNumber || !c.name || c.roll === null}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setCandidateIds((v) =>
                                  checked
                                    ? [...v, c.studentId]
                                    : v.filter((id) => id !== c.studentId),
                                );
                              }}
                            />
                          </td>
                          <td>{c.roll ?? '—'}</td>
                          <td>{c.name}</td>
                          <td>{c.studentNumber ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p>
                  নির্বাচিত {candidateIds.length} জন। প্রকাশের পর এই তালিকা ও রুটিন স্থির থাকবে।
                </p>
                <button
                  type="button"
                  disabled={
                    pending || dirty || candidateIds.length === 0 || detail.subjects.length === 0
                  }
                  onClick={() => {
                    if (window.confirm('এই পরীক্ষার্থী তালিকা ও রুটিন অনুমোদন করবেন?'))
                      send('publish', {
                        examId,
                        version: detail.version,
                        studentIds: candidateIds,
                      });
                  }}
                >
                  অনুমোদন ও রুটিন প্রকাশ
                </button>
              </section>
            ) : null}
            {detail.state === 'published' && (list?.canManage || list?.canApprove) ? (
              <section>
                <h3>অনুমোদিত প্রবেশপত্র</h3>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => setPrintIds(detail.candidates.map((c) => c.studentId))}
                >
                  সবাই নির্বাচন
                </button>
                <div className="operator-register__table">
                  <table>
                    <thead>
                      <tr>
                        <th>প্রিন্ট</th>
                        <th>রোল</th>
                        <th>নাম</th>
                        <th>আইডি</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.candidates.map((c) => (
                        <tr key={c.studentId}>
                          <td>
                            <input
                              type="checkbox"
                              checked={printIds.includes(c.studentId)}
                              aria-label={c.name + ' প্রবেশপত্র'}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setPrintIds((v) =>
                                  checked
                                    ? [...v, c.studentId]
                                    : v.filter((id) => id !== c.studentId),
                                );
                              }}
                            />
                          </td>
                          <td>{c.roll}</td>
                          <td>{c.name}</td>
                          <td>{c.studentNumber}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <button
                  type="button"
                  disabled={pending || printIds.length === 0}
                  onClick={() => print('admit')}
                >
                  নির্বাচিত প্রবেশপত্র প্রিন্ট / PDF ({printIds.length})
                </button>
              </section>
            ) : null}
          </div>
          <div className="management-work-panel" hidden={visibleStage !== 'questions'}>
            {list?.canApprove || list?.canWrite ? (
              <section className="basic-question-editor">
                <h3>প্রশ্নপত্র</h3>
                <label>
                  বিষয়
                  <select
                    value={subjectId}
                    disabled={pending}
                    onChange={(e) => {
                      const v = e.target.value;
                      navigate(() => setSubjectId(v));
                    }}
                  >
                    <option value="">নির্বাচন করুন</option>
                    {detail.subjects
                      .filter((s) => list.canApprove || s.canWrite)
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ·{' '}
                          {s.questionFinal ? 'চূড়ান্ত' : s.questionVersion ? 'খসড়া' : 'শুরু হয়নি'}
                        </option>
                      ))}
                  </select>
                </label>
                {paper && subject && paper.subjectId === subject.id ? (
                  <>
                    <p>
                      সংস্করণ {paper.version} · {paper.final ? 'চূড়ান্ত' : 'খসড়া'}
                    </p>
                    <label>
                      প্রশ্নের লেখা
                      <textarea
                        value={body}
                        onChange={(e) => setBody(e.target.value)}
                        rows={14}
                        maxLength={24000}
                        readOnly={paper.final || !subject.canWrite || pending}
                      />
                    </label>
                    {subject.canWrite && !paper.final ? (
                      <button
                        type="button"
                        disabled={pending || !dirty || !body.trim()}
                        onClick={() =>
                          send('question-save', { examId, subjectId, version: paper.version, body })
                        }
                      >
                        খসড়া সংরক্ষণ
                      </button>
                    ) : null}
                    {list.canApprove &&
                    !paper.own &&
                    !paper.final &&
                    paper.version > 0 &&
                    detail.state === 'published' ? (
                      <button
                        type="button"
                        disabled={pending || dirty}
                        onClick={() => {
                          if (
                            window.confirm('এই সংস্করণ চূড়ান্ত করবেন? এরপর পরিবর্তন করা যাবে না।')
                          )
                            send('question-finalize', {
                              examId,
                              subjectId,
                              version: paper.version,
                            });
                        }}
                      >
                        চূড়ান্ত অনুমোদন
                      </button>
                    ) : null}
                    {paper.final ? (
                      <button type="button" disabled={pending} onClick={() => print('question')}>
                        চূড়ান্ত প্রশ্নপত্র প্রিন্ট / PDF
                      </button>
                    ) : null}
                  </>
                ) : null}
              </section>
            ) : null}
          </div>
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
      {printMode && detail ? (
        <div className="basic-exam-print-sheet" data-mode={printMode} style={brandStyle(brand)}>
          {printMode === 'routine' ? (
            <article>
              <SchoolPrintHeader school={detail.school} campus={detail.campus} brand={brand} />
              <h3>
                {detail.title} — {detail.section}
              </h3>
              <p>অনুমোদিত পরীক্ষার রুটিন</p>
              <ExamRoutine subjects={detail.subjects} />
            </article>
          ) : printMode === 'admit' ? (
            detail.candidates
              .filter((c) => printIds.includes(c.studentId))
              .map((c) => (
                <AdmitCard key={c.studentId} detail={detail} candidate={c} brand={brand} />
              ))
          ) : paper && subject ? (
            <QuestionPaper detail={detail} subject={subject} paper={paper} brand={brand} />
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
