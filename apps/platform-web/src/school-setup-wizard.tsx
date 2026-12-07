import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { BasicSchoolSetup, type Setup, type Action } from './basic-school-setup';
import { BasicSchoolBranding } from './basic-school-branding';
import { BasicFinanceSetup } from './basic-finance-setup';
import { SchoolGradeSubjectSettings } from './school-grade-subject-settings';
import { SchoolGradingPolicySettings } from './school-grading-policy-settings';
import { SchoolCalendarPreview } from './school-calendar-preview';
import { SchoolHifzMilestonePreview } from './school-hifz-milestone-preview';
import { SchoolBoardingCapacityPreview } from './school-boarding-capacity-preview';
import { SchoolYearSectionRollover } from './school-year-section-rollover-panel';
import { schoolSetupDefaults, subjectPresets } from './school-setup-defaults';
import { addInstitutionTrack } from './school-institution-tracks';
import {
  allSubjectChoices,
  extraSubjectGroups,
  institutionPresets,
  subjectKey,
} from './school-wizard-presets';
import {
  addWizardGrades,
  addWizardSubjects,
  createWizardSections,
  defaultGradeChoices,
  earlyGrades,
  regularGrades,
  gradeKey,
  sortedGradeNames,
  firstWizardStep,
  maxWizardTerms,
  onlyId,
  termPlanMatches,
  readWizardSetup,
  termRanges,
  wizardReadiness,
  wizardStages,
  writeWizardSetup,
} from './school-wizard-data';
import './school-setup-wizard.css';

function SelectField({
  label,
  items,
  value,
  change,
}: {
  label: string;
  items: readonly { id: string; name: string }[];
  value: string;
  change: (value: string) => void;
}) {
  return (
    <label>
      {label}
      <select value={value} onChange={(e) => change(e.target.value)}>
        <option value="">নির্বাচন করুন</option>
        {items.map((x) => (
          <option key={x.id} value={x.id}>
            {x.name}
          </option>
        ))}
      </select>
    </label>
  );
}
const toggle = (items: string[], value: string) =>
  items.includes(value) ? items.filter((v) => v !== value) : [...items, value];
