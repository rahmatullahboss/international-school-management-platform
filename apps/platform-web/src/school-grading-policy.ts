/**
 * S05 draft-only grading policy evaluation.
 *
 * This module never updates gradebook.assessment_result, published snapshots,
 * or an exam's currently bound policy. It is a deterministic preview calculator.
 * All presets are editable institution suggestions, not an official board rule.
 */
export type SchoolGradingMode = 'numeric' | 'qualitative';
export type ComponentRule = { code: string; label: string; weight: number; minimumPass: number };
export type GradeBand = {
  label: string;
  minPercent: number;
  passing: boolean;
  gradePoint: number | null;
};
export type SchoolGradingPolicy = {
  code: string;
  name: string;
  mode: SchoolGradingMode;
  missing: 'incomplete' | 'zero';
  decimals: number;
  components: ComponentRule[];
  bands: GradeBand[];
  optionalBonus: { threshold: number; cap: number } | null;
};
export type ComponentScore = { code: string; earned: number | null; max: number; absent?: boolean };
export type GradingOutcome =
  | { status: 'incomplete'; missing: string[] }
  | {
      status: 'graded';
      percent: number;
      label: string;
      passing: boolean;
      gradePoint: number | null;
      componentFailures: string[];
      componentPercentages: Record<string, number>;
    };
export type GpaSubject = {
  role: 'required' | 'fourth';
  outcome: GradingOutcome;
};
export type GpaOutcome =
  | { status: 'incomplete' | 'failed' | 'not-applicable' }
  | { status: 'calculated'; gpa: number; compulsorySubjects: number; bonus: number };

const isPercent = (value: number): boolean => Number.isFinite(value) && value >= 0 && value <= 100;
const rounded = (n: number, decimals: number): number => Number(n.toFixed(decimals));
const atMostTwoDecimals = (n: number): boolean =>
  Number.isFinite(n) && Math.abs(n * 100 - Math.round(n * 100)) < 0.000001;
const codePattern = /^[A-Z][A-Z0-9_-]{1,19}$/u;

export function validateSchoolGradingPolicy(policy: SchoolGradingPolicy): string[] {
  const errors: string[] = [];
  if (!codePattern.test(policy.code) || policy.name.trim().length < 1 || policy.name.length > 120)
    errors.push('নীতির কোড ও নাম সঠিকভাবে দিন।');
  if (
    !['numeric', 'qualitative'].includes(policy.mode) ||
    !['incomplete', 'zero'].includes(policy.missing) ||
    !Number.isInteger(policy.decimals) ||
    policy.decimals < 0 ||
    policy.decimals > 2
  )
    errors.push('গ্রেডের ধরন, অনুপস্থিতি ও দশমিক সেটিংস সঠিক নয়।');
  if (
    !Array.isArray(policy.components) ||
    !policy.components.length ||
    policy.components.length > 8
  ) {
    errors.push('১–৮টি নম্বরের অংশ নির্বাচন করুন।');
  } else {
    const codes = new Set<string>();
    let total = 0;
    for (const component of policy.components) {
      if (
        !codePattern.test(component.code) ||
        codes.has(component.code) ||
        !component.label.trim() ||
        component.label.length > 100 ||
        !isPercent(component.weight) ||
        component.weight <= 0 ||
        !isPercent(component.minimumPass) ||
        !atMostTwoDecimals(component.weight) ||
        !atMostTwoDecimals(component.minimumPass)
      ) {
        errors.push('নম্বরের অংশের কোড, ওজন ও পাস নম্বর যাচাই করুন।');
        break;
      }
      codes.add(component.code);
      total += component.weight;
    }
    if (Math.abs(total - 100) > 0.000001) errors.push('সব অংশের ওজনের যোগফল ১০০% হতে হবে।');
  }
  if (!Array.isArray(policy.bands) || !policy.bands.length || policy.bands.length > 20) {
    errors.push('১–২০টি গ্রেড সীমা দিন।');
  } else {
    if (policy.bands[0]?.minPercent !== 0) errors.push('গ্রেড সীমা ০% থেকে শুরু হতে হবে।');
    const labels = new Set<string>();
    let last = -1;
    for (const band of policy.bands) {
      if (
        !band.label.trim() ||
        band.label.length > 50 ||
        labels.has(band.label) ||
        !isPercent(band.minPercent) ||
        !atMostTwoDecimals(band.minPercent) ||
        band.minPercent <= last ||
        (policy.mode === 'qualitative' && band.gradePoint !== null) ||
        (policy.mode === 'numeric' &&
          (band.gradePoint === null ||
            !Number.isFinite(band.gradePoint) ||
            band.gradePoint < 0 ||
            band.gradePoint > 10))
      ) {
        errors.push('গ্রেড সীমা, নাম ও GPA পয়েন্ট যাচাই করুন।');
        break;
      }
      labels.add(band.label);
      last = band.minPercent;
    }
  }
  if (
    policy.optionalBonus !== null &&
    (!Number.isFinite(policy.optionalBonus.threshold) ||
      policy.optionalBonus.threshold < 0 ||
      policy.optionalBonus.threshold > 10 ||
      !Number.isFinite(policy.optionalBonus.cap) ||
      policy.optionalBonus.cap < 0 ||
      policy.optionalBonus.cap > 10 ||
      policy.mode !== 'numeric')
  )
    errors.push('ঐচ্ছিক বিষয়ের GPA বোনাস নিয়ম সঠিক নয়।');
  return errors;
}

