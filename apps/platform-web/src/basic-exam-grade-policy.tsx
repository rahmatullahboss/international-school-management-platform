import { useEffect, useRef, useState, type ReactElement } from 'react';
import { readBasicJson } from './basic-json';

type Choice = {
  id: string;
  code: string;
  name: string;
  version: number;
  mode: 'numeric' | 'qualitative';
};
type Readback = {
  ok: boolean;
  reason?: string;
  examId: string;
  examState: 'draft' | 'published';
  prepared: boolean;
  version: number;
  policyId: string | null;
  mode: 'planning-only';
  available: Choice[];
};
const endpoint = '/auth/v1/academics/exam-grade-policy';
const feedback: Record<string, string> = {
  'revision-conflict': 'পরীক্ষা বা নীতির নির্বাচন ইতোমধ্যে বদলেছে। রিফ্রেশ করে দেখুন।',
  'permission-denied': 'এই পরীক্ষার নীতি নির্বাচন করার অনুমতি নেই।',
  'scope-not-found': 'পরীক্ষা বা নীতি এই প্রতিষ্ঠানে পাওয়া যায়নি।',
  invalid: 'পরীক্ষা ও নীতির নির্বাচন যাচাই করুন।',
  conflict: 'একই অনুরোধের সঙ্গে ভিন্ন পরিবর্তন পাওয়া গেছে।',
};
export function BasicExamGradePolicy({ examId }: { examId: string }): ReactElement {
  const [readback, setReadback] = useState<Readback>();
  const [choice, setChoice] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const retry = useRef<{ body: string; key: string } | undefined>(undefined);
  useEffect(() => {
    const controller = new AbortController();
    setReadback(undefined);
    setChoice('');
    setLoading(true);
    setError('');
    void (async () => {
      try {
        const response = await fetch(endpoint + '?' + new URLSearchParams({ examId }).toString(), {
          credentials: 'include',
          cache: 'no-store',
          signal: controller.signal,
        });
        const result = await readBasicJson<Readback>(response);
        if (
          !response.ok ||
          !result.ok ||
          result.mode !== 'planning-only' ||
          !Array.isArray(result.available) ||
          !Number.isSafeInteger(result.version)
        )
          throw Error(feedback[result.reason ?? ''] ?? 'পরীক্ষার গ্রেডিং নীতি পাওয়া যায়নি।');
        if (!controller.signal.aborted) {
          setReadback(result);
          setChoice(result.policyId ?? '');
        }
      } catch (e) {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'লোড হয়নি।');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [examId, revision]);

  async function save() {
    if (
      !readback ||
      readback.examState !== 'draft' ||
      readback.prepared ||
      !choice ||
      loading ||
      saving
    )
      return;
    if (
      !window.confirm(
        'এই পরীক্ষার খসড়ায় grading policy বেছে রাখবেন? এটি এখনো নম্বর গণনা, GPA বা মার্কশিটে প্রয়োগ হবে না।',
      )
    )
      return;
    const body = JSON.stringify({
      action: 'select',
      examId,
      policyId: choice,
      expectedVersion: readback.version,
    });
    if (retry.current && retry.current.body !== body) {
      setError('আগের অনিশ্চিত অনুরোধ যাচাই করতে রিফ্রেশ করুন।');
      return;
    }
    const key = retry.current?.key ?? 'school-exam-grade:' + crypto.randomUUID();
    retry.current = { body, key };
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'content-type': 'application/json', 'idempotency-key': key },
        body,
      });
      const result = await readBasicJson<{ ok: boolean; reason?: string }>(response);
      if (!response.ok || !result.ok) {
        if (response.status >= 400 && response.status < 500) retry.current = undefined;
        throw Error(feedback[result.reason ?? ''] ?? 'খসড়ার নীতি নির্বাচন সংরক্ষণ হয়নি।');
      }
      retry.current = undefined;
      setNotice('খসড়ায় নীতি নির্বাচন সংরক্ষিত। প্রকৃত নম্বর ও GPA গণনা এখনো চালু হয়নি।');
      setRevision((v) => v + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'সংরক্ষণ হয়নি।');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-label="পরীক্ষার গ্রেডিং নীতি পরিকল্পনা" className="wizard-info">
      <h4>গ্রেডিং নীতি (খসড়া পরিকল্পনা)</h4>
      <p>
        প্রকাশিত প্রতিষ্ঠানের নীতির সংস্করণ বেছে রাখতে পারবেন।{' '}
        <strong>এই নির্বাচন এখনো পরীক্ষা, নম্বর, GPA বা মার্কশিটের হিসাব পরিবর্তন করবে না।</strong>
      </p>
      {loading ? <p role="status">নীতি লোড হচ্ছে…</p> : null}
      {readback ? (
        <>
          <p>
            নির্বাচনের সংস্করণ: {readback.version} ·{' '}
            {readback.examState === 'draft' ? 'পরীক্ষার খসড়া' : 'অনুমোদিত পরীক্ষা'}
          </p>
          {readback.examState === 'draft' && !readback.prepared ? (
            <>
              <label>
                প্রকাশিত grading policy
                <select
                  aria-label="পরীক্ষার গ্রেডিং নীতি"
                  value={choice}
                  disabled={saving}
                  onChange={(event) => {
                    setChoice(event.target.value);
                    setNotice('');
                  }}
                >
                  <option value="">নীতি নির্বাচন করুন</option>
                  {readback.available.map((policy) => (
                    <option key={policy.id} value={policy.id}>
                      {policy.name} · v{policy.version} ·{' '}
                      {policy.mode === 'numeric' ? 'GPA' : 'গুণগত'}
                    </option>
                  ))}
                </select>
              </label>
              {readback.available.length === 0 ? (
                <p>প্রথমে School Settings-এ একটি grading policy প্রকাশ করুন।</p>
              ) : null}
              <button
                type="button"
                disabled={saving || !choice || loading}
                onClick={() => void save()}
              >
                {saving ? 'সংরক্ষণ হচ্ছে…' : 'পরীক্ষার খসড়ায় নীতি বেছে রাখুন'}
              </button>
            </>
          ) : (
            <p>এই পরীক্ষা এখন পরিবর্তনযোগ্য নয়। বিদ্যমান হিসাব আগের নিয়মেই রয়েছে।</p>
          )}
        </>
      ) : null}
      {notice ? <p role="status">{notice}</p> : null}
      {error ? <p role="alert">{error}</p> : null}
    </section>
  );
}
