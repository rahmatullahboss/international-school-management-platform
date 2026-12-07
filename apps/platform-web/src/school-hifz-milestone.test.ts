import { describe, expect, it } from 'vitest';
import {
  buildHifzMilestones,
  hifzStages,
  hifzOralOutcomes,
  labelHifzOralOutcome,
  type HifzMilestoneInput,
} from './school-hifz-milestone';

const base: HifzMilestoneInput = {
  unit: 'juz',
  stage: 'new',
  first: 1,
  last: 30,
  batchSize: 5,
};

describe('S10 Hifz milestone planning without GPA or student records', () => {
  it('builds 30 juz blocks with exact inclusive boundaries and only unassessed oral defaults', () => {
    const plan = buildHifzMilestones(base);
    expect(plan).toHaveLength(6);
    expect(plan[0]).toMatchObject({ sequence: 1, first: 1, last: 5, oralOutcome: 'not-assessed' });
    expect(plan[5]).toMatchObject({ sequence: 6, first: 26, last: 30 });
    expect(JSON.stringify(plan)).not.toMatch(
      /gradePoint|gpa|studentId|score|percentage|tenantId/iu,
    );
  });

  it('does not silently drop the final partial block', () => {
    const plan = buildHifzMilestones({ ...base, first: 3, last: 15, batchSize: 4 });
    expect(plan.map((item) => [item.first, item.last])).toEqual([
      [3, 6],
      [7, 10],
      [11, 14],
      [15, 15],
    ]);
  });

  it('supports all 114 surah in bounded groups without assuming a fixed Mushaf page count', () => {
    const plan = buildHifzMilestones({
      unit: 'surah',
      stage: 'recent-review',
      first: 1,
      last: 114,
      batchSize: 10,
    });
    expect(plan).toHaveLength(12);
    expect(plan.at(-1)).toMatchObject({ first: 111, last: 114, stage: 'recent-review' });
    expect(plan[0]?.unit).toBe('surah');
  });

  it('keeps old review separate from new memorization while using the same unit ranges', () => {
    const lesson = buildHifzMilestones(base);
    const revision = buildHifzMilestones({ ...base, stage: 'long-review' });
    expect(lesson.map((x) => [x.first, x.last])).toEqual(revision.map((x) => [x.first, x.last]));
    expect(lesson[0]?.stage).not.toBe(revision[0]?.stage);
  });

  it('never turns a missing oral assessment into a fail or a numeric grade', () => {
    expect(hifzStages.new).toContain('মুখস্থ');
    expect(labelHifzOralOutcome('not-assessed')).toBe('এখনো মৌখিক মূল্যায়ন হয়নি');
    expect(labelHifzOralOutcome('independent')).toContain('সহায়তা ছাড়া');
    expect(labelHifzOralOutcome('guided')).toContain('সহায়তা নিয়ে');
    expect(labelHifzOralOutcome('repeat')).toContain('অনুশীলন');
    expect(Object.keys(hifzOralOutcomes)).toHaveLength(4);
    expect(JSON.stringify(hifzOralOutcomes)).not.toMatch(/gpa|point|pass|fail/iu);
  });

  it('rejects invalid and malicious range/fraction/unknown stage inputs', () => {
    const invalid: HifzMilestoneInput[] = [
      { ...base, first: 0 },
      { ...base, last: 31 },
      { ...base, first: 21, last: 20 },
      { ...base, first: 1.5 },
      { ...base, last: Number.NaN },
      { ...base, batchSize: 0 },
      { ...base, batchSize: 11 },
      { ...base, batchSize: Number.POSITIVE_INFINITY },
      { ...base, unit: 'page' as 'juz' },
      { ...base, stage: 'assessment-published' as 'new' },
    ];
    for (const item of invalid) expect(() => buildHifzMilestones(item)).toThrow();
    expect(() => labelHifzOralOutcome('pass' as 'independent')).toThrow();
  });

  it('does not mutate a caller-supplied plan', () => {
    const before = structuredClone(base);
    buildHifzMilestones(base);
    expect(base).toEqual(before);
  });
});
