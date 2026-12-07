import { describe, expect, it } from 'vitest';
import type { Setup } from '../../apps/platform-web/src/basic-school-setup';
import { addInstitutionTrack } from '../../apps/platform-web/src/school-institution-tracks';
import { institutionPresets, subjectKey } from '../../apps/platform-web/src/school-wizard-presets';
import {
  addWizardGrades,
  addWizardSubjects,
  createWizardSections,
  gradeKey,
  wizardReadiness,
  type WizardCommand,
} from '../../apps/platform-web/src/school-wizard-data';

/**
 * S12 source-level synthetic multi-institution acceptance matrix.
 * No network, database, real learners or Production credentials.
 */
function initial(): Setup {
  return {
    ok: true,
    school: 'Synthetic QA institution',
    campus: 'One campus',
    date: '2026-12-07',
    timezone: 'Asia/Dhaka',
    canSetup: true,
    canRoles: false,
    singleCampus: true,
    financeReady: false,
    dailyPolicyId: null,
    years: [
      {
        id: 'academic-year',
        name: '2026',
        code: 'AY-2026',
        startsOn: '2026-01-01',
        endsOn: '2026-12-31',
      },
    ],
    terms: [
      {
        id: 'academic-term',
        yearId: 'academic-year',
        name: 'Full year',
        sequence: 1,
        startsOn: '2026-01-01',
        endsOn: '2026-12-31',
      },
    ],
    curricula: [],
    programs: [],
    courses: [],
    sections: [],
    staff: [],
    assignments: [],
    policies: [],
    permissions: [],
    roles: [],
  };
}

function syntheticStore(initialState = initial()) {
  const state: Setup = structuredClone(initialState);
  const commands: { action: string; payload: Record<string, unknown> }[] = [];
  const codes = new Map<string, Set<string>>();
  let counter = 0;
  const save: WizardCommand = (action, payload) => {
    if (!['curriculum', 'program', 'course', 'section'].includes(action))
      throw Error('Out-of-scope synthetic writer');
    const code = String(payload.code);
    const seen = codes.get(action) ?? new Set<string>();
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,39}$/u.test(code) || seen.has(code))
      throw Error('Synthetic duplicate or invalid canonical source code');
    seen.add(code);
    codes.set(action, seen);
    commands.push({ action, payload: structuredClone(payload) });
    counter++;
    const hex = counter.toString(16);
    const id = hex.padStart(8, '0') + '-0000-4000-8000-' + hex.padStart(12, '0');
    if (action === 'curriculum') {
      state.curricula.push({ id, name: String(payload.name) });
    } else if (action === 'program') {
      const grades = payload.grades as string[];
      if (!Array.isArray(grades) || grades.length === 0) throw Error('Missing synthetic grades');
      state.programs.push({
        id,
        name: String(payload.name),
        curriculumId: String(payload.curriculumId),
        grades: grades.map((name, i) => ({ id: id + '-grade-' + i, name })),
      });
    } else if (action === 'course') {
      state.courses.push({
        id,
        name: String(payload.name),
        curriculumId: String(payload.curriculumId),
      });
    } else if (action === 'section') {
      const termId = String(payload.termId);
      const term = state.terms.find((item) => item.id === termId);
      if (!term) throw Error('Missing synthetic academic term');
      state.sections.push({
        id,
        name: String(payload.name),
        yearId: term.yearId,
        termId,
        programId: String(payload.programId),
        gradeId: String(payload.gradeId),
        courseId: String(payload.courseId),
        capacity: Number(payload.capacity),
      });
    }
    return Promise.resolve(structuredClone(state));
  };
  return { state, commands, save };
}

async function addSyntheticTrack(
  store: ReturnType<typeof syntheticStore>,
  preset: (typeof institutionPresets)[number],
): Promise<void> {
  const added = await addInstitutionTrack(store.state, preset.id, '', store.save);
  expect(added.suggestedGrades).toEqual([...preset.grades]);
  const curriculum = added.curriculum;
  const requestedGrade = preset.grades[0];
  if (!requestedGrade) throw Error('Empty institution preset');
  await addWizardGrades(store.state, curriculum.id, [requestedGrade], store.save);
  await addWizardSubjects(store.state, curriculum.id, [{ name: 'বাংলা' }], store.save);
  const program = store.state.programs.find(
    (p) =>
      p.curriculumId === curriculum.id &&
      p.grades.some((g) => gradeKey(g.name) === gradeKey(requestedGrade)),
  );
  const course = store.state.courses.find(
    (c) => c.curriculumId === curriculum.id && subjectKey(c.name) === subjectKey('বাংলা'),
  );
  if (!program || !course || !program.grades[0]) throw Error('Missing canonical synthetic plan');
  await createWizardSections(
    store.state,
    {
      termId: store.state.terms[0]!.id,
      programId: program.id,
      courseId: course.id,
      grades: [program.grades[0].id],
      sectionNames: ['A'],
      count: 1,
      capacity: 24,
    },
    store.save,
  );
}

