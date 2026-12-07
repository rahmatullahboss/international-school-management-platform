import type { Action, Setup } from './basic-school-setup';
import { readBasicJson } from './basic-json';
import { institutionPresets, subjectKey } from './school-wizard-presets';
import { generatedSubjectCode } from './school-subject-identity';

export const wizardStages = [
  'স্কুল পরিচিতি',
  'শিক্ষাবর্ষ ও টার্ম',
  'শ্রেণি',
  'বিষয়',
  'শ্রেণি-শাখা',
  'প্রাথমিক হিসাব',
  'শিক্ষক ও হাজিরা',
  'চূড়ান্ত যাচাই',
] as const;
export const setupEndpoint = '/auth/v1/school/setup';
const messages: Record<string, string> = {
  'permission-denied': 'এই কাজের বর্তমান অনুমতি নেই। অ্যাকাউন্ট নিরাপত্তা যাচাই করুন।',
  'tenant-admin-required': 'একাধিক ক্যাম্পাসের যৌথ সেটিংস কেন্দ্রীয় প্রশাসন থেকে পরিবর্তন করুন।',
  'scope-not-found': 'নির্বাচিত তথ্য এখন আর পাওয়া যাচ্ছে না। পুনরায় নির্বাচন করুন।',
  'schedule-conflict': 'বিদ্যমান শিক্ষাবর্ষ বা টার্মের সঙ্গে তারিখ মিলে গেছে।',
  'revision-conflict': 'অন্য ব্যবহারকারী তথ্য পরিবর্তন করেছেন। আবার খুলুন।',
  conflict: 'এই তথ্য আগে থেকেই আছে বা কোড মিলে গেছে। পুনরায় যাচাই করুন।',
  invalid: 'দেওয়া তথ্য সঠিক নয়। তারিখ ও নির্বাচন যাচাই করুন।',
  'session-inactive': 'লগইন সেশনের মেয়াদ শেষ হয়েছে। আবার লগইন করুন।',
};
export async function readWizardSetup(signal?: AbortSignal): Promise<Setup> {
  const response = await fetch(setupEndpoint, {
    credentials: 'include',
    cache: 'no-store',
    ...(signal ? { signal } : {}),
  });
  const data = await readBasicJson<Setup & { reason?: string }>(response);
  if (
    !response.ok ||
    data.ok !== true ||
    ![
      data.years,
      data.terms,
      data.curricula,
      data.programs,
      data.courses,
      data.sections,
      data.staff,
      data.assignments,
      data.policies,
    ].every(Array.isArray)
  )
    throw new Error(messages[data.reason ?? ''] ?? 'স্কুল সেটিংস পাওয়া যায়নি।');
  return data;
}
export async function writeWizardSetup(
  action: Action,
  payload: Record<string, unknown>,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) throw new Error('সেটআপ বন্ধ হয়েছে।');
  const response = await fetch(setupEndpoint, {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    signal,
    headers: {
      'content-type': 'application/json',
      'idempotency-key': 'school-wizard:' + crypto.randomUUID(),
    },
    body: JSON.stringify({ action, ...payload }),
  });
  const data = await readBasicJson<{ ok: boolean; reason?: string }>(response);
  if (!response.ok || !data.ok)
    throw new Error(messages[data.reason ?? ''] ?? 'সংরক্ষণ করা যায়নি। আবার চেষ্টা করুন।');
}

export function wizardReadiness(s: Setup): boolean[] {
  const academic = s.years.some((y) => s.terms.some((t) => t.yearId === y.id));
  return [
    // School name is prefilled by provisioning; the wizard still allows verification.
    Boolean(s.school.trim() && s.campus.trim()),
    academic,
    s.programs.some((p) => p.grades.length > 0),
    s.courses.length > 0,
    s.programs.some((p) => p.grades.length > 0) &&
      s.programs.every((p) =>
        p.grades.every((g) => s.sections.some((x) => x.programId === p.id && x.gradeId === g.id)),
      ),
    s.financeReady,
    Boolean(s.dailyPolicyId && s.staff.some((x) => x.loginLinked) && s.assignments.length),
    false,
  ];
}
export function firstWizardStep(s: Setup): number {
  // For a brand-new school, verify profile first even when provisioning supplied a name.
  if (s.years.length === 0) return 0;
  const index = wizardReadiness(s).findIndex((ready) => !ready);
  return index < 0 ? wizardStages.length - 1 : index;
}
export function onlyId<T extends { id: string }>(items: readonly T[]): string {
  return items.length === 1 ? (items[0]?.id ?? '') : '';
}
const dayMs = 86_400_000;
const isoDay = (timestamp: number): string => new Date(timestamp).toISOString().slice(0, 10);

