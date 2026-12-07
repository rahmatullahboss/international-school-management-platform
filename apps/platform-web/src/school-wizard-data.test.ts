import { describe, expect, it } from 'vitest';
import type { Setup } from './basic-school-setup';
import {
  addWizardGrades,
  addWizardSubjects,
  sortedGradeNames,
  createWizardSections,
  firstWizardStep,
  termRanges,
  termPlanMatches,
  maxWizardTerms,
  wizardReadiness,
} from './school-wizard-data';
const fixture: Setup = {
  ok: true,
  school: 'School',
  campus: 'Campus',
  date: '2026-12-05',
  timezone: 'Asia/Dhaka',
  canSetup: true,
  singleCampus: true,
  canRoles: true,
  financeReady: true,
  dailyPolicyId: null,
  years: [
    { id: 'year', name: '2026', code: 'AY-2026', startsOn: '2026-01-01', endsOn: '2026-12-31' },
  ],
  terms: [
    {
      id: 'term',
      name: 'Full year',
      yearId: 'year',
      startsOn: '2026-01-01',
      endsOn: '2026-12-31',
      sequence: 1,
    },
  ],
  curricula: [{ id: 'curriculum', name: 'General' }],
  programs: [
    {
      id: 'program',
      name: 'School',
      curriculumId: 'curriculum',
      grades: [
        { id: 'grade1', name: '1' },
        { id: 'grade2', name: '2' },
      ],
    },
  ],
  courses: [{ id: 'course', name: 'বাংলা', curriculumId: 'curriculum' }],
  sections: [],
  staff: [],
  assignments: [],
  policies: [],
  permissions: [],
  roles: [],
};
describe('school guided setup helpers', () => {
  it('starts at the missing class section step instead of asking for existing settings again', () => {
    expect(firstWizardStep(fixture)).toBe(4);
    expect(wizardReadiness(fixture).slice(0, 6)).toEqual([true, true, true, true, false, true]);
    expect(firstWizardStep({ ...fixture, years: [], terms: [] })).toBe(0);
  });
  it('creates consecutive inclusive term dates including leap day and rejects invalid dates', () => {
    const terms = termRanges('2024-01-01', '2024-12-31', 3);
    expect(terms[0]?.startsOn).toBe('2024-01-01');
    expect(terms[2]?.endsOn).toBe('2024-12-31');
    for (let i = 1; i < terms.length; i++)
      expect(Date.parse(terms[i]!.startsOn) - Date.parse(terms[i - 1]!.endsOn)).toBe(86400000);
    expect(() => termRanges('2026-12-31', '2026-01-01', 2)).toThrow();
  });
  it('supports 1–12 terms in an inclusive leap year, preserving valid existing terms', () => {
    const plan = termRanges('2024-01-01', '2024-12-31', maxWizardTerms);
    expect(plan).toHaveLength(12);
    expect(plan[0]?.startsOn).toBe('2024-01-01');
    expect(plan[11]?.endsOn).toBe('2024-12-31');
    expect(plan[3]?.name).toBe('টার্ম ৪');
    for (let i = 1; i < plan.length; i++)
      expect(Date.parse(plan[i]!.startsOn) - Date.parse(plan[i - 1]!.endsOn)).toBe(86400000);
    expect(termPlanMatches([plan[0]!], plan)).toBe(true);
    expect(termPlanMatches([{ ...plan[0]!, endsOn: '2024-02-29' }], plan)).toBe(false);
    expect(() => termRanges('2024-01-01', '2024-12-31', 13)).toThrow();
    expect(() => termRanges('2024-01-01', '2024-12-31', 0)).toThrow();
    expect(() => termRanges('2024-02-30', '2024-12-31', 2)).toThrow();
    expect(() => termRanges('2024-01-01', '2024-02-31', 2)).toThrow();
  });
  it('sorts preschool, Bengali/numeric and custom grades, and preserves old program on additive creation', async () => {
    expect(
      sortedGradeNames(['10', '2', '1', 'প্লে', 'Play', 'Nursery', 'Pre-Play', 'KG', '২']),
    ).toEqual(['Pre-Play', 'প্লে', 'Nursery', 'KG', '1', '2', '10']);
    const s = structuredClone(fixture);
    const before = structuredClone(s.programs);
    const calls: Record<string, unknown>[] = [];
    const save = (_: string, payload: Record<string, unknown>): Promise<Setup> => {
      calls.push(payload);
      s.programs.push({
        id: 'additional',
        name: String(payload.name),
        curriculumId: String(payload.curriculumId),
        grades: (payload.grades as string[]).map((g) => ({ id: 'new-' + g, name: g })),
      });
      return Promise.resolve(structuredClone(s));
    };
    const result = await addWizardGrades(
      s,
      'curriculum',
      ['1', '২', 'Nursery', 'Play', 'প্লে', 'Custom'],
      save,
    );
    expect(result.addedProgram?.grades.map((g) => g.name)).toEqual(['Play', 'Nursery', 'Custom']);
    expect(s.programs.slice(0, 1)).toEqual(before);
    expect(calls).toHaveLength(1);
    await addWizardGrades(s, 'curriculum', ['1', '২', 'Nursery', 'Play', 'প্লে', 'Custom'], save);
    expect(calls).toHaveLength(1);
    expect(firstWizardStep(s)).toBe(4);
  });
  it('adds selected madrasa and custom subjects without duplicates or touching other curricula', async () => {
    const s = structuredClone(fixture);
    const calls: Record<string, unknown>[] = [];
    const save = (_: string, payload: Record<string, unknown>): Promise<Setup> => {
      calls.push(payload);
      s.courses.push({
        id: 'new-' + calls.length,
        name: String(payload.name),
        curriculumId: String(payload.curriculumId),
      });
      return Promise.resolve(structuredClone(s));
    };
    const items = [
      { code: 'AR', name: 'আরবি' },
      { name: 'কুরআন শিক্ষা' },
      { name: '  কুরআন   শিক্ষা ' },
      { name: 'বাংলা' },
    ];
    await addWizardSubjects(s, 'curriculum', items, save);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.code).toMatch(/^SUB-[a-f0-9]{32}$/);
    await addWizardSubjects(s, 'curriculum', items, save);
    expect(calls).toHaveLength(2);
    await expect(addWizardSubjects(s, 'other-curriculum', items, save)).rejects.toThrow();
  });
  it('keeps identical preset subjects isolated across curricula with tenant-wide unique codes', async () => {
    const s = structuredClone(fixture);
    s.curricula.push({ id: 'curriculum-two', name: 'Madrasa' });
    const codes = new Set<string>(['BN', 'AR']);
    const generated: string[] = [];
    const save = (_: string, payload: Record<string, unknown>): Promise<Setup> => {
      const code = String(payload.code);
      if (codes.has(code)) throw Error('tenant-wide course-key conflict');
      codes.add(code);
      generated.push(code);
      s.courses.push({
        id: 'subject-' + generated.length,
        name: String(payload.name),
        curriculumId: String(payload.curriculumId),
      });
      return Promise.resolve(structuredClone(s));
    };
    const requested = [{ code: 'AR', name: 'আরবি' }];
    await addWizardSubjects(s, 'curriculum', requested, save);
    await addWizardSubjects(s, 'curriculum-two', requested, save);
    await addWizardSubjects(s, 'curriculum-two', [{ name: '  আরবি  ' }], save);
    expect(generated).toHaveLength(2);
    expect(generated.every((code) => /^SUB-[a-f0-9]{32}$/.test(code))).toBe(true);
    expect(new Set(generated).size).toBe(2);
    expect(s.courses[0]).toEqual(fixture.courses[0]);
  });
  it('supports named sections and standard counts greater than three without overwriting', async () => {
    const s = structuredClone(fixture);
    const calls: Record<string, unknown>[] = [];
    const save = (_: string, payload: Record<string, unknown>): Promise<Setup> => {
      calls.push(payload);
      s.sections.push({
        id: 's' + calls.length,
        name: String(payload.name),
        yearId: 'year',
        termId: String(payload.termId),
        courseId: String(payload.courseId),
        programId: String(payload.programId),
        gradeId: String(payload.gradeId),
        capacity: Number(payload.capacity),
      });
      return Promise.resolve(structuredClone(s));
    };
    const base = {
      termId: 'term',
      programId: 'program',
      courseId: 'course',
      grades: ['grade1'],
      count: 2,
      capacity: 40,
      sectionNames: ['গোলাপ', 'শাপলা'],
    };
    await createWizardSections(s, base, save);
    await createWizardSections(s, base, save);
    expect(s.sections.map((x) => x.name)).toEqual(['1 - গোলাপ', '1 - শাপলা']);
    expect(calls[0]?.code).toMatch(/^WS-[a-f0-9]{32}$/);
    await createWizardSections(
      s,
      { ...base, grades: ['grade2'], count: 5, sectionNames: [] },
      save,
    );
    expect(s.sections.map((x) => x.name)).toContain('2 - E');
    await expect(
      createWizardSections(s, { ...base, sectionNames: ['A', 'a'] }, save),
    ).rejects.toThrow();
  });
  it('adds optional group and shift labels without overwriting existing sections or changing schedule data', async () => {
    const state = structuredClone(fixture);
    const payloads: Record<string, unknown>[] = [];
    const save = (_action: string, payload: Record<string, unknown>): Promise<Setup> => {
      payloads.push(payload);
      state.sections.push({
        id: 'section-' + payloads.length,
        name: String(payload.name),
        yearId: 'year',
        termId: String(payload.termId),
        courseId: String(payload.courseId),
        programId: String(payload.programId),
        gradeId: String(payload.gradeId),
        capacity: Number(payload.capacity),
      });
      return Promise.resolve(structuredClone(state));
    };
    const base = {
      termId: 'term',
      programId: 'program',
      courseId: 'course',
      grades: ['grade1'],
      count: 2,
      capacity: 40,
    };
    const science = { ...base, groupName: '  বিজ্ঞান  ', shiftName: ' সকাল ' };
    await createWizardSections(state, science, save);
    await createWizardSections(state, science, save);
    expect(state.sections.map((section) => section.name)).toEqual([
      '1 - A · বিজ্ঞান · সকাল',
      '1 - B · বিজ্ঞান · সকাল',
    ]);
    expect(payloads).toHaveLength(2);
    expect(payloads[0]?.code).toMatch(/^WS-[a-f0-9]{32}$/);
    await createWizardSections(state, { ...base, groupName: 'মানবিক', shiftName: 'বিকাল' }, save);
    expect(state.sections.map((section) => section.name)).toContain('1 - A · মানবিক · বিকাল');
    expect(state.sections).toHaveLength(4);
    await createWizardSections(state, base, save);
    expect(state.sections.map((section) => section.name)).toContain('1 - A');
    expect(state.sections).toHaveLength(6);
    await expect(
      createWizardSections(state, { ...base, groupName: 'ব'.repeat(41) }, save),
    ).rejects.toThrow('৪০');
    await expect(
      createWizardSections(state, { ...base, shiftName: 'সকাল\u0001বিকাল' }, save),
    ).rejects.toThrow('৪০');
    expect(state.sections).toHaveLength(6);
  });
  it('creates only missing sections and never repeats a successful existing section', async () => {
    const s = structuredClone(fixture);
    const calls: Record<string, unknown>[] = [];
    const save = (_: string, payload: Record<string, unknown>): Promise<Setup> => {
      calls.push(payload);
      s.sections.push({
        id: 's' + calls.length,
        name: String(payload.name),
        yearId: 'year',
        termId: String(payload.termId),
        courseId: String(payload.courseId),
        programId: String(payload.programId),
        gradeId: String(payload.gradeId),
        capacity: Number(payload.capacity),
      });
      return Promise.resolve(structuredClone(s));
    };
    const draft = {
      termId: 'term',
      programId: 'program',
      courseId: 'course',
      grades: ['grade1', 'grade2'],
      count: 2,
      capacity: 40,
    };
    await createWizardSections(s, draft, save);
    expect(calls).toHaveLength(4);
    await createWizardSections(s, draft, save);
    expect(calls).toHaveLength(4);
    expect(s.sections.map((x) => x.name)).toEqual(['1 - A', '1 - B', '2 - A', '2 - B']);
    await expect(
      createWizardSections(s, { ...draft, courseId: 'another-school-course' }, save),
    ).rejects.toThrow();
    expect(calls).toHaveLength(4);
  });
});