describe('S12 synthetic institution acceptance matrix against canonical Wizard operations', () => {
  it.each(institutionPresets)(
    '$id — creates a scoped curriculum, one grade, subject and section with no unrelated writes',
    async (preset) => {
      const store = syntheticStore();
      await addSyntheticTrack(store, preset);
      const curriculum = store.state.curricula[0];
      expect(curriculum?.name).toBe(preset.name.normalize('NFKC'));
      expect(store.state.programs).toHaveLength(1);
      expect(store.state.courses).toHaveLength(1);
      expect(store.state.sections).toHaveLength(1);
      expect(store.state.programs[0]?.curriculumId).toBe(curriculum?.id);
      expect(store.state.courses[0]?.curriculumId).toBe(curriculum?.id);
      expect(store.state.sections[0]?.programId).toBe(store.state.programs[0]?.id);
      expect(store.state.sections[0]?.courseId).toBe(store.state.courses[0]?.id);
      expect(store.commands.map((item) => item.action)).toEqual([
        'curriculum',
        'program',
        'course',
        'section',
      ]);
      expect(store.commands[0]?.payload.code).toMatch(/^TRK-[a-f0-9]{32}$/u);
      expect(store.commands[2]?.payload.code).toMatch(/^SUB-[a-f0-9]{32}$/u);
      expect(store.commands[3]?.payload.code).toMatch(/^WS-[a-f0-9]{32}$/u);
    },
  );

  it('mixes all eight tracks in one school and resumes safely without changing earlier identities', async () => {
    const store = syntheticStore();
    const first = institutionPresets[0];
    await addSyntheticTrack(store, first);
    const original = structuredClone({
      curricula: store.state.curricula,
      programs: store.state.programs,
      courses: store.state.courses,
      sections: store.state.sections,
    });
    for (const preset of institutionPresets.slice(1)) await addSyntheticTrack(store, preset);
    expect(store.state.curricula).toHaveLength(institutionPresets.length);
    expect(store.state.programs).toHaveLength(institutionPresets.length);
    expect(store.state.courses).toHaveLength(institutionPresets.length);
    expect(store.state.sections).toHaveLength(institutionPresets.length);
    expect(new Set(store.state.curricula.map((x) => x.id)).size).toBe(institutionPresets.length);
    expect(new Set(store.state.courses.map((x) => x.id)).size).toBe(institutionPresets.length);
    expect(store.state.programs[0]).toEqual(original.programs[0]);
    expect(store.state.sections[0]).toEqual(original.sections[0]);
    expect(store.state.curricula[0]).toEqual(original.curricula[0]);
    expect(store.state.courses[0]).toEqual(original.courses[0]);
    expect(store.state.courses.every((item) => item.name === 'বাংলা')).toBe(true);
    expect(
      new Set(store.commands.filter((x) => x.action === 'course').map((x) => x.payload.code)).size,
    ).toBe(institutionPresets.length);
    expect(wizardReadiness(store.state).slice(0, 5)).toEqual([true, true, true, true, true]);
    const commandsBeforeRetry = store.commands.length;
    for (const preset of institutionPresets) await addSyntheticTrack(store, preset);
    expect(store.commands).toHaveLength(commandsBeforeRetry);
    expect(store.state.sections).toHaveLength(institutionPresets.length);
  });

  it('denies a school without setup rights or multicampus self-service with no writes', async () => {
    for (const forbidden of [{ canSetup: false }, { singleCampus: false }]) {
      const store = syntheticStore({ ...initial(), ...forbidden });
      await expect(addInstitutionTrack(store.state, 'noorani', '', store.save)).rejects.toThrow();
      expect(store.commands).toHaveLength(0);
    }
  });

  it('rejects a section containing a course from a different curriculum', async () => {
    const store = syntheticStore();
    for (const preset of institutionPresets.slice(0, 2)) await addSyntheticTrack(store, preset);
    const firstProgram = store.state.programs[0]!;
    const otherCourse = store.state.courses[1]!;
    const before = store.commands.length;
    await expect(
      createWizardSections(
        store.state,
        {
          termId: 'academic-term',
          programId: firstProgram.id,
          courseId: otherCourse.id,
          grades: [firstProgram.grades[0]!.id],
          sectionNames: ['B'],
          count: 1,
          capacity: 20,
        },
        store.save,
      ),
    ).rejects.toThrow();
    expect(store.commands).toHaveLength(before);
  });

  it('keeps a custom education track additive without rewriting the eight canonical presets', async () => {
    const store = syntheticStore();
    for (const preset of institutionPresets) await addSyntheticTrack(store, preset);
    const before = structuredClone(store.state);
    const added = await addInstitutionTrack(
      store.state,
      'custom',
      'বিশেষ   শিক্ষা শাখা',
      store.save,
    );
    expect(added.created).toBe(true);
    expect(added.curriculum.name).toBe('বিশেষ শিক্ষা শাখা');
    expect(store.state.programs).toEqual(before.programs);
    expect(store.state.courses).toEqual(before.courses);
    expect(store.state.sections).toEqual(before.sections);
    expect(store.state.curricula.slice(0, before.curricula.length)).toEqual(before.curricula);
  });
});