export function evaluateSchoolGrade(
  policy: SchoolGradingPolicy,
  scores: readonly ComponentScore[],
): GradingOutcome {
  if (validateSchoolGradingPolicy(policy).length) throw Error('invalid-policy');
  const supplied = new Map<string, ComponentScore>();
  for (const item of scores) {
    if (
      supplied.has(item.code) ||
      !Number.isFinite(item.max) ||
      item.max <= 0 ||
      (item.earned !== null &&
        (!Number.isFinite(item.earned) || item.earned < 0 || item.earned > item.max))
    )
      throw Error('invalid-score');
    supplied.set(item.code, item);
  }
  if (scores.some((score) => !policy.components.some((part) => part.code === score.code)))
    throw Error('unknown-component');

  let percent = 0;
  const missing: string[] = [];
  const failures: string[] = [];
  const parts: Record<string, number> = {};
  for (const component of policy.components) {
    const score = supplied.get(component.code);
    if (!score || score.earned === null || score.absent) {
      if (policy.missing === 'incomplete') missing.push(component.code);
      else if (!score || !score.absent)
        missing.push(component.code); // blank != recorded absent
      else {
        parts[component.code] = 0;
        if (component.minimumPass > 0) failures.push(component.code);
      }
      continue;
    }
    const normalized = (score.earned * 100) / score.max;
    parts[component.code] = normalized;
    percent += (normalized * component.weight) / 100;
    if (normalized + 1e-9 < component.minimumPass) failures.push(component.code);
  }
  if (missing.length) return { status: 'incomplete', missing };
  percent = rounded(percent, policy.decimals);
  const band = [...policy.bands].reverse().find((value) => percent >= value.minPercent);
  if (!band) throw Error('invalid-grade-scale');
  const passing = band.passing && failures.length === 0;
  return {
    status: 'graded',
    percent,
    label: band.label,
    passing,
    gradePoint: passing ? band.gradePoint : null,
    componentFailures: failures,
    componentPercentages: parts,
  };
}

/** GPA preview: fourth subject contributes only the configured excess over threshold. */
export function evaluateSchoolGpa(
  policy: SchoolGradingPolicy,
  subjects: readonly GpaSubject[],
): GpaOutcome {
  if (validateSchoolGradingPolicy(policy).length) throw Error('invalid-policy');
  if (policy.mode !== 'numeric') return { status: 'not-applicable' };
  const required = subjects.filter((subject) => subject.role === 'required');
  const fourth = subjects.filter((subject) => subject.role === 'fourth');
  if (!required.length || fourth.length > 1) return { status: 'not-applicable' };
  if (subjects.some((subject) => subject.outcome.status === 'incomplete'))
    return { status: 'incomplete' };
  if (
    required.some(
      (subject) =>
        subject.outcome.status !== 'graded' ||
        !subject.outcome.passing ||
        subject.outcome.gradePoint === null,
    )
  )
    return { status: 'failed' };
  const core = required.reduce(
    (sum, subject) =>
      sum + (subject.outcome.status === 'graded' ? (subject.outcome.gradePoint ?? 0) : 0),
    0,
  );
  const optionalGrade = fourth[0]?.outcome;
  const bonus =
    policy.optionalBonus &&
    optionalGrade?.status === 'graded' &&
    optionalGrade.passing &&
    optionalGrade.gradePoint !== null
      ? Math.min(
          policy.optionalBonus.cap,
          Math.max(0, optionalGrade.gradePoint - policy.optionalBonus.threshold),
        )
      : 0;
  const maximum = Math.max(...policy.bands.map((band) => band.gradePoint ?? 0));
  return {
    status: 'calculated',
    gpa: rounded(Math.min(maximum, (core + bonus) / required.length), 2),
    compulsorySubjects: required.length,
    bonus,
  };
}

/** Editing convenience; neither curriculum nor official marking scale is implied. */
export function suggestedGradingPolicy(): SchoolGradingPolicy {
  return {
    code: 'GENERAL',
    name: 'প্রতিষ্ঠানের নিজস্ব গ্রেডিং নীতি',
    mode: 'numeric',
    missing: 'incomplete',
    decimals: 2,
    components: [{ code: 'WRITTEN', label: 'লিখিত', weight: 100, minimumPass: 0 }],
    bands: [
      { label: 'F', minPercent: 0, passing: false, gradePoint: 0 },
      { label: 'D', minPercent: 33, passing: true, gradePoint: 1 },
      { label: 'C', minPercent: 40, passing: true, gradePoint: 2 },
      { label: 'B', minPercent: 50, passing: true, gradePoint: 3 },
      { label: 'A-', minPercent: 60, passing: true, gradePoint: 3.5 },
      { label: 'A', minPercent: 70, passing: true, gradePoint: 4 },
      { label: 'A+', minPercent: 80, passing: true, gradePoint: 5 },
    ],
    optionalBonus: null,
  };
}
