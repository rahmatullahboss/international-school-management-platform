/**
 * S10 Hifz/oral *planning only*. These are institution-editable suggestions,
 * not a religious ruling or statutory exam scale. No GPA or numeric grade.
 * No actual student record is read, created, amended or published.
 */
export type HifzUnit = 'juz' | 'surah';
export type HifzStage = 'new' | 'recent-review' | 'long-review';
export type HifzOralOutcome = 'not-assessed' | 'independent' | 'guided' | 'repeat';

export type HifzMilestoneInput = Readonly<{
  unit: HifzUnit;
  stage: HifzStage;
  first: number;
  last: number;
  batchSize: number;
}>;

export type HifzMilestone = Readonly<{
  sequence: number;
  first: number;
  last: number;
  stage: HifzStage;
  unit: HifzUnit;
  oralOutcome: 'not-assessed';
}>;

const MAX_UNITS: Readonly<Record<HifzUnit, number>> = { juz: 30, surah: 114 };

export const hifzStages: Readonly<Record<HifzStage, string>> = {
  new: 'নতুন মুখস্থ (সাবাক)',
  'recent-review': 'সাম্প্রতিক পুনরাবৃত্তি',
  'long-review': 'পুরোনো অংশ পুনরাবৃত্তি',
};

export const hifzOralOutcomes: Readonly<Record<HifzOralOutcome, string>> = {
  'not-assessed': 'এখনো মৌখিক মূল্যায়ন হয়নি',
  independent: 'সহায়তা ছাড়া শুনিয়েছে',
  guided: 'সহায়তা নিয়ে শুনিয়েছে',
  repeat: 'পুনরায় অনুশীলন প্রয়োজন',
};

export function buildHifzMilestones(plan: HifzMilestoneInput): readonly HifzMilestone[] {
  if (!Object.hasOwn(MAX_UNITS, plan.unit) || !Object.hasOwn(hifzStages, plan.stage))
    throw Error('হিফজ পরিকল্পনার ধরন নির্বাচন করুন।');
  if (
    !Number.isSafeInteger(plan.first) ||
    !Number.isSafeInteger(plan.last) ||
    !Number.isSafeInteger(plan.batchSize) ||
    plan.first < 1 ||
    plan.last > MAX_UNITS[plan.unit] ||
    plan.first > plan.last ||
    plan.batchSize < 1 ||
    plan.batchSize > 10
  )
    throw Error('জুয/সূরা এবং ভাগের সংখ্যা যাচাই করুন।');
  const result: HifzMilestone[] = [];
  for (let first = plan.first; first <= plan.last; first += plan.batchSize) {
    result.push({
      sequence: result.length + 1,
      first,
      last: Math.min(first + plan.batchSize - 1, plan.last),
      unit: plan.unit,
      stage: plan.stage,
      oralOutcome: 'not-assessed',
    });
  }
  return result;
}

/**
 * Qualitative oral observations are independent from numerical GPA/marks.
 * Display only; signing these observations requires a future scoped writer.
 */
export function labelHifzOralOutcome(value: HifzOralOutcome): string {
  if (!Object.hasOwn(hifzOralOutcomes, value)) throw Error('অজানা মৌখিক মূল্যায়নের অবস্থা।');
  return hifzOralOutcomes[value];
}
