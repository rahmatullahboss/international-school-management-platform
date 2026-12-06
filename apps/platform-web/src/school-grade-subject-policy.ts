import type { Setup } from './basic-school-setup';

/** Validation for proposed grade-specific allocations. This does not persist
 * anything; server-side tenancy, permission and historical checks are required. */
export type SubjectRequirement = 'required' | 'optional' | 'fourth' | 'elective';
export type GradeSubjectAllocation = {
  programId: string;
  gradeId: string;
  courseId: string;
  requirement: SubjectRequirement;
};
export type GradeSubjectRead = {
  mode: 'legacy-curriculum' | 'allocated';
  courses: Setup['courses'];
};

const requirements = new Set<SubjectRequirement>(['required', 'optional', 'fourth', 'elective']);
const key = (entry: GradeSubjectAllocation) =>
  [entry.programId, entry.gradeId, entry.courseId].join('|');

export function validateGradeSubjectDraft(
  data: Setup,
  entries: readonly GradeSubjectAllocation[],
): GradeSubjectAllocation[] {
  if (!data.canSetup || !data.singleCampus) throw Error('শ্রেণির বিষয় বরাদ্দের অনুমতি নেই।');
  if (!entries.length || entries.length > 100) throw Error('১–১০০টি বিষয় বরাদ্দ নির্বাচন করুন।');
  const seen = new Set<string>();
  const normalized: GradeSubjectAllocation[] = [];
  for (const entry of entries) {
    if (!requirements.has(entry.requirement)) throw Error('বিষয়ের ধরন নির্বাচন করুন।');
    const program = data.programs.find((item) => item.id === entry.programId);
    if (!program || !program.grades.some((grade) => grade.id === entry.gradeId))
      throw Error('নির্বাচিত শ্রেণি এই প্রোগ্রামের নয়।');
    if (
      !data.courses.some(
        (course) => course.id === entry.courseId && course.curriculumId === program.curriculumId,
      )
    )
      throw Error('বিষয়টি নির্বাচিত শ্রেণির পাঠ্যক্রমের নয়।');
    const identity = key(entry);
    if (seen.has(identity)) throw Error('একই শ্রেণিতে বিষয় পুনরাবৃত্তি হয়েছে।');
    seen.add(identity);
    normalized.push({ ...entry });
  }
  return normalized;
}

/** Legacy schools keep all same-curriculum subjects available until that grade
 * receives an explicit policy. Only draft selectors use this filtered result;
 * existing published timetable/exams must remain visible. */
export function availableGradeSubjects(
  data: Setup,
  programId: string,
  gradeId: string,
  allocations: readonly GradeSubjectAllocation[],
): GradeSubjectRead {
  const program = data.programs.find((item) => item.id === programId);
  if (!program || !program.grades.some((grade) => grade.id === gradeId))
    throw Error('শ্রেণি ও পাঠ্যক্রম যাচাই করুন।');
  const curriculumCourses = data.courses.filter(
    (course) => course.curriculumId === program.curriculumId,
  );
  const current = allocations.filter(
    (entry) => entry.programId === programId && entry.gradeId === gradeId,
  );
  if (!current.length) return { mode: 'legacy-curriculum', courses: curriculumCourses };
  const allowed = new Set(current.map((entry) => entry.courseId));
  return {
    mode: 'allocated',
    courses: curriculumCourses.filter((course) => allowed.has(course.id)),
  };
}
