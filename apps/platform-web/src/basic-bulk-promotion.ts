export interface BulkPromotionSection {
  id: string;
  name: string;
  year: string;
  yearId: string;
  programId: string;
  gradeId: string;
}

export interface BulkPromotionCandidate {
  id: string;
  rosterId: string;
  version: string;
  name: string;
  number: string;
  sectionId: string;
  programId: string;
  gradeId: string;
  roll: number;
  status: string;
  enrollmentStatus: string;
  leftOn: string | null;
}

export interface BulkPromotionEntry {
  student: BulkPromotionCandidate;
  targetRoll: number;
}

export function eligiblePromotionStudents(
  students: readonly BulkPromotionCandidate[],
  sourceSectionId: string,
): BulkPromotionCandidate[] {
  return students
    .filter(
      (s) =>
        s.sectionId === sourceSectionId &&
        s.status === 'active' &&
        s.enrollmentStatus === 'active' &&
        !s.leftOn,
    )
    .sort((a, b) => a.roll - b.roll || a.name.localeCompare(b.name));
}

export function bulkPromotionTargets(
  sections: readonly BulkPromotionSection[],
  sourceSection: BulkPromotionSection | undefined,
): BulkPromotionSection[] {
  if (!sourceSection) return [];
  return sections.filter(
    (s) =>
      s.id !== sourceSection.id &&
      s.programId === sourceSection.programId &&
      s.gradeId !== sourceSection.gradeId,
  );
}

export function defaultBulkPromotionRolls(
  candidates: readonly BulkPromotionCandidate[],
): Record<string, string> {
  const rolls: Record<string, string> = {};
  candidates.forEach((student, index) => {
    rolls[student.id] = String(index + 1);
  });
  return rolls;
}

export function validateBulkPromotionPlan(
  candidates: readonly BulkPromotionCandidate[],
  selectedIds: ReadonlySet<string>,
  rollInputs: Readonly<Record<string, string>>,
  targetSectionId: string,
  reason: string,
): { entries: BulkPromotionEntry[]; error?: string } {
  if (!targetSectionId) {
    return { entries: [], error: 'নতুন শ্রেণি / শাখা নির্বাচন করুন।' };
  }
  const trimmedReason = reason.trim();
  if (trimmedReason.length < 3 || trimmedReason.length > 500) {
    return { entries: [], error: 'প্রমোশনের কারণ ৩ থেকে ৫০০ অক্ষরের মধ্যে লিখুন।' };
  }
  const selected = candidates.filter((s) => selectedIds.has(s.id));
  if (selected.length === 0) {
    return { entries: [], error: 'অন্তত ১ জন শিক্ষার্থী নির্বাচন করুন।' };
  }
  const usedRolls = new Set<number>();
  const entries: BulkPromotionEntry[] = [];
  for (const student of selected) {
    const raw = (rollInputs[student.id] ?? '').trim();
    const targetRoll = Number(raw);
    if (
      !/^\d+$/u.test(raw) ||
      !Number.isSafeInteger(targetRoll) ||
      targetRoll < 1 ||
      targetRoll > 2147483647
    ) {
      return { entries: [], error: `${student.name}-এর নতুন রোল সঠিক ধনাত্মক সংখ্যা হতে হবে।` };
    }
    if (usedRolls.has(targetRoll)) {
      return {
        entries: [],
        error: `নতুন রোল ${targetRoll} একাধিক শিক্ষার্থীর জন্য দেওয়া হয়েছে।`,
      };
    }
    usedRolls.add(targetRoll);
    entries.push({ student, targetRoll });
  }
  return { entries };
}

export function bulkPromotionIdempotencyKey(
  studentId: string,
  rosterId: string,
  targetSectionId: string,
): string {
  return `bulk-promote:${studentId}:${rosterId}:${targetSectionId}`;
}
