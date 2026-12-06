import { useEffect, useState, type ReactElement } from 'react';
import type { Setup } from './basic-school-setup';
import { readBasicJson } from './basic-json';
import { readWizardSetup } from './school-wizard-data';
import type { SubjectRequirement } from './school-grade-subject-policy';

type Course = { id: string; name: string; requirement: SubjectRequirement | null };
type Readback = {
  ok: boolean;
  reason?: string;
  mode: 'legacy-curriculum' | 'allocated';
  programId: string;
  gradeId: string;
  version: number;
  courses: Course[];
};
const endpoint = '/auth/v1/school/grade-subjects';
const requirements: { id: SubjectRequirement; label: string }[] = [
  { id: 'required', label: 'আবশ্যিক' },
  { id: 'optional', label: 'ঐচ্ছিক' },
  { id: 'fourth', label: 'চতুর্থ বিষয়' },
  { id: 'elective', label: 'নির্বাচনী' },
];
const messages: Record<string, string> = {
  'revision-conflict': 'অন্য ব্যবহারকারী বিষয় বরাদ্দ পরিবর্তন করেছেন। আবার লোড করে যাচাই করুন।',
  'permission-denied': 'এই সেটিংস পরিবর্তনের অনুমতি নেই।',
  'tenant-admin-required': 'একাধিক ক্যাম্পাসের যৌথ বিষয়নীতি কেন্দ্রীয় প্রশাসক নির্ধারণ করবেন।',
  'scope-not-found': 'শ্রেণি বা বিষয় এই পাঠ্যক্রমে পাওয়া যায়নি। রিফ্রেশ করুন।',
  conflict: 'একই অনুরোধের সঙ্গে অন্য পরিবর্তন মিলেছে।',
  invalid: 'শ্রেণি, বিষয় ও ধরন যাচাই করুন।',
};
export function SchoolGradeSubjectSettings({ initial }: { initial: Setup }): ReactElement {
  const [setup, setSetup] = useState(initial);
  const [programId, setProgramId] = useState(initial.programs[0]?.id ?? '');
  const program = setup.programs.find((item) => item.id === programId);
  const [gradeId, setGradeId] = useState(initial.programs[0]?.grades[0]?.id ?? '');
  const [courses, setCourses] = useState<Course[]>([]);
  const [chosen, setChosen] = useState<Record<string, SubjectRequirement>>({});
  const [version, setVersion] = useState(0);
  const [mode, setMode] = useState<Readback['mode']>();
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!setup.canSetup || !setup.singleCampus || !programId || !gradeId) return;
    const controller = new AbortController();
    setLoading(true);
    setCourses([]);
    setMode(undefined);
    void (async () => {
      try {
        const params = new URLSearchParams({ programId, gradeId });
        const response = await fetch(endpoint + '?' + params.toString(), {
          credentials: 'include',
          cache: 'no-store',
          signal: controller.signal,
        });
        const result = await readBasicJson<Readback>(response);
        if (
          !response.ok ||
          !result.ok ||
          !Array.isArray(result.courses) ||
          !Number.isSafeInteger(result.version)
        )
          throw Error(messages[result.reason ?? ''] ?? 'শ্রেণির বিষয় তালিকা লোড হয়নি।');
        if (!controller.signal.aborted) {
          setCourses(result.courses);
          setVersion(result.version);
          setMode(result.mode);
          const selected: Record<string, SubjectRequirement> = {};
          for (const course of result.courses)
            if (course.requirement) selected[course.id] = course.requirement;
          setChosen(selected);
        }
      } catch (e) {
        if (!controller.signal.aborted)
          setError(e instanceof Error ? e.message : 'তথ্য পাওয়া যায়নি।');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [setup.canSetup, setup.singleCampus, programId, gradeId, revision]);

  async function refreshSetup() {
    setError('');
    setNotice('');
    try {
      const current = await readWizardSetup();
      if (!current.canSetup || !current.singleCampus)
        throw Error('অনুমোদিত স্কুল সেটআপ পাওয়া যায়নি।');
      setSetup(current);
      const nextProgram = current.programs.some((item) => item.id === programId)
        ? programId
        : (current.programs[0]?.id ?? '');
      setProgramId(nextProgram);
      setGradeId(current.programs.find((item) => item.id === nextProgram)?.grades[0]?.id ?? '');
      setRevision((v) => v + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'সেটআপ রিফ্রেশ হয়নি।');
    }
  }
  async function save() {
    if (loading || saving || !mode) return;
    const assignments = Object.entries(chosen).map(([courseId, requirement]) => ({
      courseId,
      requirement,
    }));
    if (!assignments.length) {
      setError('অন্তত একটি বিষয় নির্বাচন করুন। কোনো policy ছাড়াই পুরোনো ব্যবস্থা চালু থাকবে।');
      return;
    }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': 'school-grade-course:' + crypto.randomUUID(),
        },
        body: JSON.stringify({
          action: 'set',
          programId,
          gradeId,
          expectedVersion: version,
          assignments,
        }),
      });
      const result = await readBasicJson<{ ok: boolean; reason?: string }>(response);
      if (!response.ok || !result.ok) {
        if (result.reason === 'revision-conflict') setRevision((v) => v + 1);
        throw Error(messages[result.reason ?? ''] ?? 'বিষয় বরাদ্দ সংরক্ষণ হয়নি।');
      }
      setNotice('শ্রেণির বিষয়নীতি সংরক্ষিত হয়েছে। নতুন রুটিন ও পরীক্ষায় এই বিষয়গুলো ব্যবহার হবে।');
      setRevision((v) => v + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'সংরক্ষণ ব্যর্থ হয়েছে।');
    } finally {
      setSaving(false);
    }
  }
  return (
    <section aria-label="শ্রেণিভিত্তিক বিষয় বরাদ্দ" className="school-wizard">
      <header className="wizard-header">
        <div>
          <p className="wizard-eyebrow">S04 · Academic Settings</p>
          <h2>শ্রেণিভিত্তিক বিষয় বরাদ্দ</h2>
          <p>প্রত্যেক শ্রেণির জন্য আলাদা বিষয় বেছে নিন। বিদ্যমান প্রকাশিত ফলাফল বদলাবে না।</p>
        </div>
        <button type="button" onClick={() => void refreshSetup()} disabled={saving}>
          তালিকা রিফ্রেশ
        </button>
      </header>
      {!setup.canSetup || !setup.singleCampus ? (
        <p role="alert">এই প্রতিষ্ঠানের যৌথ বিষয়নীতি পরিবর্তনের অনুমতি নেই।</p>
      ) : (
        <>
          <div className="wizard-fields">
            <label>
              প্রোগ্রাম / শিক্ষাধারা
              <select
                value={programId}
                onChange={(e) => {
                  const id = e.target.value;
                  setProgramId(id);
                  setGradeId(setup.programs.find((item) => item.id === id)?.grades[0]?.id ?? '');
                  setNotice('');
                }}
              >
                <option value="">প্রোগ্রাম নির্বাচন করুন</option>
                {setup.programs.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} · {setup.curricula.find((c) => c.id === item.curriculumId)?.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              শ্রেণি / জামাত
              <select
                value={gradeId}
                onChange={(e) => {
                  setGradeId(e.target.value);
                  setNotice('');
                }}
              >
                <option value="">শ্রেণি নির্বাচন করুন</option>
                {(program?.grades ?? []).map((grade) => (
                  <option key={grade.id} value={grade.id}>
                    {grade.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {loading ? <p role="status">বিষয় লোড হচ্ছে…</p> : null}
          {mode ? (
            <>
              {mode === 'legacy-curriculum' ? (
                <p className="wizard-info">
                  এই শ্রেণিতে এখনো নির্দিষ্ট বিষয়নীতি নেই। বর্তমানে পাঠ্যক্রমের সব বিষয় রুটিন ও
                  পরীক্ষায় ব্যবহার করা যায়। নতুন নীতি চালু করতে প্রয়োজনীয় বিষয় নির্বাচন করুন।
                </p>
              ) : (
                <p className="wizard-info">সংরক্ষিত নীতি · Version {version}</p>
              )}
              <div className="wizard-fields">
                {courses.map((course) => (
                  <div key={course.id} className="wizard-info">
                    <label className="wizard-choice">
                      <input
                        type="checkbox"
                        checked={Boolean(chosen[course.id])}
                        onChange={(e) =>
                          setChosen((prev) => {
                            const next = { ...prev };
                            if (e.target.checked) next[course.id] = 'required';
                            else delete next[course.id];
                            return next;
                          })
                        }
                      />
                      <span>{course.name}</span>
                    </label>
                    {chosen[course.id] ? (
                      <label>
                        বিষয়ের ধরন
                        <select
                          aria-label={course.name + ' বিষয়ের ধরন'}
                          value={chosen[course.id]}
                          onChange={(e) =>
                            setChosen((prev) => ({
                              ...prev,
                              [course.id]: e.target.value as SubjectRequirement,
                            }))
                          }
                        >
                          {requirements.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : null}
                  </div>
                ))}
              </div>
              {courses.length === 0 ? <p>এই পাঠ্যক্রমে বিষয় নেই। আগে বিষয় যোগ করুন।</p> : null}
              <button
                className="wizard-primary"
                type="button"
                disabled={
                  saving || loading || courses.length === 0 || Object.keys(chosen).length === 0
                }
                onClick={() => void save()}
              >
                {saving ? 'সংরক্ষণ হচ্ছে…' : 'বিষয় বরাদ্দ সংরক্ষণ'}
              </button>
            </>
          ) : null}
          {notice ? <p role="status">{notice}</p> : null}
          {error ? (
            <p role="alert" className="wizard-error">
              {error}
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
