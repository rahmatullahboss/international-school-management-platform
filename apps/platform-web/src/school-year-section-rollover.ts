import type { Setup } from './basic-school-setup';

/**
 * S06 structural rollover only. No student promotion, staff assignment, bill,
 * attendance, timetable or published-year mutation occurs in this operation.
 */
export type RolloverInput = Readonly<{
  sourceYearId: string;
  sourceTermId: string;
  targetYearId: string;
  targetTermId: string;
}>;

export type SectionCarry = Readonly<{
  sourceSectionId: string;
  name: string;
  payload: {
    code: string;
    name: string;
    termId: string;
    programId: string;
    gradeId: string;
    courseId: string;
    capacity: number;
  };
}>;

export type RolloverPlan = Readonly<{
  total: number;
  existing: number;
  toCreate: readonly SectionCarry[];
}>;

function sectionName(value: string): string {
  return value.normalize('NFKC').trim().toLocaleLowerCase().replace(/\s+/gu, ' ');
}

export function planSchoolYearSectionRollover(
  setup: Setup,
  selection: RolloverInput,
): RolloverPlan {
  if (!setup.canSetup || !setup.singleCampus)
    throw Error('এই প্রতিষ্ঠানের শাখা স্থানান্তরের অনুমতি পাওয়া যায়নি।');
  const sourceYear = setup.years.find((year) => year.id === selection.sourceYearId);
  const targetYear = setup.years.find((year) => year.id === selection.targetYearId);
  const sourceTerm = setup.terms.find((term) => term.id === selection.sourceTermId);
  const targetTerm = setup.terms.find((term) => term.id === selection.targetTermId);
  if (!sourceYear || !targetYear || !sourceTerm || !targetTerm)
    throw Error('সংরক্ষিত শিক্ষাবর্ষ ও টার্ম নির্বাচন করুন।');
  if (
    sourceYear.id === targetYear.id ||
    sourceYear.endsOn >= targetYear.startsOn ||
    sourceTerm.yearId !== sourceYear.id ||
    targetTerm.yearId !== targetYear.id ||
    sourceTerm.endsOn !== sourceYear.endsOn ||
    targetTerm.startsOn !== targetYear.startsOn
  )
    throw Error('আগের শিক্ষাবর্ষের শেষ টার্ম এবং নতুন শিক্ষাবর্ষের প্রথম টার্ম নির্বাচন করুন।');

  const sourceSections = setup.sections
    .filter((section) => section.yearId === sourceYear.id && section.termId === sourceTerm.id)
    .sort((a, b) => a.name.localeCompare(b.name, 'bn') || a.id.localeCompare(b.id));
  if (!sourceSections.length) throw Error('আগের শিক্ষাবর্ষের শেষ টার্মে কোনো শাখা পাওয়া যায়নি।');
  if (sourceSections.length > 100)
    throw Error('একবারে সর্বোচ্চ ১০০টি শাখার কাঠামো স্থানান্তর করা যাবে।');

  const targetSections = setup.sections.filter(
    (section) => section.yearId === targetYear.id && section.termId === targetTerm.id,
  );
  const sourceNames = new Set<string>();
  const tasks: SectionCarry[] = [];
  let existing = 0;
  for (const section of sourceSections) {
    const identity = sectionName(section.name);
    if (!identity || section.name.length > 160 || sourceNames.has(identity))
      throw Error('আগের বছরের শাখার নাম অনন্য নয়; আগে ম্যানুয়ালি যাচাই করুন।');
    sourceNames.add(identity);
    const program = setup.programs.find((item) => item.id === section.programId);
    if (
      !program ||
      !section.gradeId ||
      !program.grades.some((grade) => grade.id === section.gradeId) ||
      !setup.courses.some(
        (course) => course.id === section.courseId && course.curriculumId === program.curriculumId,
      ) ||
      !Number.isInteger(section.capacity) ||
      section.capacity < 1 ||
      section.capacity > 500
    )
      throw Error('আগের শাখার পাঠ্যক্রম, শ্রেণি বা ধারণক্ষমতা যাচাই করা যায়নি।');

    const found = targetSections.filter((candidate) => sectionName(candidate.name) === identity);
    if (found.length > 1)
      throw Error('নতুন টার্মে একই নামে একাধিক শাখা আছে; অনুমান করে পরিবর্তন করা যাবে না।');
    if (found.length === 1) {
      const current = found[0];
      if (
        !current ||
        current.programId !== section.programId ||
        current.gradeId !== section.gradeId ||
        current.courseId !== section.courseId ||
        current.capacity !== section.capacity
      )
        throw Error('নতুন টার্মে একই নামে ভিন্ন শাখা পাওয়া গেছে; ম্যানুয়ালি যাচাই করুন।');
      existing++;
      continue;
    }
    const compactTerm = targetTerm.id.replaceAll('-', '').slice(0, 12);
    const compactSource = section.id.replaceAll('-', '').slice(0, 12);
    tasks.push({
      sourceSectionId: section.id,
      name: section.name,
      payload: {
        code: `YR-${compactTerm}-${compactSource}`,
        name: section.name,
        termId: targetTerm.id,
        programId: program.id,
        gradeId: section.gradeId,
        courseId: section.courseId,
        capacity: section.capacity,
      },
    });
  }
  return { total: sourceSections.length, existing, toCreate: tasks };
}

/**
 * Re-read before every signed write. A failed mid-flight attempt may be resumed;
 * exact matching destination sections are skipped, and conflicts stop further work.
 */
export async function applySchoolYearSectionRollover(
  selection: RolloverInput,
  read: () => Promise<Setup>,
  save: (payload: SectionCarry['payload']) => Promise<void>,
  update: (current: Setup) => void,
): Promise<Setup> {
  let state = await read();
  update(state);
  const initial = planSchoolYearSectionRollover(state, selection);
  for (let count = 0; count < initial.toCreate.length; count++) {
    const remaining = planSchoolYearSectionRollover(state, selection);
    const next = remaining.toCreate[0];
    if (!next) break;
    await save(next.payload);
    state = await read();
    update(state);
    const after = planSchoolYearSectionRollover(state, selection);
    if (after.toCreate.some((item) => item.sourceSectionId === next.sourceSectionId))
      throw Error('সংরক্ষিত শাখার প্রমাণ পাওয়া যায়নি। আবার যাচাই করুন।');
  }
  if (planSchoolYearSectionRollover(state, selection).toCreate.length > 0)
    throw Error('সব শাখা সংরক্ষণ হয়নি; আবার চালালে শুধু অসম্পূর্ণ শাখা যোগ হবে।');
  return state;
}
