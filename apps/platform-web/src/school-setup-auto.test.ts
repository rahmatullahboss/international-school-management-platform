import { describe, expect, it } from 'vitest';
import {
  applySchoolAutoSetup,
  nextSchoolAutoSetupTask,
  schoolAutoSetupPreview,
  type SchoolAutoSetupState,
  type SchoolAutoSetupTask,
} from './school-setup-auto';

function blank(): SchoolAutoSetupState {
  return {
    date: '2026-12-05',
    canSetup: true,
    singleCampus: true,
    years: [],
    terms: [],
    curricula: [],
    programs: [],
    courses: [],
    policies: [],
    dailyPolicyId: null,
  };
}

function fixture() {
  let state = blank();
  const actions: string[] = [];
  return {
    get state() {
      return state;
    },
    set state(value: SchoolAutoSetupState) {
      state = value;
    },
    actions,
    read: (): Promise<SchoolAutoSetupState> => Promise.resolve(structuredClone(state)),
    write: (task: SchoolAutoSetupTask): Promise<void> => {
      actions.push(task.id);
      const payload = task.payload;
      switch (task.action) {
        case 'year':
          state.years.push({
            id: 'year-1',
            startsOn: String(payload.startsOn),
            endsOn: String(payload.endsOn),
          });
          break;
        case 'term':
          state.terms.push({ id: 'term-1', yearId: String(payload.yearId) });
          break;
        case 'curriculum':
          state.curricula.push({ id: 'curriculum-1', name: String(payload.name) });
          break;
        case 'program':
          state.programs.push({ id: 'program-1', curriculumId: String(payload.curriculumId) });
          break;
        case 'course':
          state.courses.push({
            id: 'course-' + String(payload.code),
            curriculumId: String(payload.curriculumId),
            name: String(payload.name),
          });
          break;
        case 'policy':
          state.policies.push({ id: 'policy-1', name: String(payload.name) });
          state.dailyPolicyId = 'policy-1';
          break;
        case 'policy-select':
          state.dailyPolicyId = String(payload.policyId);
          break;
      }
      return Promise.resolve();
    },
  };
}

