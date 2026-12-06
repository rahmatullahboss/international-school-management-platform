import { describe, expect, it } from 'vitest';
import type { Setup } from './basic-school-setup';
import { addInstitutionTrack } from './school-institution-tracks';

function fixture(): Setup {
  return {
    ok: true,
    school: 'QA School',
    campus: 'Main',
    date: '2026-12-06',
    timezone: 'Asia/Dhaka',
    singleCampus: true,
    canSetup: true,
    canRoles: true,
    financeReady: false,
    dailyPolicyId: null,
    years: [],
    terms: [],
    curricula: [{ id: 'general', name: 'সাধারণ স্কুল' }],
    programs: [
      {
        id: 'school',
        name: 'General',
        curriculumId: 'general',
        grades: [{ id: 'one', name: '1' }],
      },
    ],
    courses: [{ id: 'bn', name: 'বাংলা', curriculumId: 'general' }],
    sections: [
      {
        id: 'section-1',
        name: '1 - A',
        yearId: 'y',
        termId: 't',
        programId: 'school',
        gradeId: 'one',
        courseId: 'bn',
        capacity: 50,
      },
    ],
    staff: [],
    assignments: [],
    policies: [],
    permissions: [],
    roles: [],
  };
}
describe('one institution, multiple independent education tracks', () => {
  it('adds Noorani alongside General without changing existing programs, subjects, sections or students', async () => {
    const s = fixture();
    const existing = structuredClone({
      programs: s.programs,
      courses: s.courses,
      sections: s.sections,
    });
    const codes: string[] = [];
    const save = (_: string, payload: Record<string, unknown>): Promise<Setup> => {
      codes.push(String(payload.code));
      s.curricula.push({ id: 'noorani', name: String(payload.name) });
      return Promise.resolve(structuredClone(s));
    };
    const first = await addInstitutionTrack(s, 'noorani', '', save);
    expect(first.created).toBe(true);
    expect(first.curriculum.id).toBe('noorani');
    expect(first.suggestedGrades).toContain('নূরানী প্রথম');
    expect(first.state).toMatchObject(existing);
    expect(codes[0]).toMatch(/^TRK-[a-f0-9]{32}$/);
    const second = await addInstitutionTrack(s, 'noorani', '', save);
    expect(second.created).toBe(false);
    expect(codes).toHaveLength(1);
    expect(s.curricula).toHaveLength(2);
  });

  it('supports independent optional QA and custom tracks, with deterministic scoped codes', async () => {
    const a = fixture();
    const b = fixture();
    const emitted: string[] = [];
    async function create(s: Setup, preset: string, name: string) {
      return addInstitutionTrack(s, preset, name, (_action, payload) => {
        emitted.push(String(payload.code));
        s.curricula.push({ id: String(payload.code), name: String(payload.name) });
        return Promise.resolve(structuredClone(s));
      });
    }
    await create(a, 'qaumi', '');
    await create(b, 'qaumi', '');
    await create(b, 'other', 'নিজস্ব   একাডেমি');
    expect(emitted[0]).toBe(emitted[1]);
    expect(emitted[2]).not.toBe(emitted[1]);
    expect(b.curricula[2]?.name).toBe('নিজস্ব একাডেমি');
    expect(b.programs).toHaveLength(1);
  });

  it('rejects unauthorized, multi-campus, blank and control-character names with zero writes', async () => {
    const s = fixture();
    let writes = 0;
    const save = (): Promise<Setup> => {
      writes++;
      return Promise.resolve(s);
    };
    s.canSetup = false;
    await expect(addInstitutionTrack(s, 'noorani', '', save)).rejects.toThrow('অনুমতি');
    s.canSetup = true;
    s.singleCampus = false;
    await expect(addInstitutionTrack(s, 'noorani', '', save)).rejects.toThrow('অনুমতি');
    s.singleCampus = true;
    await expect(addInstitutionTrack(s, 'other', ' ', save)).rejects.toThrow('নাম');
    await expect(addInstitutionTrack(s, 'other', 'a\u0000b', save)).rejects.toThrow('নাম');
    expect(writes).toBe(0);
  });

  it('fails closed when an apparent success has no verified curriculum', async () => {
    const s = fixture();
    await expect(addInstitutionTrack(s, 'noorani', '', () => Promise.resolve(s))).rejects.toThrow(
      'যাচাই',
    );
  });
});