export const maxWizardTerms = 12; // Existing signed setup command validates sequence 1..12.

export function termRanges(start: string, end: string, count: number) {
  const from = Date.parse(start + 'T00:00:00Z');
  const to = Date.parse(end + 'T00:00:00Z');
  const total = (to - from) / dayMs + 1;
  // Date.parse normalizes non-existent days (e.g. February 30); do not save them.
  if (
    !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/u.test(start) ||
    !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/u.test(end) ||
    !Number.isFinite(from) ||
    !Number.isFinite(to) ||
    isoDay(from) !== start ||
    isoDay(to) !== end ||
    !Number.isInteger(total) ||
    total < count ||
    total > 731 ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > maxWizardTerms
  )
    throw new Error('শিক্ষাবর্ষের তারিখ ও টার্ম সংখ্যা যাচাই করুন।');
  return Array.from({ length: count }, (_, i) => ({
    code: 'T' + (i + 1),
    name:
      count === 1
        ? 'পূর্ণ শিক্ষাবর্ষ'
        : (['প্রথম টার্ম', 'দ্বিতীয় টার্ম', 'তৃতীয় টার্ম'][i] ??
          `টার্ম ${(i + 1).toLocaleString('bn-BD')}`),
    sequence: i + 1,
    startsOn: isoDay(from + Math.floor((i * total) / count) * dayMs),
    endsOn: isoDay(from + (Math.floor(((i + 1) * total) / count) - 1) * dayMs),
  }));
}

export function termPlanMatches(
  existing: readonly { sequence: number; startsOn: string; endsOn: string }[],
  proposed: readonly { sequence: number; startsOn: string; endsOn: string }[],
): boolean {
  return existing.every((item) =>
    proposed.some(
      (next) =>
        next.sequence === item.sequence &&
        next.startsOn === item.startsOn &&
        next.endsOn === item.endsOn,
    ),
  );
}

export type WizardCommand = (action: Action, payload: Record<string, unknown>) => Promise<Setup>;

export const earlyGrades = ['Pre-Play', 'Play', 'Nursery', 'KG', 'LKG', 'UKG'];
export const regularGrades = Array.from({ length: 12 }, (_, i) => String(i + 1));
export const defaultGradeChoices = [
  ...earlyGrades,
  ...regularGrades,
  ...institutionPresets.flatMap((p) => [...p.grades]),
];

export function gradeKey(name: string): string {
  const normalized = name
    .normalize('NFKC')
    .trim()
    .toLocaleLowerCase()
    .replace(/[০-৯]/g, (digit) => String('০১২৩৪৫৬৭৮৯'.indexOf(digit)))
    .replace(/[\s_-]+/g, '');
  const aliases: Record<string, string> = {
    প্রিপ্লে: 'preplay',
    প্লে: 'play',
    নার্সারি: 'nursery',
    নারসারি: 'nursery',
    কেজি: 'kg',
    এলকেজি: 'lkg',
    ইউকেজি: 'ukg',
  };
  return aliases[normalized] ?? normalized;
}

export function sortedGradeNames(names: readonly string[]): string[] {
  const unique = new Map<string, string>();
  for (const raw of names) {
    const name = raw.trim();
    if (name && !unique.has(gradeKey(name))) unique.set(gradeKey(name), name);
  }
  const rank = (name: string) => {
    const key = gradeKey(name);
    const early = earlyGrades.findIndex((g) => gradeKey(g) === key);
    if (early >= 0) return early;
    return /^\d+$/.test(key) ? 10 + Number(key) : 100;
  };
  return [...unique.values()].sort(
    (a, b) => rank(a) - rank(b) || a.localeCompare(b, 'bn', { numeric: true }),
  );
}

