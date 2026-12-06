import { schoolSetupDefaults, subjectPresets } from './school-setup-defaults';
import { generatedSubjectCode } from './school-subject-identity';
import { subjectKey } from './school-wizard-presets';

export type SchoolAutoSetupState = {
  date: string;
  canSetup: boolean;
  singleCampus: boolean;
  years: { id: string; startsOn: string; endsOn: string }[];
  terms: { id: string; yearId: string }[];
  curricula: { id: string; name: string }[];
  programs: { id: string; curriculumId: string; grades?: { id: string; name: string }[] }[];
  courses: { id: string; curriculumId: string; name: string }[];
  policies: { id: string; name: string }[];
  dailyPolicyId: string | null;
};

export type SchoolAutoSetupTask = {
  id: string;
  label: string;
  action: 'year' | 'term' | 'curriculum' | 'program' | 'course' | 'policy' | 'policy-select';
  payload: Record<string, unknown>;
};

function allowed(state: SchoolAutoSetupState): boolean {
  return state.canSetup && state.singleCampus;
}

/** Suggests a next *canonical* action. School-specific fees, attendance, staff and section
 * assignments, account security, and existing records are never modified. */
export function nextSchoolAutoSetupTask(
  state: SchoolAutoSetupState,
): SchoolAutoSetupTask | undefined {
  if (!allowed(state)) return undefined;
  const defaults = schoolSetupDefaults(state.date, state.years, state.terms.length);
  if (defaults.year) {
    return {
      id: 'year',
      label: 'শিক্ষাবর্ষ',
      action: 'year',
      payload: defaults.year,
    };
  }
  if (defaults.term && state.years.length === 1 && state.years[0]) {
    return {
      id: 'term',
      label: 'প্রথম টার্ম',
      action: 'term',
      payload: { ...defaults.term, yearId: state.years[0].id, sequence: 1 },
    };
  }
  if (state.curricula.length === 0) {
    return {
      id: 'curriculum',
      label: 'সাধারণ পাঠ্যক্রম',
      action: 'curriculum',
      payload: { ...defaults.curriculum, startsOn: state.date },
    };
  }
  // A multi-curriculum school must choose the parent itself, not guess.
  const onlyCurriculum = state.curricula.length === 1 ? state.curricula[0] : undefined;
  if (onlyCurriculum) {
    if (state.programs.length === 0) {
      return {
        id: 'program',
        label: 'শ্রেণি ১–১০-এর প্রস্তাবিত প্রোগ্রাম',
        action: 'program',
        payload: {
          code: defaults.program.code,
          name: defaults.program.name,
          curriculumId: onlyCurriculum.id,
          grades: defaults.program.grades.split(',').map((grade) => grade.trim()),
        },
      };
    }
    const existing = new Set(
      state.courses
        .filter((course) => course.curriculumId === onlyCurriculum.id)
        .map((course) => subjectKey(course.name)),
    );
    const subject = subjectPresets.find((preset) => !existing.has(subjectKey(preset.name)));
    if (subject) {
      return {
        id: 'subject-' + subject.code,
        label: 'বিষয়: ' + subject.name,
        action: 'course',
        payload: { code: subject.code, name: subject.name, curriculumId: onlyCurriculum.id },
      };
    }
  }
  if (state.dailyPolicyId === null) {
    if (state.policies.length === 1 && state.policies[0]) {
      return {
        id: 'policy-select',
        label: 'বিদ্যমান হাজিরা নীতি নির্বাচন',
        action: 'policy-select',
        payload: { policyId: state.policies[0].id },
      };
    }
    if (state.policies.length === 0) {
      return {
        id: 'policy',
        label: 'দৈনিক হাজিরা নীতি (উপস্থিত/অনুপস্থিত/ছুটি)',
        action: 'policy',
        payload: defaults.policy,
      };
    }
  }
  return undefined;
}

export function schoolAutoSetupPreview(state: SchoolAutoSetupState): string[] {
  if (!allowed(state)) return [];
  const tasks: string[] = [];
  if (state.years.length === 0) tasks.push('চলতি বছরের জানুয়ারি–ডিসেম্বর শিক্ষাবর্ষ');
  if ((state.years.length === 1 || state.years.length === 0) && state.terms.length === 0)
    tasks.push('প্রথম টার্ম (শিক্ষাবর্ষজুড়ে)');
  if (state.curricula.length === 0) tasks.push('সাধারণ পাঠ্যক্রম');
  if (state.curricula.length <= 1) {
    if (state.programs.length === 0) tasks.push('১–১০ শ্রেণির প্রস্তাবিত প্রোগ্রাম');
    const names = new Set(
      state.courses
        .filter(
          (course) =>
            state.curricula.length === 0 || course.curriculumId === state.curricula[0]?.id,
        )
        .map((course) => subjectKey(course.name)),
    );
    const missing = subjectPresets.filter((subject) => !names.has(subjectKey(subject.name)));
    if (missing.length) tasks.push('প্রস্তাবিত ' + missing.length + 'টি বিষয়');
  }
  if (state.dailyPolicyId === null && state.policies.length <= 1)
    tasks.push(
      state.policies.length === 1 ? 'বিদ্যমান হাজিরা নীতি নির্বাচন' : 'সাধারণ দৈনিক হাজিরা নীতি',
    );
  return tasks;
}

/** Re-read before every step: a lost response, retry, or concurrent change must not
 * blindly replay a mutation. Every save goes through the existing signed/idempotent API. */
export async function applySchoolAutoSetup(options: {
  read: () => Promise<SchoolAutoSetupState>;
  write: (task: SchoolAutoSetupTask) => Promise<void>;
  onProgress?: (completed: number, task: SchoolAutoSetupTask) => void;
}): Promise<number> {
  let completed = 0;
  const seen = new Set<string>();
  for (let attempt = 0; attempt < 15; attempt++) {
    const current = await options.read();
    if (!allowed(current)) throw new Error('এই স্কুলের সেটআপ পরিবর্তনের অনুমতি নেই।');
    const task = nextSchoolAutoSetupTask(current);
    if (!task) return completed;
    // Fail rather than looping after a purportedly successful write with no visible receipt.
    if (seen.has(task.id))
      throw new Error('সর্বশেষ সংরক্ষিত তথ্য পড়া যাচ্ছে না। পুনরায় যাচাই করুন।');
    seen.add(task.id);
    const resolvedTask =
      task.action === 'course'
        ? {
            ...task,
            payload: {
              ...task.payload,
              code: await generatedSubjectCode(
                String(task.payload.curriculumId),
                String(task.payload.name),
              ),
            },
          }
        : task;
    await options.write(resolvedTask);
    completed++;
    options.onProgress?.(completed, task);
  }
  throw new Error('সেটআপ অসম্পূর্ণ। বর্তমান তথ্য রিফ্রেশ করে আবার চেষ্টা করুন।');
}