describe('one-click default school setup using existing governed commands', () => {
  it('suggests only safe starter records, not fees, live sections, staffing or permissions', () => {
    const first = blank();
    expect(schoolAutoSetupPreview(first)).toContain('চলতি বছরের জানুয়ারি–ডিসেম্বর শিক্ষাবর্ষ');
    expect(nextSchoolAutoSetupTask(first)).toMatchObject({
      action: 'year',
      payload: {
        code: 'AY-2026',
        startsOn: '2026-01-01',
        endsOn: '2026-12-31',
      },
    });
    expect(schoolAutoSetupPreview(first).join(' ')).not.toMatch(/ফি|ক্যাশ|শিক্ষক|কর্মচারী/);
  });

  it('creates only missing canonical defaults, follows real parent IDs and is repeat-safe', async () => {
    const f = fixture();
    expect(await applySchoolAutoSetup(f)).toBe(11);
    expect(f.actions).toEqual([
      'year',
      'term',
      'curriculum',
      'program',
      'subject-BN',
      'subject-EN',
      'subject-MATH',
      'subject-SCI',
      'subject-ICT',
      'subject-SOC',
      'policy',
    ]);
    expect(f.state.courses).toHaveLength(6);
    expect(f.state.dailyPolicyId).toBe('policy-1');
    expect(await applySchoolAutoSetup(f)).toBe(0);
    expect(f.actions).toHaveLength(11);
  });

  it('generates scoped codes for every automatic preset without changing existing subject IDs', async () => {
    const f = fixture();
    await applySchoolAutoSetup(f);
    expect(f.state.courses).toHaveLength(6);
    expect(f.state.courses.every((course) => /^course-SUB-[a-f0-9]{32}$/.test(course.id))).toBe(
      true,
    );
    expect(new Set(f.state.courses.map((course) => course.id)).size).toBe(6);
    const before = structuredClone(f.state.courses);
    expect(await applySchoolAutoSetup(f)).toBe(0);
    expect(f.state.courses).toEqual(before);
  });
  it('does not overwrite existing years, subjects, or selected policy', async () => {
    const f = fixture();
    f.state = {
      ...blank(),
      years: [{ id: 'year-legacy', startsOn: '2026-07-01', endsOn: '2027-06-30' }],
      terms: [{ id: 'term-legacy', yearId: 'year-legacy' }],
      curricula: [{ id: 'curriculum-legacy', name: 'স্থানীয় পাঠ্যক্রম' }],
      programs: [{ id: 'program-legacy', curriculumId: 'curriculum-legacy' }],
      courses: [{ id: 'course-BN', curriculumId: 'curriculum-legacy', name: 'বাংলা' }],
      policies: [{ id: 'policy-legacy', name: 'বিদ্যমান' }],
      dailyPolicyId: 'policy-legacy',
    };
    expect(await applySchoolAutoSetup(f)).toBe(5);
    expect(f.actions).toEqual([
      'subject-EN',
      'subject-MATH',
      'subject-SCI',
      'subject-ICT',
      'subject-SOC',
    ]);
    expect(f.state.years).toHaveLength(1);
    expect(f.state.terms).toHaveLength(1);
    expect(f.state.policies).toHaveLength(1);
  });

  it('never guesses a parent for multiple curricula or policies', async () => {
    const f = fixture();
    f.state = {
      ...blank(),
      years: [
        { id: 'y1', startsOn: '2025-01-01', endsOn: '2025-12-31' },
        { id: 'y2', startsOn: '2026-01-01', endsOn: '2026-12-31' },
      ],
      curricula: [
        { id: 'c1', name: 'A' },
        { id: 'c2', name: 'B' },
      ],
      policies: [
        { id: 'p1', name: 'P' },
        { id: 'p2', name: 'Q' },
      ],
    };
    expect(schoolAutoSetupPreview(f.state)).toEqual([]);
    expect(await applySchoolAutoSetup(f)).toBe(0);
    expect(f.actions).toEqual([]);
  });

  it('requires setup permission and single-campus tenant without sending writes', async () => {
    const f = fixture();
    f.state.canSetup = false;
    await expect(applySchoolAutoSetup(f)).rejects.toThrow('অনুমতি');
    f.state.canSetup = true;
    f.state.singleCampus = false;
    await expect(applySchoolAutoSetup(f)).rejects.toThrow('অনুমতি');
    expect(f.actions).toHaveLength(0);
  });

  it('stops on failed action and resumes from actual server state without duplication', async () => {
    const f = fixture();
    let failed = false;
    const intermittent = {
      read: f.read,
      write: async (task: SchoolAutoSetupTask) => {
        if (!failed && task.id === 'subject-EN') {
          failed = true;
          throw Error('network unavailable');
        }
        return f.write(task);
      },
    };
    await expect(applySchoolAutoSetup(intermittent)).rejects.toThrow('network unavailable');
    expect(f.actions).toEqual(['year', 'term', 'curriculum', 'program', 'subject-BN']);
    expect(await applySchoolAutoSetup(f)).toBe(6);
    expect(f.state.courses).toHaveLength(6);
  });

  it('fails closed when the server does not reflect a successful mutation', async () => {
    const f = fixture();
    const write = async () => {};
    await expect(applySchoolAutoSetup({ read: f.read, write })).rejects.toThrow('পড়া যাচ্ছে না');
  });

  it('selects one existing policy rather than creating a new one', async () => {
    const f = fixture();
    f.state = {
      ...blank(),
      years: [{ id: 'y1', startsOn: '2026-01-01', endsOn: '2026-12-31' }],
      terms: [{ id: 't1', yearId: 'y1' }],
      curricula: [
        { id: 'c1', name: 'General' },
        { id: 'c2', name: 'Another' },
      ],
      policies: [{ id: 'p1', name: 'existing' }],
    };
    expect(await applySchoolAutoSetup(f)).toBe(1);
    expect(f.actions).toEqual(['policy-select']);
    expect(f.state.dailyPolicyId).toBe('p1');
  });
});