function Choices({
  items,
  selected,
  change,
}: {
  items: readonly { id: string; name: string }[];
  selected: string[];
  change: (ids: string[]) => void;
}) {
  return (
    <div className="wizard-choices">
      {items.map((x) => (
        <label key={x.id} className="wizard-choice">
          <input
            type="checkbox"
            checked={selected.includes(x.id)}
            onChange={() => change(toggle(selected, x.id))}
          />
          <span>{x.name}</span>
        </label>
      ))}
    </div>
  );
}
function WizardBody({
  initial,
  canFinance,
  onAdvanced,
  onSubjectSettings,
}: {
  initial: Setup;
  canFinance: boolean;
  onAdvanced: () => void;
  onSubjectSettings: () => void;
}): ReactElement {
  const [data, setData] = useState(initial);
  const [step, setStep] = useState(() => firstWizardStep(initial));
  const [school, setSchool] = useState(initial.school);
  const [campus, setCampus] = useState(initial.campus);
  const [start, setStart] = useState(initial.date.slice(0, 4) + '-01-01');
  const [end, setEnd] = useState(initial.date.slice(0, 4) + '-12-31');
  const [termCount, setTermCount] = useState(() =>
    Math.max(1, initial.terms.filter((t) => t.yearId === onlyId(initial.years)).length),
  );
  const [newAcademicYear, setNewAcademicYear] = useState(false);
  const [yearId, setYearId] = useState(onlyId(initial.years));
  const [termId, setTermId] = useState(onlyId(initial.terms));
  const [curriculumId, setCurriculumId] = useState(onlyId(initial.curricula));
  const [trackPreset, setTrackPreset] = useState('');
  const [trackName, setTrackName] = useState('');
  const [programId, setProgramId] = useState(onlyId(initial.programs));
  const [gradeNames, setGradeNames] = useState(
    initial.programs.length === 1
      ? (initial.programs[0]?.grades.map((g) => g.name) ?? [])
      : regularGrades.slice(0, 10),
  );
  const [customGrade, setCustomGrade] = useState('');
  const [addedGradeNames, setAddedGradeNames] = useState<string[]>([]);
  const [returnToSections, setReturnToSections] = useState(false);
  const [subjectCodes, setSubjectCodes] = useState<string[]>(subjectPresets.map((s) => s.code));
  const [customSubject, setCustomSubject] = useState('');
  const [customSubjects, setCustomSubjects] = useState<string[]>([]);
  const [sectionMode, setSectionMode] = useState<'standard' | 'custom'>('standard');
  const [sectionNames, setSectionNames] = useState('');
  const [sectionGroup, setSectionGroup] = useState('');
  const [sectionShift, setSectionShift] = useState('');
  const customSectionLabels = sectionNames
    .split(/[,，\n]+/u)
    .map((x) => x.trim())
    .filter(Boolean);
  const [rosterCourse, setRosterCourse] = useState('');
  const [sectionCount, setSectionCount] = useState(1);
  const [capacity, setCapacity] = useState(40);
  const [policy, setPolicy] = useState(onlyId(initial.policies));
  const [teacher, setTeacher] = useState('');
  const [teacherSection, setTeacherSection] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const running = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => () => running.current?.abort(), []);
  const ready = wizardReadiness(data);
  const chosenYear = newAcademicYear
    ? undefined
    : (data.years.find((x) => x.id === yearId) ??
      (data.years.length === 1 ? data.years[0] : undefined));
  const terms = data.terms.filter(
    (x) => !newAcademicYear && (!chosenYear || x.yearId === chosenYear.id),
  );
  const proposedTerms = (() => {
    try {
      return termRanges(chosenYear?.startsOn ?? start, chosenYear?.endsOn ?? end, termCount);
    } catch {
      return [];
    }
  })();
  const calendarMismatch = Boolean(chosenYear && !termPlanMatches(terms, proposedTerms));
  const chosenTerm =
    terms.find((x) => x.id === termId) ?? (terms.length === 1 ? terms[0] : undefined);
  const chosenCurriculum =
    data.curricula.find((x) => x.id === curriculumId) ??
    (data.curricula.length === 1 ? data.curricula[0] : undefined);
  const programs = data.programs.filter(
    (x) => !chosenCurriculum || x.curriculumId === chosenCurriculum.id,
  );
  const chosenProgram =
    programs.find((x) => x.id === programId) ?? (programs.length === 1 ? programs[0] : undefined);
  const existingGradeNames = programs.flatMap((p) => p.grades.map((g) => g.name));
  const availableGrades = sortedGradeNames([
    ...existingGradeNames,
    ...defaultGradeChoices,
    ...addedGradeNames,
  ]);
  const selectGradePreset = (names: string[]) => {
    const keys = new Set(names.map(gradeKey));
    setGradeNames(
      sortedGradeNames([
        ...existingGradeNames,
        ...availableGrades.filter((n) => keys.has(gradeKey(n))),
      ]),
    );
  };
  const courses = data.courses.filter((x) => x.curriculumId === chosenCurriculum?.id);
  const sectionCourses = data.courses.filter((x) => x.curriculumId === chosenProgram?.curriculumId);
  const chosenCourse =
    sectionCourses.find((x) => x.id === rosterCourse) ??
    sectionCourses.find((x) => x.name.normalize('NFKC').trim() === 'বাংলা') ??
    sectionCourses[0];
  function go(index: number) {
    if (running.current) return;
    setError('');
    setMessage('');
    setStep(index);
    requestAnimationFrame(() => heading.current?.focus());
  }
  async function createTrack(): Promise<void> {
    if (running.current) return;
    const controller = new AbortController();
    running.current = controller;
    setBusy(true);
    setError('');
    setMessage('');
    setProgress('শিক্ষাধারা যাচাই হচ্ছে…');
    try {
      const current = await readWizardSetup(controller.signal);
      if (!current.canSetup || !current.singleCampus)
        throw Error('প্রতিষ্ঠানের শিক্ষাধারা পরিবর্তনের অনুমতি নেই।');
      const result = await addInstitutionTrack(
        current,
        trackPreset,
        trackName,
        async (action, payload) => {
          await writeWizardSetup(action, payload, controller.signal);
          const updated = await readWizardSetup(controller.signal);
          if (!updated.canSetup || !updated.singleCampus)
            throw Error('সেটআপ অনুমতি পরিবর্তিত হয়েছে।');
          return updated;
        },
      );
      if (!controller.signal.aborted) {
        setData(result.state);
        setCurriculumId(result.curriculum.id);
        setProgramId('');
        setRosterCourse('');
        setGradeNames(sortedGradeNames(result.suggestedGrades));
        setMessage(
          result.created
            ? 'নতুন শিক্ষাধারা সংরক্ষিত হয়েছে। এখন এই শিক্ষাধারার শ্রেণি বেছে নিন।'
            : 'এই শিক্ষাধারা আগে থেকেই আছে। বিদ্যমান তথ্য অপরিবর্তিত রয়েছে।',
        );
        setProgress('');
      }
    } catch (e) {
      if (!controller.signal.aborted) {
        setError(e instanceof Error ? e.message : 'শিক্ষাধারা সংরক্ষণ হয়নি।');
        setProgress('');
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      if (running.current === controller) running.current = null;
    }
  }
  async function saveAndNext() {
    if (running.current) return;
    const controller = new AbortController();
    running.current = controller;
    setBusy(true);
    setError('');
    setMessage('');
    setProgress('বর্তমান তথ্য যাচাই হচ্ছে…');
    try {
      let s = await readWizardSetup(controller.signal);
      if (!s.canSetup || !s.singleCampus) throw Error('স্কুল সেটআপের বর্তমান অনুমতি নেই।');
      setData(s);
      async function save(action: Action, payload: Record<string, unknown>): Promise<Setup> {
        setProgress('সংরক্ষণ হচ্ছে…');
        await writeWizardSetup(action, payload, controller.signal);
        s = await readWizardSetup(controller.signal);
        if (!s.canSetup || !s.singleCampus) throw Error('সেটআপ অনুমতি পরিবর্তিত হয়েছে।');
        setData(s);
        return s;
      }
      if (step === 0) {
        if (!school.trim() || !campus.trim()) throw Error('স্কুল ও ক্যাম্পাসের নাম লিখুন।');
        if (school.trim() !== s.school || campus.trim() !== s.campus) {
          if (s.school !== data.school || s.campus !== data.campus)
            throw Error('স্কুলের পরিচিতি পরিবর্তিত হয়েছে। আবার খুলুন।');
          await save('profile', {
            name: school.trim(),
            campusName: campus.trim(),
            expectedSchool: s.school,
            expectedCampus: s.campus,
          });
          window.dispatchEvent(new Event('school-branding-updated'));
        }
      } else if (step === 1) {
        // If an earlier attempt created the year but failed mid-term, reuse that
        // identical year instead of creating a duplicate on retry.
        let year = newAcademicYear
          ? s.years.find((x) => x.startsOn === start && x.endsOn === end)
          : (s.years.find((x) => x.id === chosenYear?.id) ??
            (s.years.length === 1 ? s.years[0] : undefined));
        if (!year && (newAcademicYear || s.years.length === 0)) {
          termRanges(start, end, termCount);
          if (s.years.some((y) => y.startsOn <= end && y.endsOn >= start))
            throw Error(
              'বিদ্যমান শিক্ষাবর্ষের তারিখের সঙ্গে মিলেছে; নতুন শিক্ষাবর্ষ সংরক্ষণ হয়নি।',
            );
          const defaultCode = 'AY-' + start.slice(0, 4);
          await save('year', {
            code: s.years.some((y) => y.code === defaultCode)
              ? 'AY-' + start.replaceAll('-', '')
              : defaultCode,
            name: start.slice(0, 4) + ' শিক্ষাবর্ষ',
            startsOn: start,
            endsOn: end,
          });
          year = s.years.find((x) => x.startsOn === start && x.endsOn === end);
        }
        if (!year) throw Error('শিক্ষাবর্ষ নির্বাচন করুন।');
        setYearId(year.id);
        const ranges = termRanges(year.startsOn, year.endsOn, termCount);
        const existingTerms = s.terms.filter((t) => t.yearId === year?.id);
        if (!termPlanMatches(existingTerms, ranges))
          throw Error(
            'বিদ্যমান টার্মের তারিখ নতুন পরিকল্পনার সঙ্গে মিলছে না। কোনো পুরোনো টার্ম পরিবর্তন করা হয়নি।',
          );
        for (const range of ranges) {
          if (
            s.terms.some(
              (t) =>
                t.yearId === year?.id &&
                t.sequence === range.sequence &&
                t.startsOn === range.startsOn &&
                t.endsOn === range.endsOn,
            )
          )
            continue;
          await save('term', { ...range, yearId: year.id });
        }
        setTermId(onlyId(s.terms.filter((t) => t.yearId === year?.id)));
        setNewAcademicYear(false);
      } else if (step === 2) {
        if (!gradeNames.length) throw Error('অন্তত একটি শ্রেণি নির্বাচন করুন।');
        let curriculum =
          s.curricula.find((x) => x.id === chosenCurriculum?.id) ??
          (s.curricula.length === 1 ? s.curricula[0] : undefined);
        if (s.curricula.length === 0) {
          const updated = await save('curriculum', {
            ...schoolSetupDefaults(s.date, s.years, s.terms.length).curriculum,
            startsOn: s.date,
          });
          curriculum = updated.curricula.length === 1 ? updated.curricula[0] : undefined;
        }
        if (!curriculum) throw Error('পাঠ্যক্রম নির্বাচন করুন।');
        setCurriculumId(curriculum.id);
        const result = await addWizardGrades(s, curriculum.id, gradeNames, save);
        s = result.state;
        const matchingPrograms = s.programs.filter((p) => p.curriculumId === curriculum?.id);
        const selectedKeys = new Set(gradeNames.map(gradeKey));
        const program =
          result.addedProgram ??
          matchingPrograms.find(
            (p) =>
              p.id === chosenProgram?.id &&
              p.grades.some((g) => selectedKeys.has(gradeKey(g.name))),
          ) ??
          matchingPrograms.find((p) => p.grades.some((g) => selectedKeys.has(gradeKey(g.name))));
        if (!program) throw Error('অন্তত একটি শ্রেণি নির্বাচন করুন।');
        setProgramId(program.id);
        setGradeNames(
          sortedGradeNames(
            program.grades.filter((g) => selectedKeys.has(gradeKey(g.name))).map((g) => g.name),
          ),
        );
        setRosterCourse('');
      } else if (step === 3) {
        const curriculum = s.curricula.find((c) => c.id === chosenCurriculum?.id);
        if (!curriculum) throw Error('আগে শ্রেণি ও পাঠ্যক্রম সেট করুন।');
        s = await addWizardSubjects(
          s,
          curriculum.id,
          [
            ...allSubjectChoices.filter((p) => subjectCodes.includes(p.code)),
            ...customSubjects.map((name) => ({ name })),
            ...(customSubject.trim() ? [{ name: customSubject.trim() }] : []),
          ],
          save,
        );
        setCustomSubjects([]);
        setCustomSubject('');
        if (!s.courses.some((c) => c.curriculumId === curriculum.id))
          throw Error('অন্তত একটি বিষয় নির্বাচন করুন।');
      } else if (step === 4) {
        if (!chosenTerm || !chosenProgram || !chosenCourse)
          throw Error('টার্ম, শ্রেণির গ্রুপ এবং প্রাথমিক বিষয় নির্বাচন করুন।');
        const ids = chosenProgram.grades
          .filter((g) => gradeNames.includes(g.name))
          .map((g) => g.id);
        s = await createWizardSections(
          s,
          {
            termId: chosenTerm.id,
            programId: chosenProgram.id,
            courseId: chosenCourse.id,
            grades: ids,
            count: sectionMode === 'custom' ? customSectionLabels.length : sectionCount,
            ...(sectionMode === 'custom' ? { sectionNames: customSectionLabels } : {}),
            groupName: sectionGroup,
            shiftName: sectionShift,
            capacity,
          },
          save,
        );
      } else if (step === 6) {
        if (!s.dailyPolicyId) {
          if (s.policies.length === 0)
            await save('policy', schoolSetupDefaults(s.date, s.years, s.terms.length).policy);
          else {
            const selected = policy || onlyId(s.policies);
            if (!s.policies.some((p) => p.id === selected))
              throw Error('হাজিরা নীতি নির্বাচন করুন।');
            await save('policy-select', { policyId: selected });
          }
        }
        if (teacher || teacherSection) {
          if (!teacher || !teacherSection) throw Error('শিক্ষক ও শাখা দুটিই নির্বাচন করুন।');
          const section = s.sections.find((x) => x.id === teacherSection);
          const term = s.terms.find((x) => x.id === section?.termId);
          if (!term || !s.staff.some((x) => x.id === teacher))
            throw Error('শিক্ষক বা শাখা পাওয়া যাচ্ছে না।');
          if (
            !s.assignments.some(
              (a) =>
                a.sectionId === teacherSection && a.staffId === teacher && a.role === 'teacher',
            )
          )
            await save('teacher', {
              sectionId: teacherSection,
              staffId: teacher,
              role: 'teacher',
              startsOn: s.date > term.startsOn ? s.date : term.startsOn,
            });
        }
      }
      if (!controller.signal.aborted) {
        setData(s);
        setStep((v) =>
          v === 2 && returnToSections ? 4 : Math.min(v + 1, wizardStages.length - 1),
        );
        if (step === 2) setReturnToSections(false);
        setMessage('সংরক্ষিত তথ্য অনুযায়ী পরবর্তী ধাপে এসেছেন।');
        requestAnimationFrame(() => heading.current?.focus());
      }
    } catch (e) {
      if (!controller.signal.aborted) {
        setError(
          (e instanceof Error ? e.message : 'সংরক্ষণ হয়নি।') +
            ' সফলভাবে সংরক্ষিত তথ্য অক্ষত আছে। আবার চেষ্টা করুন।',
        );
        try {
          setData(await readWizardSetup(controller.signal));
        } catch {
          /* retain last verified state */
        }
      }
    } finally {
      if (!controller.signal.aborted) {
        setBusy(false);
        setProgress('');
      }
      if (running.current === controller) running.current = null;
    }
  }
  let content: ReactNode;
  if (step === 0)
    content = (
      <>
        <p>আপনার স্কুলের পরিচিতি যাচাই করুন। আগে দেওয়া তথ্য এখানে আছে।</p>
        <div className="wizard-fields">
          <label>
            স্কুলের নাম
            <input value={school} maxLength={160} onChange={(e) => setSchool(e.target.value)} />
          </label>
          <label>
            ক্যাম্পাসের নাম
            <input value={campus} maxLength={160} onChange={(e) => setCampus(e.target.value)} />
          </label>
        </div>
        <details>
          <summary>লোগো, ঠিকানা ও যোগাযোগের তথ্য (ঐচ্ছিক)</summary>
          <BasicSchoolBranding />
        </details>
      </>
    );
  else if (step === 1)
    content = (
      <>
        <p>
          শিক্ষাবর্ষের তারিখ ও টার্ম নির্বাচন করুন। বিদ্যমান শিক্ষাবর্ষ বা টার্ম পরিবর্তন করা হবে
          না।
        </p>
        {data.years.length > 0 && !newAcademicYear ? (
          <SelectField
            label="শিক্ষাবর্ষ"
            items={data.years}
            value={chosenYear?.id ?? ''}
            change={(v) => {
              setYearId(v);
              setTermId('');
              setTermCount(Math.max(1, data.terms.filter((term) => term.yearId === v).length));
            }}
          />
        ) : (
          <div className="wizard-fields">
            <label>
              শুরুর তারিখ
              <input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
            </label>
            <label>
              শেষ তারিখ
              <input type="date" value={end} onChange={(e) => setEnd(e.target.value)} />
            </label>
          </div>
        )}
        {data.years.length > 0 ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setNewAcademicYear((current) => !current);
              if (!newAcademicYear) {
                setStart('');
                setEnd('');
                setTermCount(1);
              } else {
                setTermCount(Math.max(1, data.terms.filter((t) => t.yearId === yearId).length));
              }
            }}
          >
            {newAcademicYear ? 'বিদ্যমান শিক্ষাবর্ষে ফিরুন' : '+ নতুন শিক্ষাবর্ষ যোগ করুন'}
          </button>
        ) : null}
        {chosenYear && terms.length ? (
          <div className="wizard-info">
            <strong>বিদ্যমান {terms.length}টি টার্ম</strong>
            {terms.map((t) => (
              <p key={t.id}>
                {t.name} · {t.startsOn} – {t.endsOn}
              </p>
            ))}
          </div>
        ) : null}
        <>
          <label>
            কয়টি টার্ম প্রয়োজন?
            <select value={termCount} onChange={(e) => setTermCount(Number(e.target.value))}>
              {Array.from({ length: maxWizardTerms }, (_, i) => (
                <option key={i + 1} value={i + 1}>
                  {i === 0 ? 'একটি — সম্পূর্ণ বছর' : `${(i + 1).toLocaleString('bn-BD')}টি টার্ম`}
                </option>
              ))}
            </select>
          </label>
          {proposedTerms.length ? (
            <div className="wizard-info" aria-label="টার্ম পরিকল্পনার প্রিভিউ">
              <strong>সংরক্ষণের আগে তারিখ যাচাই করুন</strong>
              {proposedTerms.map((range) => (
                <p key={range.sequence}>
                  {range.name} · {range.startsOn} – {range.endsOn}
                </p>
              ))}
            </div>
          ) : (
            <p className="wizard-note" role="status">
              টার্মের সংখ্যা ও শিক্ষাবর্ষের তারিখ যাচাই করুন।
            </p>
          )}
          {calendarMismatch ? (
            <p className="wizard-note" role="alert">
              আগে সংরক্ষিত টার্মের তারিখের সঙ্গে নতুন পরিকল্পনা মিলছে না। বিদ্যমান টার্ম পরিবর্তন
              করা হবে না; বিস্তারিত সেটিংসে তারিখ যাচাই করুন।
            </p>
          ) : null}
          <SchoolCalendarPreview
            yearId={chosenYear?.id}
            startsOn={chosenYear?.startsOn ?? start}
            endsOn={chosenYear?.endsOn ?? end}
            terms={proposedTerms}
          />
          <p className="wizard-note">
            টার্মের তারিখ শিক্ষাবর্ষ অনুযায়ী সমানভাবে ভাগ হবে। বিদ্যমান টার্মের তারিখ পরিবর্তন হবে
            না; মিলে গেলে শুধু অসম্পূর্ণ টার্ম যোগ হবে। বিশেষ তারিখ, সাপ্তাহিক ছুটি ও বন্ধের দিনের
            জন্য নিচের পরিকল্পনা দেখুন। শিক্ষাবর্ষ সংরক্ষণের পরে ক্যালেন্ডার আলাদাভাবে প্রকাশ করতে
            হবে।
          </p>
        </>
      </>
    );
  else if (step === 2)
    content = (
      <>
        <p>
          স্কুলে যে শ্রেণিগুলো চালু করবেন সেগুলো বেছে নিন। আগে তৈরি শ্রেণিগুলো অপরিবর্তিত থাকবে।
        </p>
        <div className="wizard-info">
          <strong>একই প্রতিষ্ঠানে একাধিক শিক্ষাধারা?</strong>
          <p>
            সাধারণ স্কুল, নূরানী, মাদ্রাসা বা অন্য শিক্ষাধারা আলাদা পাঠ্যক্রম হিসেবে যোগ করুন।
            প্রতিটির শ্রেণি ও বিষয় আলাদা থাকবে।
          </p>
          <div className="wizard-fields">
            <label>
              শিক্ষাধারার ধরন
              <select value={trackPreset} onChange={(e) => setTrackPreset(e.target.value)}>
                <option value="">নিজের নাম লিখব</option>
                {institutionPresets.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            {trackPreset === '' ? (
              <label>
                শিক্ষাধারার নাম
                <input
                  value={trackName}
                  maxLength={160}
                  placeholder="যেমন: বিশেষ শিক্ষা শাখা"
                  onChange={(e) => setTrackName(e.target.value)}
                />
              </label>
            ) : null}
          </div>
          <button
            type="button"
            disabled={busy || (!trackPreset && !trackName.trim())}
            onClick={() => void createTrack()}
          >
            + শিক্ষাধারা যোগ করুন
          </button>
        </div>
        {data.curricula.length > 1 ? (
          <SelectField
            label="পাঠ্যক্রম"
            items={data.curricula}
            value={chosenCurriculum?.id ?? ''}
            change={(v) => {
              setCurriculumId(v);
              setProgramId('');
              setRosterCourse('');
              setGradeNames(
                sortedGradeNames(
                  data.programs
                    .filter((program) => program.curriculumId === v)
                    .flatMap((program) => program.grades.map((grade) => grade.name)),
                ),
              );
            }}
          />
        ) : null}
        {programs.length > 1 ? (
          <SelectField
            label="প্রোগ্রাম"
            items={programs}
            value={chosenProgram?.id ?? ''}
            change={(v) => {
              setProgramId(v);
              setGradeNames(programs.find((p) => p.id === v)?.grades.map((g) => g.name) ?? []);
            }}
          />
        ) : null}
        <div className="wizard-preset-buttons">
          <button type="button" onClick={() => selectGradePreset(earlyGrades)}>
            প্রাক-প্রাথমিক (Play–KG)
          </button>
          <button type="button" onClick={() => selectGradePreset(regularGrades.slice(0, 5))}>
            প্রাথমিক (১–৫)
          </button>
          <button type="button" onClick={() => selectGradePreset(regularGrades.slice(5, 10))}>
            মাধ্যমিক (৬–১০)
          </button>
          <button type="button" onClick={() => selectGradePreset(regularGrades.slice(0, 10))}>
            ১–১০ শ্রেণি
          </button>
        </div>
        <div className="wizard-preset-buttons">
          {institutionPresets
            .filter((p) => p.id !== 'general')
            .map((p) => (
              <button key={p.id} type="button" onClick={() => selectGradePreset([...p.grades])}>
                {p.name}
              </button>
            ))}
        </div>
        {existingGradeNames.length ? (
          <p className="wizard-info">
            আগে তৈরি: {sortedGradeNames(existingGradeNames).join(', ')}। নতুন শ্রেণি যোগ করলে পুরোনো
            শ্রেণি, শাখা ও শিক্ষার্থীর তথ্য অপরিবর্তিত থাকবে।
          </p>
        ) : null}
        <Choices
          items={availableGrades
            .filter((name) =>
              [
                ...earlyGrades,
                ...regularGrades,
                ...existingGradeNames,
                ...addedGradeNames,
                ...gradeNames,
              ].some((g) => gradeKey(g) === gradeKey(name)),
            )
            .map((name) => ({ id: name, name }))}
          selected={gradeNames}
          change={setGradeNames}
        />
        <div className="wizard-fields">
          <label>
            নিজের প্রয়োজনমতো শ্রেণির নাম
            <input
              maxLength={40}
              value={customGrade}
              placeholder="যেমন: Reception"
              onChange={(e) => setCustomGrade(e.target.value)}
            />
          </label>
          <button
            type="button"
            disabled={!customGrade.trim() || customGrade.trim().length > 40}
            onClick={() => {
              const name =
                availableGrades.find((n) => gradeKey(n) === gradeKey(customGrade)) ??
                customGrade.trim();
              setAddedGradeNames((v) => sortedGradeNames([...v, name]));
              setGradeNames((v) => sortedGradeNames([...v, name]));
              setCustomGrade('');
            }}
          >
            + শ্রেণি যোগ করুন
          </button>
        </div>
        <p className="wizard-note">{gradeNames.length}টি শ্রেণি নির্বাচিত</p>
        {chosenCurriculum && /হিফজ|hifz/iu.test(chosenCurriculum.name) ? (
          <SchoolHifzMilestonePreview />
        ) : null}
      </>
    );
  else if (step === 3)
    content = (
      <>
        <p>প্রয়োজনীয় বিষয়গুলো বাছাই করুন। আগের বিষয় বাদ বা পরিবর্তন হবে না।</p>
        {data.curricula.length > 1 ? (
          <SelectField
            label="পাঠ্যক্রম"
            items={data.curricula}
            value={chosenCurriculum?.id ?? ''}
            change={setCurriculumId}
          />
        ) : null}
        {courses.length ? (
          <div className="wizard-info">বিদ্যমান বিষয়: {courses.map((c) => c.name).join(', ')}</div>
        ) : null}
        <Choices
          items={subjectPresets
            .filter((p) => !courses.some((c) => subjectKey(c.name) === subjectKey(p.name)))
            .map((p) => ({ id: p.code, name: p.name }))}
          selected={subjectCodes}
          change={setSubjectCodes}
        />
        {extraSubjectGroups.map((group) => (
          <details key={group.name} open={undefined}>
            <summary>{group.name} — আরও বিষয় বাছাই করুন</summary>
            <div className="wizard-preset-buttons">
              <button
                type="button"
                onClick={() =>
                  setSubjectCodes((v) => [...new Set([...v, ...group.items.map((p) => p.code)])])
                }
              >
                সব নির্বাচন
              </button>
              <button
                type="button"
                onClick={() =>
                  setSubjectCodes((v) =>
                    v.filter((code) => !group.items.some((p) => p.code === code)),
                  )
                }
              >
                নির্বাচন বাতিল
              </button>
            </div>
            <Choices
              items={group.items
                .filter((p) => !courses.some((c) => subjectKey(c.name) === subjectKey(p.name)))
                .map((p) => ({ id: p.code, name: p.name }))}
              selected={subjectCodes}
              change={setSubjectCodes}
            />
          </details>
        ))}
        <div className="wizard-fields">
          <label>
            নিজের বিষয় লিখুন
            <input
              maxLength={160}
              value={customSubject}
              placeholder="যেমন: কুরআন শিক্ষা"
              onChange={(e) => setCustomSubject(e.target.value)}
            />
          </label>
          <button
            type="button"
            disabled={!customSubject.trim()}
            onClick={() => {
              const name = customSubject.trim();
              const preset = allSubjectChoices.find((p) => subjectKey(p.name) === subjectKey(name));
              if (preset) setSubjectCodes((v) => [...new Set([...v, preset.code])]);
              else if (!courses.some((c) => subjectKey(c.name) === subjectKey(name)))
                setCustomSubjects((v) =>
                  v.some((n) => subjectKey(n) === subjectKey(name)) ? v : [...v, name],
                );
              setCustomSubject('');
            }}
          >
            + বিষয় যোগ করুন
          </button>
        </div>
        {customSubjects.length ? (
          <ul>
            {customSubjects.map((name) => (
              <li key={name}>
                {name}{' '}
                <button
                  type="button"
                  aria-label={name + ' বাদ দিন'}
                  onClick={() => setCustomSubjects((v) => v.filter((n) => n !== name))}
                >
                  বাদ দিন
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <p className="wizard-note">
          শুধু নির্বাচিত বিষয় সংরক্ষণ হবে। এগুলো প্রস্তাবিত তালিকা, বাধ্যতামূলক পাঠ্যক্রম নয়।
        </p>
        <button type="button" onClick={onSubjectSettings}>
          শ্রেণি অনুযায়ী আবশ্যিক ও ঐচ্ছিক বিষয় নির্ধারণ করুন →
        </button>
        <p className="wizard-note">এই ধাপে নতুন বিষয় থাকলে আগে সংরক্ষণ করে তারপর বরাদ্দ দিন।</p>
      </>
    );
  else if (step === 4)
    content = (
      <>
        <p>একসঙ্গে শ্রেণি-শাখা তৈরি করুন। আগে থাকা শাখা ও শিক্ষার্থী অপরিবর্তিত থাকবে।</p>
        <div className="wizard-fields">
          <SelectField
            label="টার্ম"
            items={data.terms}
            value={chosenTerm?.id ?? ''}
            change={(v) => {
              setTermId(v);
              setYearId(data.terms.find((t) => t.id === v)?.yearId ?? '');
            }}
          />
          <SelectField
            label="প্রোগ্রাম"
            items={data.programs}
            value={chosenProgram?.id ?? ''}
            change={(v) => {
              const p = data.programs.find((x) => x.id === v);
              setProgramId(v);
              setCurriculumId(p?.curriculumId ?? '');
              setGradeNames(sortedGradeNames(p?.grades.map((g) => g.name) ?? []));
              setRosterCourse('');
            }}
          />
          <SelectField
            label="শ্রেণি তালিকার প্রাথমিক বিষয়"
            items={sectionCourses}
            value={chosenCourse?.id ?? ''}
            change={setRosterCourse}
          />
          <label>
            শাখার ধরন
            <select
              value={sectionMode}
              onChange={(e) => setSectionMode(e.target.value === 'custom' ? 'custom' : 'standard')}
            >
              <option value="standard">A, B, C …</option>
              <option value="custom">নিজের শাখার নাম</option>
            </select>
          </label>
          {sectionMode === 'standard' ? (
            <label>
              প্রতি শ্রেণিতে শাখা
              <select
                value={sectionCount}
                onChange={(e) => setSectionCount(Number(e.target.value))}
              >
                {Array.from({ length: 26 }, (_, i) => (
                  <option key={i + 1} value={i + 1}>
                    {i + 1}টি ({i === 0 ? 'A' : 'A–' + String.fromCharCode(65 + i)})
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label>
              শাখার নাম (কমা দিয়ে আলাদা করুন)
              <input
                value={sectionNames}
                onChange={(e) => setSectionNames(e.target.value)}
                placeholder="যেমন: গোলাপ, শাপলা, সকাল"
              />
            </label>
          )}
          <label>
            বিভাগ / গ্রুপ (ঐচ্ছিক)
            <input
              list="wizard-section-groups"
              maxLength={40}
              value={sectionGroup}
              onChange={(e) => setSectionGroup(e.target.value)}
              placeholder="যেমন: বিজ্ঞান, মানবিক, ব্যবসায় শিক্ষা"
            />
            <datalist id="wizard-section-groups">
              {['বিজ্ঞান', 'মানবিক', 'ব্যবসায় শিক্ষা', 'সাধারণ', 'হিফজ', 'নাজেরা'].map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </label>
          <label>
            শিফট (ঐচ্ছিক)
            <input
              list="wizard-section-shifts"
              maxLength={40}
              value={sectionShift}
              onChange={(e) => setSectionShift(e.target.value)}
              placeholder="যেমন: সকাল, দিন, বিকাল"
            />
            <datalist id="wizard-section-shifts">
              {['সকাল', 'দিন', 'বিকাল', 'নাইট'].map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </label>
          <label>
            প্রতি শাখায় সর্বোচ্চ শিক্ষার্থী
            <input
              type="number"
              min="1"
              max="500"
              value={capacity}
              onChange={(e) => setCapacity(Number(e.target.value))}
            />
          </label>
        </div>
        <Choices
          items={sortedGradeNames((chosenProgram?.grades ?? []).map((g) => g.name)).map((name) => ({
            id: name,
            name,
          }))}
          selected={gradeNames}
          change={setGradeNames}
        />
        <button
          type="button"
          onClick={() => {
            setReturnToSections(true);
            go(2);
          }}
        >
          + নতুন শ্রেণি যোগ করুন (Pre-Play, Play, Nursery, KG)
        </button>
        {programs.length > 1 ? (
          <p className="wizard-note">
            উপরের প্রোগ্রাম থেকে অন্য শ্রেণির গ্রুপ নির্বাচন করে তার শাখাও তৈরি করতে পারবেন।
          </p>
        ) : null}
        <div className="wizard-info">
          <strong>
            {gradeNames.length} শ্রেণি · সর্বমোট লক্ষ্যমাত্রা{' '}
            {gradeNames.length *
              (sectionMode === 'custom' ? customSectionLabels.length : sectionCount)}{' '}
            শাখা
          </strong>
          <p>
            বিদ্যমান শাখা অপরিবর্তিত থাকবে। বিভাগ ও শিফট দিলে আপাতত শাখার নামে দেখাবে; আলাদা সময়সূচি
            বা হাজিরা নীতি স্বয়ংক্রিয়ভাবে বদলাবে না। মূল বিষয় শুধু রোস্টার কাঠামোর জন্য; সব বিষয় পরে
            রুটিনে যোগ করা যাবে।
          </p>
        </div>
        <SchoolYearSectionRollover setup={data} onUpdated={setData} />
      </>
    );
  else if (step === 5)
    content = (
      <>
        <p>
          ফি আদায়ের জন্য প্রাথমিক হিসাব কাঠামো প্রস্তুত করুন। কোনো ফি বা টাকা অনুমান করে পোস্ট হবে
          না।
        </p>
        {data.financeReady ? (
          <div className="wizard-info">প্রাথমিক হিসাব কাঠামো পাওয়া গেছে।</div>
        ) : canFinance ? (
          <BasicFinanceSetup />
        ) : (
          <p>হিসাব সেটআপের পৃথক অনুমতিসম্পন্ন ব্যবহারকারী এটি করতে পারবেন।</p>
        )}
        <p className="wizard-note">শ্রেণিভিত্তিক প্রকৃত ফি পরে ফি ব্যবস্থাপনা থেকে দিন।</p>
        <SchoolBoardingCapacityPreview />
      </>
    );
  else if (step === 6)
    content = (
      <>
        <p>হাজিরার সাধারণ নীতি প্রস্তুত করুন। শিক্ষক ও কর্মচারীর তথ্য অনুমান করা হবে না।</p>
        {data.dailyPolicyId ? (
          <div className="wizard-info">দৈনিক হাজিরা নীতি নির্বাচিত আছে।</div>
        ) : data.policies.length ? (
          <SelectField
            label="হাজিরা নীতি"
            items={data.policies}
            value={policy || onlyId(data.policies)}
            change={setPolicy}
          />
        ) : (
          <div className="wizard-info">
            উপস্থিত, অনুপস্থিত ও ছুটি — সাধারণ দৈনিক হাজিরা নীতি তৈরি হবে।
          </div>
        )}
        <div className="wizard-link-row">
          <a href="/admin/staff">শিক্ষক ও কর্মচারী যোগ করুন →</a>
          <a href="/admin/invitations">লগইন আমন্ত্রণ দিন →</a>
        </div>
        {data.staff.length && data.sections.length ? (
          <div className="wizard-fields">
            <SelectField
              label="শিক্ষক (ঐচ্ছিক)"
              items={data.staff}
              value={teacher}
              change={setTeacher}
            />
            <SelectField
              label="শ্রেণি-শাখা (ঐচ্ছিক)"
              items={data.sections}
              value={teacherSection}
              change={setTeacherSection}
            />
          </div>
        ) : null}
      </>
    );
  else
    content = (
      <>
        <p>সার্ভারে সংরক্ষিত তথ্য অনুযায়ী বর্তমান প্রস্তুতি। বাকি কাজ পরে করতে পারবেন।</p>
        <dl className="wizard-review">
          {wizardStages.slice(0, -1).map((name, index) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>
                {ready[index] ? 'প্রাথমিক তথ্য আছে' : 'আরও সেটআপ প্রয়োজন'}{' '}
                <button type="button" onClick={() => go(index)}>
                  দেখুন
                </button>
              </dd>
            </div>
          ))}
        </dl>
        <a className="wizard-primary wizard-link" href="/admin">
          ড্যাশবোর্ডে যান →
        </a>
      </>
    );
  return (
    <section className="school-wizard" aria-label="স্কুল সেটআপ উইজার্ড" aria-busy={busy}>
      <header className="wizard-header">
        <div>
          <p className="wizard-eyebrow">স্কুল চালুর প্রস্তুতি</p>
          <h1>আপনার স্কুল প্রস্তুত করুন</h1>
          <p>একটি ধাপে একটি কাজ। সংরক্ষিত তথ্য থেকে পরে আবার শুরু করুন।</p>
        </div>
        <button type="button" onClick={onAdvanced} disabled={busy}>
          বিস্তারিত সেটিংস
        </button>
      </header>
      <div className="wizard-layout">
        <nav aria-label="সেটআপ ধাপ" className="wizard-steps">
          <p>
            ধাপ {step + 1} / {wizardStages.length}
          </p>
          <progress value={step + 1} max={wizardStages.length} aria-label="বর্তমান ধাপ" />
          <ol>
            {wizardStages.map((name, index) => (
              <li key={name}>
                <button
                  type="button"
                  disabled={busy}
                  aria-current={step === index ? 'step' : undefined}
                  onClick={() => go(index)}
                >
                  <span className="wizard-step-number">
                    {ready[index] && index !== step ? '✓' : index + 1}
                  </span>
                  <span>{name}</span>
                </button>
              </li>
            ))}
          </ol>
        </nav>
        <section className="wizard-panel">
          <h2 ref={heading} tabIndex={-1}>
            {wizardStages[step]}
          </h2>
          <fieldset disabled={busy} className="wizard-fieldset">
            {content}
          </fieldset>
          {error ? (
            <p role="alert" className="wizard-error">
              {error}
            </p>
          ) : null}
          {progress ? <p role="status">{progress}</p> : null}
          {message ? <p role="status">{message}</p> : null}
          <footer className="wizard-actions">
            <button type="button" disabled={busy || step === 0} onClick={() => go(step - 1)}>
              ← পেছনে
            </button>
            {step < 7 ? (
              <>
                <button type="button" disabled={busy} onClick={() => go(step + 1)}>
                  পরে করব
                </button>
                <button
                  className="wizard-primary"
                  type="button"
                  disabled={busy}
                  onClick={() => void saveAndNext()}
                >
                  {busy ? 'সংরক্ষণ হচ্ছে…' : 'সংরক্ষণ ও পরবর্তী ধাপ →'}
                </button>
              </>
            ) : null}
          </footer>
        </section>
      </div>
    </section>
  );
}

export function SchoolSetupExperience({
  canFinance = false,
}: {
  canFinance?: boolean;
}): ReactElement {
  const [advanced, setAdvanced] = useState(false);
  const [gradeSubjectOpen, setGradeSubjectOpen] = useState(false);
  const [gradingOpen, setGradingOpen] = useState(false);
  const [data, setData] = useState<Setup>();
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (advanced) return;
    const controller = new AbortController();
    setData(undefined);
    setError('');
    void readWizardSetup(controller.signal)
      .then((s) => {
        if (!controller.signal.aborted) setData(s);
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted)
          setError(e instanceof Error ? e.message : 'স্কুল সেটিংস পাওয়া যায়নি।');
      });
    return () => controller.abort();
  }, [advanced, revision]);
  if (advanced || (data && (!data.canSetup || !data.singleCampus)))
    return (
      <>
        <button
          className="wizard-back-link"
          type="button"
          onClick={() => {
            setAdvanced(false);
            setGradeSubjectOpen(false);
            setGradingOpen(false);
            setRevision((v) => v + 1);
          }}
          disabled={!advanced}
        >
          সহজ সেটআপে ফিরুন
        </button>
        {advanced && data?.canSetup && data.singleCampus ? (
          <>
            <button
              type="button"
              className="wizard-back-link"
              onClick={() => setGradeSubjectOpen((value) => !value)}
            >
              {gradeSubjectOpen
                ? 'শ্রেণিভিত্তিক বিষয় সেটিংস বন্ধ করুন'
                : 'শ্রেণিভিত্তিক বিষয় বরাদ্দ খুলুন'}
            </button>
            {gradeSubjectOpen ? <SchoolGradeSubjectSettings initial={data} /> : null}
            <button
              type="button"
              className="wizard-back-link"
              onClick={() => setGradingOpen((value) => !value)}
            >
              {gradingOpen ? 'গ্রেডিং নীতি বন্ধ করুন' : 'পরীক্ষা, গ্রেড ও GPA নীতি খুলুন'}
            </button>
            {gradingOpen ? <SchoolGradingPolicySettings /> : null}
          </>
        ) : null}
        <BasicSchoolSetup />
      </>
    );
  if (data)
    return (
      <WizardBody
        initial={data}
        canFinance={canFinance}
        onAdvanced={() => setAdvanced(true)}
        onSubjectSettings={() => {
          setAdvanced(true);
          setGradeSubjectOpen(true);
        }}
      />
    );
  return (
    <section className="school-wizard">
      <h1>স্কুল সেটিংস</h1>
      {error ? (
        <>
          <p role="alert">{error}</p>
          <button type="button" onClick={() => setRevision((v) => v + 1)}>
            আবার চেষ্টা করুন
          </button>
        </>
      ) : (
        <p role="status">স্কুল সেটআপ লোড হচ্ছে…</p>
      )}
      <button type="button" onClick={() => setAdvanced(true)}>
        বিস্তারিত সেটিংস
      </button>
    </section>
  );
}
