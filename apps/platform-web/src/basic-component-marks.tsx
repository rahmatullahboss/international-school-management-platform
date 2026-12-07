import { useEffect, useRef, useState, type ReactElement } from 'react';
import { readBasicJson } from './basic-json';
import { ComponentReportCard, type PublishedResult } from './basic-component-report-card';
import type { PrintBrand } from './basic-school-branding';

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
type CorrectionSource = {
  ok: true;
  examId: string;
  subjectId: string;
  studentId: string;
  code: string;
  releaseHash: string;
  expectedSourceHash: string;
  sourceRevision: number;
  expectedVersion: number;
  state: 'scored' | 'late' | 'missing';
  score: number | null;
  maxMarks: number;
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
type CorrectionReview = {
  ok: true;
  examId: string;
  reviewOnly: true;
  totalCount: number;
  hasMore: boolean;
  requests: Array<{
    requestId: string;
    studentId: string;
    student: string;
    subjectId: string;
    subject: string;
    code: string;
    releaseHash: string;
    previousState: string;
    previousScore: number | null;
    requestedState: string;
    requestedScore: number | null;
    reason: string;
    requestedAt: string;
    status: 'pending';
  }>;
};
type ReleasePlan = {
  ok: true;
  evidenceHash: string;
  evidence: {
    subjects: Array<{ subjectId: string; studentId: string; grade: { passing: boolean } }>;
    students: Array<{ studentId: string; gpa: { status: string; gpa?: number } }>;
  };
};
const errors: Record<string, string> = {
  incomplete: 'সব নম্বর বা GPA নীতির তথ্য সম্পূর্ণ হয়নি।',
  'independent-approval-required': 'নিজের এন্ট্রি করা নম্বর নিজে অনুমোদন করা যাবে না।',
  'not-ready': 'পরীক্ষা এখনো ফল প্রকাশের জন্য প্রস্তুত নয়।',
  'not-released': 'ফলাফল এখনো প্রকাশ হয়নি।',
  'pending-correction': 'এই নম্বরের সংশোধনের আবেদন ইতোমধ্যে জমা আছে।',
  'no-change': 'মূল নম্বর এবং সংশোধিত নম্বর একই।',
  'already-revised':
    'এই বিষয়ের সংশোধিত ফল ইতিমধ্যে প্রকাশিত। নতুন সংশোধনের জন্য পরবর্তী source-version প্রক্রিয়া প্রয়োজন।',
  'permission-denied': 'এই কাজ করার অনুমতি নেই।',
  'revision-conflict': 'এদিকে তথ্য বদলে গেছে বা ফল চূড়ান্ত হয়েছে। রিফ্রেশ করুন।',
  'scope-not-found': 'এই বিষয়ে বা পরীক্ষার্থীর তথ্য পাওয়া যায়নি।',
  'not-configured': 'এই পরীক্ষার জন্য গ্রেডিং নীতি নির্বাচন করা হয়নি।',
  'invalid-policy': 'নীতির component ও weight যাচাই করুন।',
  'invalid-score': 'সংশোধনের নম্বর বা অনুপস্থিতির তথ্য যাচাই করুন।',
  'invalid-allocation': 'GPA নির্ধারণের Subject Allocation অসম্পূর্ণ বা অসংগত।',
  'allocation-not-configured': 'এই পরীক্ষার GPA-এর Subject Allocation নির্ধারণ করা হয়নি।',
  invalid: 'সকল নম্বর ও পরীক্ষার্থীর তথ্য যাচাই করুন।',
  conflict: 'আগের অনুরোধের সঙ্গে ভিন্ন তথ্য পাওয়া গেছে।',
};
const scorePattern = /^\d{1,8}(?:\.\d{1,2})?$/u;

export function BasicComponentMarks({
  examId,
  initial,
  subjects,
  brand,
}: {
  examId: string;
  initial: ComponentExamMode;
  subjects: SubjectOption[];
  brand?: PrintBrand | undefined;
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
  const [correctionStudent, setCorrectionStudent] = useState('');
  const [correctionSource, setCorrectionSource] = useState<CorrectionSource>();
  const [correctionScore, setCorrectionScore] = useState('');
  const [correctionAbsent, setCorrectionAbsent] = useState(false);
  const [correctionReason, setCorrectionReason] = useState('');
  const [correctionReview, setCorrectionReview] = useState<CorrectionReview>();
  const [correctionDecisionNotes, setCorrectionDecisionNotes] = useState<Record<string, string>>(
    {},
  );
  useEffect(() => {
    setReleasePlan(undefined);
    setPublished(undefined);
    setCorrectionReview(undefined);
    setCorrectionDecisionNotes({});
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
    setCorrectionStudent('');
    setCorrectionSource(undefined);
    setCorrectionScore('');
    setCorrectionAbsent(false);
    setCorrectionReason('');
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
      const result = await readBasicJson<{
        ok: boolean;
        reason?: string;
        snapshotPublished?: boolean;
      }>(response);
      if (!response.ok || !result.ok) {
        if (response.status >= 400 && response.status < 500) retry.current = undefined;
        throw Error(errors[result.reason ?? ''] ?? 'অনুরোধ সম্পন্ন হয়নি।');
      }
      retry.current = undefined;
      setRevision((v) => v + 1);
      setReleasePlan(undefined);
      if ((JSON.parse(body) as { action?: string }).action === 'correct-decide') {
        setCorrectionReview(undefined);
        setCorrectionDecisionNotes({});
        setMessage(
          (JSON.parse(body) as { decision?: string }).decision === 'approved'
            ? 'সংশোধিত ফল নতুন immutable snapshot-এ প্রকাশ করা হয়েছে। মূল ফল অপরিবর্তিত আছে।'
            : 'সংশোধনের আবেদন প্রত্যাখ্যান করা হয়েছে। প্রকাশিত ফল অপরিবর্তিত আছে।',
        );
      } else if ((JSON.parse(body) as { action?: string }).action === 'correct-request') {
        setCorrectionSource(undefined);
        setCorrectionStudent('');
        setCorrectionReason('');
        setMessage('সংশোধনের আবেদন জমা হয়েছে। প্রকাশিত ফল অপরিবর্তিত রয়েছে।');
      } else if (result.snapshotPublished === true) {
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
      const response = await fetch(
        endpoint + '?' + new URLSearchParams({ examId, view: 'release-plan' }).toString(),
        {
          credentials: 'include',
          cache: 'no-store',
        },
      );
      const body = await readBasicJson<ReleasePlan & { reason?: string }>(response);
      if (
        !response.ok ||
        !body.ok ||
        !/^[0-9a-f]{64}$/u.test(body.evidenceHash) ||
        !Array.isArray(body.evidence?.students) ||
        !Array.isArray(body.evidence?.subjects)
      )
        throw Error(errors[body.reason ?? ''] ?? 'ফল প্রকাশের প্রস্তুতি যাচাই করা যায়নি।');
      setReleasePlan(body);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'প্রস্তুতি যাচাই ব্যর্থ।');
    } finally {
      setBusy(false);
    }
  }
  async function loadCorrectionReview() {
    if (!mode.final || !mode.canApprove || busy || retry.current) return;
    setBusy(true);
    setCorrectionReview(undefined);
    setMessage('');
    try {
      const response = await fetch(
        endpoint +
          '?' +
          new URLSearchParams({
            examId,
            view: 'corrections',
          }).toString(),
        { credentials: 'include', cache: 'no-store' },
      );
      const body = await readBasicJson<CorrectionReview>(response);
      if (
        !response.ok ||
        !body.ok ||
        body.examId !== examId ||
        body.reviewOnly !== true ||
        !Array.isArray(body.requests) ||
        !Number.isSafeInteger(body.totalCount) ||
        body.totalCount < body.requests.length ||
        typeof body.hasMore !== 'boolean' ||
        !body.requests.every((entry) => entry.status === 'pending')
      )
        throw Error('সংশোধনের আবেদন তালিকা যাচাই করা যায়নি।');
      setCorrectionReview(body);
    } catch {
      setMessage('সংশোধনের আবেদন তালিকা পাওয়া যায়নি।');
    } finally {
      setBusy(false);
    }
  }
  function decideCorrection(
    request: CorrectionReview['requests'][number],
    decision: 'approved' | 'rejected',
  ) {
    if (!mode.final || !mode.canApprove || busy || retry.current) return;
    const note = (correctionDecisionNotes[request.requestId] ?? '').trim();
    if (note.length < 8 || note.length > 500 || !/^[0-9a-f]{64}$/u.test(request.releaseHash)) {
      setMessage('সিদ্ধান্তের কারণ কমপক্ষে আট অক্ষরে লিখুন।');
      return;
    }
    const prompt =
      decision === 'approved'
        ? 'স্বাধীনভাবে নম্বর যাচাই করেছেন? নতুন সংশোধিত GPA প্রকাশ করা হবে; মূল ফল অপরিবর্তিত থাকবে।'
        : 'সংশোধনের আবেদন প্রত্যাখ্যান করবেন?';
    if (!window.confirm(prompt)) return;
    void send(
      JSON.stringify({
        action: 'correct-decide',
        examId,
        requestId: request.requestId,
        decision,
        note,
        expectedReleaseHash: request.releaseHash,
      }),
    );
  }
  function finalize() {
    if (!releasePlan || !mode.canApprove || mode.final || busy || retry.current) return;
    if (
      !window.confirm(
        'যাচাই করা ফল চূড়ান্তভাবে প্রকাশ করবেন? এরপর সাধারণ নম্বর এন্ট্রি বন্ধ থাকবে।',
      )
    )
      return;
    void send(
      JSON.stringify({ action: 'finalize', examId, evidenceHash: releasePlan.evidenceHash }),
    );
  }
  async function readPublished(studentId: string) {
    setPublished(undefined);
    setPreview(undefined);
    setPreviewStudent(studentId);
    if (!studentId || !mode.canApprove || !mode.final) return;
    setBusy(true);
    try {
      const response = await fetch(
        endpoint +
          '?' +
          new URLSearchParams({ examId, studentId, view: 'published-result' }).toString(),
        {
          credentials: 'include',
          cache: 'no-store',
        },
      );
      const body = await readBasicJson<PublishedResult>(response);
      if (
        !response.ok ||
        !body.ok ||
        body.snapshotPublished !== true ||
        body.examId !== examId ||
        body.studentId !== studentId ||
        !Array.isArray(body.subjects) ||
        !body.subjects.length ||
        !body.subjects.every((s) => Array.isArray(s.components) && s.components.length > 0)
      )
        throw Error('প্রকাশিত ফলাফল পাওয়া যায়নি।');
      setPublished(body);
    } catch {
      setMessage('প্রকাশিত ফলাফল যাচাই করা যায়নি।');
    } finally {
      setBusy(false);
    }
  }
  async function readCorrectionSource(studentId: string) {
    setCorrectionStudent(studentId);
    setCorrectionSource(undefined);
    setCorrectionScore('');
    setCorrectionAbsent(false);
    setCorrectionReason('');
    if (!studentId || !component || !subjectId || !mode.final || !currentSubject?.canWrite) return;
    setBusy(true);
    try {
      const response = await fetch(
        endpoint +
          '?' +
          new URLSearchParams({
            examId,
            subjectId,
            studentId,
            code: component.code,
            view: 'correction-source',
          }).toString(),
        { credentials: 'include', cache: 'no-store' },
      );
      const source = await readBasicJson<CorrectionSource>(response);
      if (
        !response.ok ||
        !source.ok ||
        source.examId !== examId ||
        source.subjectId !== subjectId ||
        source.studentId !== studentId ||
        source.code !== component.code ||
        !/^[0-9a-f]{64}$/u.test(source.releaseHash) ||
        !/^[0-9a-f]{64}$/u.test(source.expectedSourceHash) ||
        !Number.isSafeInteger(source.sourceRevision) ||
        source.sourceRevision < 0 ||
        !Number.isSafeInteger(source.expectedVersion) ||
        source.expectedVersion < 1 ||
        typeof source.maxMarks !== 'number' ||
        source.maxMarks <= 0
      )
        throw Error('সংশোধনের মূল রেকর্ড পাওয়া যায়নি।');
      setCorrectionSource(source);
      setCorrectionScore(source.score === null ? '' : String(source.score));
      setCorrectionAbsent(source.state === 'missing');
    } catch {
      setMessage('প্রকাশিত নম্বরের বর্তমান উৎস যাচাই করা যায়নি। রিফ্রেশ করে আবার চেষ্টা করুন।');
    } finally {
      setBusy(false);
    }
  }
  function requestCorrection() {
    if (!correctionSource || busy || retry.current || !mode.final || !currentSubject?.canWrite)
      return;
    const reason = correctionReason.trim();
    const score = correctionScore.trim();
    if (
      reason.length < 8 ||
      reason.length > 500 ||
      (!correctionAbsent &&
        (!scorePattern.test(score) || Number(score) > correctionSource.maxMarks))
    ) {
      setMessage('নতুন নম্বর ও কমপক্ষে আট অক্ষরের সংশোধনের কারণ প্রয়োজন।');
      return;
    }
    if (!window.confirm('মূল প্রকাশিত ফল পরিবর্তন না করে সংশোধনের আবেদন জমা দেবেন?')) return;
    void send(
      JSON.stringify({
        action: 'correct-request',
        examId,
        subjectId: correctionSource.subjectId,
        studentId: correctionSource.studentId,
        code: correctionSource.code,
        state: correctionAbsent ? 'absent' : 'scored',
        score: correctionAbsent ? null : Number(score),
        reason,
        expectedVersion: correctionSource.expectedVersion,
        releaseHash: correctionSource.releaseHash,
        expectedSourceHash: correctionSource.expectedSourceHash,
      }),
    );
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
    if (!component || !currentSubject?.canWrite || mode.final || detail?.final || busy || loadError)
      return;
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
        <strong>
          {' '}
          {mode.final
            ? 'পরীক্ষার নম্বর চূড়ান্ত করা হয়েছে।'
            : 'নিচের ফল শুধুই খসড়া preview—চূড়ান্ত GPA বা মার্কশিট নয়।'}
        </strong>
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
          <button
            type="button"
            disabled={busy || !!retry.current}
            onClick={() => void readReleasePlan()}
          >
            ফল প্রকাশের প্রস্তুতি যাচাই
          </button>
          {releasePlan ? (
            <>
              <p>
                পরীক্ষার্থী {releasePlan.evidence.students.length} · বিষয়ভিত্তিক ফল{' '}
                {releasePlan.evidence.subjects.length} · অনুত্তীর্ণ বিষয়ফল{' '}
                {releasePlan.evidence.subjects.filter((s) => !s.grade.passing).length}
              </p>
              <button type="button" disabled={busy || !!retry.current} onClick={finalize}>
                চূড়ান্ত ফল প্রকাশ
              </button>
            </>
          ) : null}
        </div>
      ) : null}
      {mode.prepared && mode.final && mode.canApprove ? (
        <section className="wizard-info" aria-label="সংশোধনের অপেক্ষমাণ আবেদন">
          <h4>সংশোধনের আবেদন — পর্যালোচনা</h4>
          <p>
            সিদ্ধান্তের আগে মূল ও প্রস্তাবিত নম্বর যাচাই করুন। অনুমোদন হলে নতুন immutable snapshot ও
            GPA প্রকাশ হবে; পুরোনো ফল অপরিবর্তিত থাকবে।
          </p>
          <button
            type="button"
            disabled={busy || !!retry.current}
            onClick={() => void loadCorrectionReview()}
          >
            অপেক্ষমাণ আবেদন দেখুন
          </button>
          {correctionReview?.hasMore ? (
            <p role="status">
              মোট {correctionReview.totalCount} আবেদন আছে; সাম্প্রতিক ৫০টি দেখানো হচ্ছে। সম্পূর্ণ
              তালিকার জন্য পরবর্তী রিভিউ প্রয়োজন।
            </p>
          ) : null}
          {correctionReview ? (
            correctionReview.requests.length ? (
              <div className="operator-register__table">
                <table>
                  <thead>
                    <tr>
                      <th>শিক্ষার্থী ও বিষয়</th>
                      <th>মূল নম্বর</th>
                      <th>আবেদিত নম্বর</th>
                      <th>আবেদনের কারণ</th>
                      <th>স্বাধীন সিদ্ধান্ত</th>
                    </tr>
                  </thead>
                  <tbody>
                    {correctionReview.requests.map((request) => (
                      <tr key={request.requestId}>
                        <td>
                          {request.student} · {request.subject} · {request.code}
                        </td>
                        <td>
                          {request.previousState === 'missing'
                            ? 'অনুপস্থিত'
                            : (request.previousScore ?? '—')}
                        </td>
                        <td>
                          {request.requestedState === 'missing'
                            ? 'অনুপস্থিত'
                            : (request.requestedScore ?? '—')}
                        </td>
                        <td>{request.reason}</td>
                        <td>
                          <label>
                            সিদ্ধান্তের কারণ
                            <textarea
                              aria-label={request.student + ' · সিদ্ধান্তের কারণ'}
                              maxLength={500}
                              rows={2}
                              disabled={busy || !!retry.current}
                              value={correctionDecisionNotes[request.requestId] ?? ''}
                              onChange={(e) =>
                                setCorrectionDecisionNotes((notes) => ({
                                  ...notes,
                                  [request.requestId]: e.target.value,
                                }))
                              }
                            />
                          </label>
                          <button
                            type="button"
                            disabled={
                              busy ||
                              !!retry.current ||
                              (correctionDecisionNotes[request.requestId] ?? '').trim().length <
                                8 ||
                              !/^[0-9a-f]{64}$/u.test(request.releaseHash)
                            }
                            onClick={() => decideCorrection(request, 'approved')}
                          >
                            সংশোধন অনুমোদন ও নতুন ফল প্রকাশ
                          </button>
                          <button
                            type="button"
                            disabled={
                              busy ||
                              !!retry.current ||
                              (correctionDecisionNotes[request.requestId] ?? '').trim().length <
                                8 ||
                              !/^[0-9a-f]{64}$/u.test(request.releaseHash)
                            }
                            onClick={() => decideCorrection(request, 'rejected')}
                          >
                            আবেদন প্রত্যাখ্যান
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p>কোনো অপেক্ষমাণ আবেদন নেই।</p>
            )
          ) : null}
        </section>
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
                  {mode.final && currentSubject?.canWrite ? (
                    <fieldset className="wizard-info" aria-label="প্রকাশিত নম্বর সংশোধনের আবেদন">
                      <legend>প্রকাশিত নম্বর সংশোধনের আবেদন</legend>
                      <p>আবেদন করলে মূল ফল, GPA ও রিপোর্ট কার্ড অপরিবর্তিত থাকবে।</p>
                      <label>
                        শিক্ষার্থী
                        <select
                          value={correctionStudent}
                          disabled={busy || !!retry.current}
                          onChange={(e) => void readCorrectionSource(e.target.value)}
                        >
                          <option value="">নির্বাচন করুন</option>
                          {component.rows.map((r) => (
                            <option key={r.studentId} value={r.studentId}>
                              {r.roll} · {r.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      {correctionSource ? (
                        <>
                          <p>
                            বর্তমান প্রকাশিত নম্বর:{' '}
                            {correctionSource.state === 'missing'
                              ? 'অনুপস্থিত'
                              : (correctionSource.score ?? '—')}{' '}
                            / {correctionSource.maxMarks}{' '}
                             {correctionSource.sourceRevision > 0
                               ? ` · সংশোধন সংস্করণ ${correctionSource.sourceRevision}`
                               : ' · মূল প্রকাশনা'}
                          </p>
                          <label>
                            নতুন নম্বর
                            <input
                              aria-label="সংশোধিত নম্বর"
                              inputMode="decimal"
                              disabled={busy || !!retry.current || correctionAbsent}
                              value={correctionAbsent ? '' : correctionScore}
                              onChange={(e) => setCorrectionScore(e.target.value)}
                            />
                          </label>
                          <label>
                            <input
                              type="checkbox"
                              checked={correctionAbsent}
                              disabled={busy || !!retry.current}
                              onChange={(e) => setCorrectionAbsent(e.target.checked)}
                            />
                            সংশোধিত অবস্থায় অনুপস্থিত
                          </label>
                          <label>
                            সংশোধনের কারণ
                            <textarea
                              rows={3}
                              maxLength={500}
                              value={correctionReason}
                              disabled={busy || !!retry.current}
                              onChange={(e) => setCorrectionReason(e.target.value)}
                            />
                          </label>
                          <button
                            type="button"
                            onClick={requestCorrection}
                            disabled={
                              busy ||
                              !!retry.current ||
                              !!loadError ||
                              correctionReason.trim().length < 8 ||
                              (!correctionAbsent &&
                                (!scorePattern.test(correctionScore.trim()) ||
                                  Number(correctionScore) > correctionSource.maxMarks))
                            }
                          >
                            সংশোধনের আবেদন জমা দিন
                          </button>
                        </>
                      ) : null}
                    </fieldset>
                  ) : null}
                  <label>
                    {mode.final && mode.canApprove
                      ? 'প্রকাশিত ফলাফল দেখুন'
                      : 'খসড়া ফলাফল পরীক্ষা করুন'}
                    <select
                      aria-label={
                        mode.final && mode.canApprove
                          ? 'প্রকাশিত ফলাফলের শিক্ষার্থী'
                          : 'খসড়া ফলাফলের শিক্ষার্থী'
                      }
                      value={previewStudent}
                      disabled={busy}
                      onChange={(e) =>
                        void (mode.final && mode.canApprove
                          ? readPublished(e.target.value)
                          : readPreview(e.target.value))
                      }
                    >
                      <option value="">শিক্ষার্থী নির্বাচন করুন</option>
                      {component.rows.map((row) => (
                        <option key={row.studentId} value={row.studentId}>
                          {row.roll} · {row.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  {published && mode.canApprove && mode.final ? (
                    <ComponentReportCard result={published} brand={brand} />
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