/** Existing published programs retain their identities. Additional grades get a
 * separate additive program in the same curriculum, never a rewrite of old grades. */
export async function addWizardGrades(
  initial: Setup,
  curriculumId: string,
  requested: readonly string[],
  save: WizardCommand,
): Promise<{ state: Setup; addedProgram?: Setup['programs'][number] }> {
  if (
    !initial.canSetup ||
    !initial.singleCampus ||
    !initial.curricula.some((c) => c.id === curriculumId)
  )
    throw Error('পাঠ্যক্রম ও সেটআপের অনুমতি যাচাই করুন।');
  const names = sortedGradeNames(requested);
  if (!names.length || names.some((n) => n.length > 40))
    throw Error('শ্রেণির নাম ১–৪০ অক্ষরে লিখুন।');
  const existing = new Set(
    initial.programs
      .filter((p) => p.curriculumId === curriculumId)
      .flatMap((p) => p.grades.map((g) => gradeKey(g.name))),
  );
  const missing = names.filter((n) => !existing.has(gradeKey(n)));
  if (!missing.length) return { state: initial };
  if (missing.length > 20) throw Error('একবারে সর্বোচ্চ ২০টি নতুন শ্রেণি যোগ করুন।');
  const existingPrograms = new Set(initial.programs.map((p) => p.id));
  const hasProgram = initial.programs.some((p) => p.curriculumId === curriculumId);
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify([curriculumId, missing.map(gradeKey).sort()])),
  );
  const suffix = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 32);
  const state = await save('program', {
    code: hasProgram ? 'ADD-' + suffix : 'SCHOOL-' + curriculumId.replaceAll('-', '').slice(0, 12),
    name: hasProgram ? 'অতিরিক্ত শ্রেণি — ' + missing.join(', ').slice(0, 135) : 'স্কুল প্রোগ্রাম',
    curriculumId,
    grades: missing,
  });
  const addedProgram = state.programs.find(
    (p) =>
      !existingPrograms.has(p.id) &&
      p.curriculumId === curriculumId &&
      missing.every((n) => p.grades.some((g) => gradeKey(g.name) === gradeKey(n))),
  );
  if (!addedProgram) throw Error('নতুন শ্রেণি সংরক্ষণের প্রমাণ পাওয়া যায়নি। আবার চেষ্টা করুন।');
  return { state, addedProgram };
}

export async function addWizardSubjects(
  initial: Setup,
  curriculumId: string,
  requested: readonly { code?: string; name: string }[],
  save: WizardCommand,
): Promise<Setup> {
  if (
    !initial.canSetup ||
    !initial.singleCampus ||
    !initial.curricula.some((c) => c.id === curriculumId)
  )
    throw Error('পাঠ্যক্রম ও সেটআপের অনুমতি যাচাই করুন।');
  if (
    requested.some(
      (p) =>
        !p.name.trim() || p.name.trim().length > 160 || p.name.includes(String.fromCharCode(0)),
    )
  )
    throw Error('বিষয়ের নাম ১–১৬০ অক্ষরে লিখুন।');
  let state = initial;
  for (const item of requested) {
    const name = item.name.trim();
    const key = subjectKey(name);
    if (state.courses.some((c) => c.curriculumId === curriculumId && subjectKey(c.name) === key))
      continue;
    const code = await generatedSubjectCode(curriculumId, name);
    state = await save('course', { code, name, curriculumId });
    if (!state.courses.some((c) => c.curriculumId === curriculumId && subjectKey(c.name) === key))
      throw Error('নতুন বিষয় সংরক্ষণ যাচাই হয়নি।');
  }
  return state;
}

/** Add only missing sections for the selected term/program/grade. Existing records and
 * names are preserved, including schools using a naming convention other than A/B/C. */
