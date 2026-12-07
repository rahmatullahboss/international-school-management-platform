import { describe, expect, it } from 'vitest';
import type { Setup } from './basic-school-setup';
import {
  applySchoolYearSectionRollover,
  planSchoolYearSectionRollover,
  type RolloverInput,
} from './school-year-section-rollover';

const selection: RolloverInput = {
  sourceYearId: 'old-year',
  sourceTermId: 'old-last',
  targetYearId: 'new-year',
  targetTermId: 'new-first',
};
const base: Setup = {
  ok: true,
  school: 'School',
  campus: 'Campus',
  date: '2026-12-07',
  timezone: 'Asia/Dhaka',
  singleCampus: true,
  canSetup: true,
  canRoles: false,
  financeReady: false,
  dailyPolicyId: null,
  years: [
    { id: 'old-year', code: '2026', name: '2026', startsOn: '2026-01-01', endsOn: '2026-12-31' },
    { id: 'new-year', code: '2027', name: '2027', startsOn: '2027-01-01', endsOn: '2027-12-31' },
  ],
  terms: [
    {
      id: 'old-first',
      yearId: 'old-year',
      name: 'First 2026',
      sequence: 1,
      startsOn: '2026-01-01',
      endsOn: '2026-06-30',
    },
    {
      id: 'old-last',
      yearId: 'old-year',
      name: 'Second 2026',
      sequence: 2,
      startsOn: '2026-07-01',
      endsOn: '2026-12-31',
    },
    {
      id: 'new-first',
      yearId: 'new-year',
      name: 'First 2027',
      sequence: 1,
      startsOn: '2027-01-01',
      endsOn: '2027-06-30',
    },
  ],
  curricula: [{ id: 'general', name: 'General' }],
  programs: [
    {
      id: 'program',
      name: 'Primary',
      curriculumId: 'general',
      grades: [{ id: 'grade1', name: 'One' }],
    },
  ],
  courses: [{ id: 'bangla', name: 'Bangla', curriculumId: 'general' }],
  sections: [
    {
      id: 'section-old-A',
      name: 'One - A',
      yearId: 'old-year',
      termId: 'old-last',
      programId: 'program',
      gradeId: 'grade1',
      courseId: 'bangla',
      capacity: 30,
    },
    {
      id: 'section-old-B',
      name: 'One - B',
      yearId: 'old-year',
      termId: 'old-last',
      programId: 'program',
      gradeId: 'grade1',
      courseId: 'bangla',
      capacity: 35,
    },
    {
      id: 'section-early',
      name: 'Old first',
      yearId: 'old-year',
      termId: 'old-first',
      programId: 'program',
      gradeId: 'grade1',
      courseId: 'bangla',
      capacity: 25,
    },
  ],
  staff: [],
  assignments: [],
  policies: [],
  permissions: [],
  roles: [],
};

const copy = () => structuredClone(base);

describe('S06 explicit source-to-target section-only year rollover', () => {
  it('previews exactly the last old term into the first new term; no accidental student migration', () => {
    const s = copy();
    const before = structuredClone(s);
    const plan = planSchoolYearSectionRollover(s, selection);
    expect(plan).toMatchObject({ total: 2, existing: 0 });
    expect(plan.toCreate.map((task) => task.name)).toEqual(['One - A', 'One - B']);
    expect(plan.toCreate[0]?.payload).toMatchObject({
      termId: 'new-first',
      programId: 'program',
      gradeId: 'grade1',
      courseId: 'bangla',
      capacity: 30,
    });
    expect(plan.toCreate[0]?.payload.code).toMatch(/^YR-[A-Za-z0-9]{1,12}-[A-Za-z0-9]{1,12}$/);
    expect(s).toEqual(before);
    expect(JSON.stringify(plan)).not.toMatch(/studentId|staffId|enrollmentId|payment/i);
  });

  it('rejects unauthorized or multi-campus setup', () => {
    expect(() =>
      planSchoolYearSectionRollover({ ...copy(), canSetup: false }, selection),
    ).toThrow();
    expect(() =>
      planSchoolYearSectionRollover({ ...copy(), singleCampus: false }, selection),
    ).toThrow();
  });

  it('rejects wrong years, reversed chronological order and wrong term boundaries', () => {
    expect(() =>
      planSchoolYearSectionRollover(copy(), { ...selection, targetYearId: 'old-year' }),
    ).toThrow();
    expect(() =>
      planSchoolYearSectionRollover(copy(), { ...selection, sourceTermId: 'old-first' }),
    ).toThrow();
    const target = copy();
    target.terms[2]!.startsOn = '2027-02-01';
    expect(() => planSchoolYearSectionRollover(target, selection)).toThrow();
    const years = copy();
    years.years[1]!.startsOn = '2026-12-30';
    expect(() => planSchoolYearSectionRollover(years, selection)).toThrow();
    expect(() =>
      planSchoolYearSectionRollover(copy(), { ...selection, targetTermId: 'missing' }),
    ).toThrow();
  });

  it('refuses ambiguous or invalid old sections rather than making a partial plan', () => {
    const duplicate = copy();
    duplicate.sections[1]!.name = '  ONE   - B ';
    duplicate.sections[0]!.name = 'One - B';
    expect(() => planSchoolYearSectionRollover(duplicate, selection)).toThrow();
    for (const property of ['gradeId', 'programId', 'courseId'] as const) {
      const invalid = copy();
      invalid.sections[0]![property] = 'outside';
      expect(() => planSchoolYearSectionRollover(invalid, selection)).toThrow();
    }
    const invalid = copy();
    invalid.sections[0]!.capacity = 0;
    expect(() => planSchoolYearSectionRollover(invalid, selection)).toThrow();
    const tooMany = copy();
    tooMany.sections = Array.from({ length: 101 }, (_, i) => ({
      ...base.sections[0]!,
      id: `s-${i}`,
      name: `One ${i}`,
    }));
    expect(() => planSchoolYearSectionRollover(tooMany, selection)).toThrow();
  });

  it('skips an exact copied section, but blocks different capacity or class/subject with same name', () => {
    const s = copy();
    s.sections.push({
      ...s.sections[0]!,
      id: 'already',
      yearId: 'new-year',
      termId: 'new-first',
    });
    const plan = planSchoolYearSectionRollover(s, selection);
    expect(plan).toMatchObject({ total: 2, existing: 1 });
    expect(plan.toCreate.map((task) => task.name)).toEqual(['One - B']);
    s.sections.at(-1)!.capacity = 39;
    expect(() => planSchoolYearSectionRollover(s, selection)).toThrow();
    s.sections.at(-1)!.capacity = 30;
    s.sections.at(-1)!.courseId = 'other-course';
    expect(() => planSchoolYearSectionRollover(s, selection)).toThrow();
  });

  it('restarts safely after an interrupted canonical section write without duplicating saved sections', async () => {
    const s = copy();
    const original = structuredClone(s);
    const calls: { name: string; code: string; termId: string }[] = [];
    let interrupted = true;
    const read = (): Promise<Setup> => Promise.resolve(structuredClone(s));
    const update = (_state: Setup) => {
      expect(_state.ok).toBe(true);
    };
    const save = (
      payload: ReturnType<typeof planSchoolYearSectionRollover>['toCreate'][number]['payload'],
    ): Promise<void> => {
      if (interrupted && calls.length === 1) return Promise.reject(Error('Network interrupted'));
      calls.push({ name: payload.name, code: payload.code, termId: payload.termId });
      s.sections.push({
        id: 'copied-' + calls.length,
        name: payload.name,
        yearId: 'new-year',
        termId: payload.termId,
        programId: payload.programId,
        gradeId: payload.gradeId,
        courseId: payload.courseId,
        capacity: payload.capacity,
      });
      return Promise.resolve();
    };
    await expect(applySchoolYearSectionRollover(selection, read, save, update)).rejects.toThrow(
      'Network interrupted',
    );
    expect(calls).toHaveLength(1);
    expect(planSchoolYearSectionRollover(s, selection).toCreate).toHaveLength(1);
    interrupted = false;
    const result = await applySchoolYearSectionRollover(selection, read, save, update);
    expect(calls).toHaveLength(2);
    expect(result.sections.filter((section) => section.yearId === 'new-year')).toHaveLength(2);
    expect(planSchoolYearSectionRollover(result, selection).toCreate).toHaveLength(0);
    await applySchoolYearSectionRollover(selection, read, save, update);
    expect(calls).toHaveLength(2);
    expect(s.years).toEqual(original.years);
    expect(s.terms).toEqual(original.terms);
    expect(s.sections.filter((section) => section.yearId === 'old-year')).toEqual(
      original.sections.filter((section) => section.yearId === 'old-year'),
    );
  });

  it('stops before writes if the source has been altered during readback', async () => {
    const s = copy();
    let wrote = false;
    const read = (): Promise<Setup> => Promise.resolve({ ...s, singleCampus: false });
    await expect(
      applySchoolYearSectionRollover(
        selection,
        read,
        () => {
          wrote = true;
          return Promise.resolve();
        },
        () => {},
      ),
    ).rejects.toThrow();
    expect(wrote).toBe(false);
  });
});