export async function createWizardSections(
  initial: Setup,
  input: {
    termId: string;
    programId: string;
    courseId: string;
    grades: readonly string[];
    count: number;
    capacity: number;
    sectionNames?: readonly string[];
    /** Optional labels on a section; structured shift/group scheduling is a later migration. */
    groupName?: string;
    shiftName?: string;
  },
  save: WizardCommand,
): Promise<Setup> {
  let state = initial;
  const program = state.programs.find((p) => p.id === input.programId);
  if (
    !program ||
    !state.terms.some((t) => t.id === input.termId) ||
    !state.courses.some(
      (c) => c.id === input.courseId && c.curriculumId === program.curriculumId,
    ) ||
    !Number.isInteger(input.capacity) ||
    input.capacity < 1 ||
    input.capacity > 500 ||
    !Number.isInteger(input.count) ||
    input.count < 1 ||
    input.count > 26 ||
    !input.grades.length ||
    input.grades.some((g) => !program.grades.some((x) => x.id === g))
  )
    throw new Error('টার্ম, শ্রেণি, মূল বিষয় ও ধারণক্ষমতা নির্বাচন করুন।');
  const custom = input.sectionNames?.map((n) => n.trim()) ?? [];
  if (
    custom.length &&
    (custom.length > 26 ||
      custom.some((n) => !n || n.length > 60 || n.includes(String.fromCharCode(0))) ||
      new Set(custom.map(subjectKey)).size !== custom.length)
  )
    throw Error('১–২৬টি আলাদা শাখার নাম দিন (প্রতি নাম সর্বোচ্চ ৬০ অক্ষর)।');
  const labels = custom.length
    ? custom
    : Array.from({ length: input.count }, (_, i) => String.fromCharCode(65 + i));
  const groupName = input.groupName?.normalize('NFKC').trim().replace(/\s+/gu, ' ') ?? '';
  const shiftName = input.shiftName?.normalize('NFKC').trim().replace(/\s+/gu, ' ') ?? '';
  const forbidden = (value: string) =>
    value.length > 40 || [...value].some((character) => (character.codePointAt(0) ?? 0) < 32);
  if (forbidden(groupName) || forbidden(shiftName))
    throw Error('বিভাগ ও শিফটের নাম সর্বোচ্চ ৪০ অক্ষরে লিখুন।');
  const decorated = Boolean(groupName || shiftName);
  const sectionTitle = (grade: string, label: string) =>
    [
      grade + ' - ' + label,
      ...(groupName ? [groupName] : []),
      ...(shiftName ? [shiftName] : []),
    ].join(' · ');
  const selectedGrades = program.grades.filter((g) => input.grades.includes(g.id));
  if (
    selectedGrades.some((grade) =>
      labels.some((label) => sectionTitle(grade.name, label).length > 160),
    )
  )
    throw Error('শাখার নাম ১৬০ অক্ষরের মধ্যে রাখুন।');
  for (const grade of selectedGrades) {
    for (let attempt = 0; attempt < labels.length; attempt++) {
      const existing = state.sections.filter(
        (s) => s.termId === input.termId && s.programId === program.id && s.gradeId === grade.id,
      );
      if (
        !custom.length &&
        !decorated &&
        existing.filter((section) => !section.name.includes(' · ')).length >= input.count
      )
        break;
      // Pick a free explicit label; don't reinterpret or re-map a different section.
      const letter = labels.find(
        (l) =>
          !existing.some((s) => subjectKey(s.name) === subjectKey(sectionTitle(grade.name, l))),
      );
      if (!letter) break;
      const digest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(
          JSON.stringify([
            input.termId,
            grade.id,
            subjectKey(decorated ? sectionTitle(grade.name, letter) : letter),
          ]),
        ),
      );
      const suffix = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0'))
        .join('')
        .slice(0, 32);
      state = await save('section', {
        code:
          custom.length || decorated
            ? 'WS-' + suffix
            : 'W-' +
              input.termId.replaceAll('-', '').slice(0, 12) +
              '-' +
              grade.id.replaceAll('-', '').slice(0, 12) +
              '-' +
              letter,
        name: sectionTitle(grade.name, letter),
        termId: input.termId,
        courseId: input.courseId,
        programId: program.id,
        gradeId: grade.id,
        capacity: input.capacity,
      });
      if (
        state.sections.filter(
          (s) => s.termId === input.termId && s.programId === program.id && s.gradeId === grade.id,
        ).length <= existing.length
      )
        throw new Error('নতুন শাখা যাচাই করা যায়নি। পুনরায় চেষ্টা করুন।');
    }
  }
  return state;
}
