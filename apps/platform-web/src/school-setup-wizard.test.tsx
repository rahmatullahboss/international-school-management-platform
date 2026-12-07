// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SchoolSetupExperience } from './school-setup-wizard';
import type { Setup } from './basic-school-setup';
let state: Setup;
let writes: string[];
let root: Root;
let host: HTMLDivElement;
const empty = (): Setup => ({
  ok: true,
  school: 'QA School',
  campus: 'Main',
  date: '2026-12-05',
  timezone: 'Asia/Dhaka',
  canSetup: true,
  singleCampus: true,
  canRoles: true,
  financeReady: true,
  dailyPolicyId: null,
  years: [],
  terms: [],
  curricula: [],
  programs: [],
  courses: [],
  sections: [],
  staff: [],
  assignments: [],
  policies: [],
  permissions: [],
  roles: [],
});
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  state = empty();
  writes = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
        'https://school.test',
      );
      if (url.pathname.endsWith('/branding'))
        return Promise.resolve(
          Response.json({
            ok: true,
            school: 'QA School',
            campus: 'Main',
            canEdit: false,
            palette: 'navy',
            revision: 1,
            logoJpeg: null,
          }),
        );
      if (!url.pathname.endsWith('/setup')) throw Error('Unexpected endpoint ' + url.pathname);
      if (init?.method !== 'POST') return Promise.resolve(Response.json(structuredClone(state)));
      if (typeof init.body !== 'string') throw Error('missing request body');
      const b = JSON.parse(init.body) as { action: string; [key: string]: unknown };
      if (!new Headers(init.headers).get('idempotency-key')?.startsWith('school-wizard:'))
        throw Error('missing idempotency key');
      writes.push(b.action);
      switch (b.action) {
        case 'year':
          state.years.push({
            id: state.years.length === 0 ? 'year' : 'year-' + (state.years.length + 1),
            name: String(b.name),
            code: String(b.code),
            startsOn: String(b.startsOn),
            endsOn: String(b.endsOn),
          });
          break;
        case 'term':
          state.terms.push({
            id: 'term' + writes.length,
            yearId: String(b.yearId),
            name: String(b.name),
            startsOn: String(b.startsOn),
            endsOn: String(b.endsOn),
            sequence: Number(b.sequence),
          });
          break;
        case 'curriculum':
          state.curricula.push({
            id:
              state.curricula.length === 0
                ? 'curriculum'
                : 'curriculum-' + (state.curricula.length + 1),
            name: String(b.name),
          });
          break;
        case 'program':
          state.programs.push({
            id: 'program-' + (state.programs.length + 1),
            curriculumId: String(b.curriculumId),
            name: String(b.name),
            grades: (b.grades as string[]).map((g) => ({ id: 'grade' + g, name: g })),
          });
          break;
        case 'course':
          state.courses.push({
            id: 'course' + String(b.code),
            name: String(b.name),
            curriculumId: String(b.curriculumId),
          });
          break;
        case 'section':
          state.sections.push({
            id: 'section' + writes.length,
            name: String(b.name),
            yearId: 'year',
            termId: String(b.termId),
            courseId: String(b.courseId),
            programId: String(b.programId),
            gradeId: String(b.gradeId),
            capacity: Number(b.capacity),
          });
          break;
        case 'policy':
          state.dailyPolicyId = 'policy';
          state.policies.push({ id: 'policy', name: 'Daily' });
          break;
        default:
          throw Error('Unexpected action ' + b.action);
      }
      return Promise.resolve(Response.json({ ok: true }));
    }),
  );
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 20));
}
async function click(label: string) {
  const button = Array.from(host.querySelectorAll('button')).find(
    (x) => x.textContent?.trim() === label,
  );
  if (!button) throw Error('Missing button ' + label);
  await act(async () => {
    button.click();
    await settle();
  });
}
async function render() {
  await act(async () => {
    root.render(<SchoolSetupExperience canFinance />);
    await settle();
  });
}
const next = () => click('সংরক্ষণ ও পরবর্তী ধাপ →');
function current() {
  return host.querySelector('.wizard-panel h2')?.textContent;
}
describe('guided school setup journey', () => {
  it('saves optional group and shift labels in the existing section workflow', async () => {
    state.years = [
      { id: 'year', name: '2026', code: 'AY-2026', startsOn: '2026-01-01', endsOn: '2026-12-31' },
    ];
    state.terms = [
      {
        id: 'term',
        name: 'Full year',
        yearId: 'year',
        startsOn: '2026-01-01',
        endsOn: '2026-12-31',
        sequence: 1,
      },
    ];
    state.curricula = [{ id: 'curriculum', name: 'General' }];
    state.programs = [
      {
        id: 'program-1',
        name: 'General',
        curriculumId: 'curriculum',
        grades: [{ id: 'grade1', name: '1' }],
      },
    ];
    state.courses = [{ id: 'courseBN', name: 'বাংলা', curriculumId: 'curriculum' }];
    await render();
    expect(current()).toBe('শ্রেণি-শাখা');
    const inputs = [
      ['যেমন: বিজ্ঞান, মানবিক, ব্যবসায় শিক্ষা', 'বিজ্ঞান'],
      ['যেমন: সকাল, দিন, বিকাল', 'সকাল'],
    ];
    for (const [placeholder, value] of inputs) {
      const input = host.querySelector('input[placeholder="' + placeholder + '"]');
      if (!input) throw Error('Missing section group/shift input');
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
          input,
          value,
        );
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await settle();
      });
    }
    await next();
    expect(current()).toBe('প্রাথমিক হিসাব');
    expect(state.sections.map((section) => section.name)).toEqual(['1 - A · বিজ্ঞান · সকাল']);
    expect(writes.filter((action) => action === 'section')).toHaveLength(1);
  });
  it('saves and advances through the actual ordered setup workflow with the existing API', async () => {
    await render();
    expect(current()).toBe('স্কুল পরিচিতি');
    expect(writes).toEqual([]);
    await next();
    expect(current()).toBe('শিক্ষাবর্ষ ও টার্ম');
    await next();
    expect(current()).toBe('শ্রেণি');
    expect(state.terms).toHaveLength(1);
    await click('প্রাথমিক (১–৫)');
    await next();
    expect(current()).toBe('বিষয়');
    expect(state.programs[0]?.grades).toHaveLength(5);
    await next();
    expect(current()).toBe('শ্রেণি-শাখা');
    expect(state.courses).toHaveLength(6);
    const select = Array.from(host.querySelectorAll('label'))
      .find((l) => l.textContent?.startsWith('শ্রেণি তালিকার প্রাথমিক বিষয়'))
      ?.querySelector('select');
    expect(select).toBeDefined();
    await act(async () => {
      if (select) {
        select.value = state.courses.find((course) => course.name === 'বাংলা')?.id ?? '';
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
      await settle();
    });
    await next();
    expect(current()).toBe('প্রাথমিক হিসাব');
    expect(state.sections).toHaveLength(5);
    await next();
    expect(current()).toBe('শিক্ষক ও হাজিরা');
    await next();
    expect(current()).toBe('চূড়ান্ত যাচাই');
    expect(state.dailyPolicyId).toBe('policy');
    expect(writes).toEqual([
      'year',
      'term',
      'curriculum',
      'program',
      ...Array.from({ length: 6 }, () => 'course'),
      ...Array.from({ length: 5 }, () => 'section'),
      'policy',
    ]);
    expect(host.textContent).toContain('আরও সেটআপ প্রয়োজন');
  });
  it('previews and saves twelve non-overlapping terms through the canonical setup action', async () => {
    await render();
    await next();
    expect(current()).toBe('শিক্ষাবর্ষ ও টার্ম');
    const select = Array.from(host.querySelectorAll('label'))
      .find((label) => label.textContent?.includes('কয়টি টার্ম প্রয়োজন?'))
      ?.querySelector('select');
    expect(select).toBeDefined();
    await act(async () => {
      if (select) {
        select.value = '12';
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
      await settle();
    });
    expect(host.querySelectorAll('[aria-label="টার্ম পরিকল্পনার প্রিভিউ"] p')).toHaveLength(12);
    await next();
    expect(current()).toBe('শ্রেণি');
    expect(state.terms).toHaveLength(12);
    expect(state.terms[0]?.startsOn).toBe('2026-01-01');
    expect(state.terms[11]?.endsOn).toBe('2026-12-31');
    expect(writes.filter((action) => action === 'term')).toHaveLength(12);
  });

  it('adds a new academic year without rewriting published prior-year dates', async () => {
    state.years = [
      { id: 'year', code: 'AY-2026', name: '2026', startsOn: '2026-01-01', endsOn: '2026-12-31' },
    ];
    state.terms = [
      {
        id: 'term',
        name: 'Full year',
        yearId: 'year',
        sequence: 1,
        startsOn: '2026-01-01',
        endsOn: '2026-12-31',
      },
    ];
    await render();
    const yearStep = Array.from(host.querySelectorAll('.wizard-steps button')).find((button) =>
      button.textContent?.includes('শিক্ষাবর্ষ'),
    );
    await act(async () => {
      yearStep?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await settle();
    });
    expect(current()).toBe('শিক্ষাবর্ষ ও টার্ম');
    await click('+ নতুন শিক্ষাবর্ষ যোগ করুন');
    const dates =
      host
        .querySelector('.wizard-panel .wizard-fields')
        ?.querySelectorAll<HTMLInputElement>('input[type="date"]') ?? [];
    expect(dates).toHaveLength(2);
    await act(async () => {
      for (const [input, value] of [
        [dates[0], '2027-01-01'],
        [dates[1], '2027-12-31'],
      ] as const) {
        if (!input) throw Error('Missing year date');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
          input,
          value,
        );
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
      await settle();
    });
    await next();
    expect(current()).toBe('শ্রেণি');
    expect(state.years).toHaveLength(2);
    expect(state.terms).toHaveLength(2);
    expect(state.years[0]).toEqual({
      id: 'year',
      code: 'AY-2026',
      name: '2026',
      startsOn: '2026-01-01',
      endsOn: '2026-12-31',
    });
    expect(state.terms[0]?.endsOn).toBe('2026-12-31');
    expect(state.years[1]?.startsOn).toBe('2027-01-01');
    expect(writes).toEqual(['year', 'term']);
  });

  it('safely resumes a partially created next year without duplicate year writes', async () => {
    state.years = [
      { id: 'year', code: 'AY-2026', name: '2026', startsOn: '2026-01-01', endsOn: '2026-12-31' },
      { id: 'year-2', code: 'AY-2027', name: '2027', startsOn: '2027-01-01', endsOn: '2027-12-31' },
    ];
    state.terms = [
      {
        id: 'term',
        name: 'Full year',
        yearId: 'year',
        sequence: 1,
        startsOn: '2026-01-01',
        endsOn: '2026-12-31',
      },
    ];
    await render();
    const yearStep = Array.from(host.querySelectorAll('.wizard-steps button')).find((button) =>
      button.textContent?.includes('শিক্ষাবর্ষ'),
    );
    await act(async () => {
      yearStep?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await settle();
    });
    await click('+ নতুন শিক্ষাবর্ষ যোগ করুন');
    const dates =
      host
        .querySelector('.wizard-panel .wizard-fields')
        ?.querySelectorAll<HTMLInputElement>('input[type="date"]') ?? [];
    await act(async () => {
      for (const [input, value] of [
        [dates[0], '2027-01-01'],
        [dates[1], '2027-12-31'],
      ] as const) {
        if (!input) throw Error('Missing year date');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
          input,
          value,
        );
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
      await settle();
    });
    await next();
    expect(current()).toBe('শ্রেণি');
    expect(writes).toEqual(['term']);
    expect(state.years).toHaveLength(2);
    expect(state.terms.find((term) => term.yearId === 'year-2')).toMatchObject({
      startsOn: '2027-01-01',
      endsOn: '2027-12-31',
    });
  });

  it('refuses to silently skip a conflicting saved term plan', async () => {
    state.years = [
      { id: 'year', code: 'AY-2026', name: '2026', startsOn: '2026-01-01', endsOn: '2026-12-31' },
    ];
    state.terms = [
      {
        id: 'term',
        name: 'Custom first term',
        yearId: 'year',
        sequence: 1,
        startsOn: '2026-01-01',
        endsOn: '2026-06-30',
      },
    ];
    await render();
    const yearStep = Array.from(host.querySelectorAll('.wizard-steps button')).find((button) =>
      button.textContent?.includes('শিক্ষাবর্ষ'),
    );
    await act(async () => {
      yearStep?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await settle();
    });
    expect(current()).toBe('শিক্ষাবর্ষ ও টার্ম');
    const select = Array.from(host.querySelectorAll('label'))
      .find((label) => label.textContent?.includes('কয়টি টার্ম প্রয়োজন?'))
      ?.querySelector('select');
    await act(async () => {
      if (select) {
        select.value = '2';
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
      await settle();
    });
    expect(host.textContent).toContain(
      'আগে সংরক্ষিত টার্মের তারিখের সঙ্গে নতুন পরিকল্পনা মিলছে না',
    );
    await next();
    expect(current()).toBe('শিক্ষাবর্ষ ও টার্ম');
    expect(writes).toEqual([]);
    expect(state.terms).toHaveLength(1);
    expect(state.terms[0]?.endsOn).toBe('2026-06-30');
  });

  it('adds preschool and custom grades from the section step without replacing existing grade identities', async () => {
    state.years = [
      { id: 'year', name: '2026', code: 'AY-2026', startsOn: '2026-01-01', endsOn: '2026-12-31' },
    ];
    state.terms = [
      {
        id: 'term',
        name: 'Full year',
        yearId: 'year',
        startsOn: '2026-01-01',
        endsOn: '2026-12-31',
        sequence: 1,
      },
    ];
    state.curricula = [{ id: 'curriculum', name: 'General' }];
    state.programs = [
      {
        id: 'original',
        name: 'Original',
        curriculumId: 'curriculum',
        grades: [
          { id: 'old-1', name: '1' },
          { id: 'old-10', name: '10' },
          { id: 'old-2', name: '2' },
        ],
      },
    ];
    state.courses = [{ id: 'courseBN', name: 'বাংলা', curriculumId: 'curriculum' }];
    const old = structuredClone(state.programs[0]);
    await render();
    expect(current()).toBe('শ্রেণি-শাখা');
    expect(
      Array.from(host.querySelectorAll('.wizard-choice span')).map((x) => x.textContent),
    ).toEqual(['1', '2', '10']);
    await click('+ নতুন শ্রেণি যোগ করুন (Pre-Play, Play, Nursery, KG)');
    expect(current()).toBe('শ্রেণি');
    await click('প্রাক-প্রাথমিক (Play–KG)');
    const input = host.querySelector<HTMLInputElement>('input[placeholder="যেমন: Reception"]');
    if (!input) throw Error('missing custom grade');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
        input,
        'Reception',
      );
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await settle();
    });
    await click('+ শ্রেণি যোগ করুন');
    await next();
    expect(current()).toBe('শ্রেণি-শাখা');
    expect(state.programs[0]).toEqual(old);
    expect(state.programs[1]?.grades.map((g) => g.name)).toEqual([
      'Pre-Play',
      'Play',
      'Nursery',
      'KG',
      'LKG',
      'UKG',
      'Reception',
    ]);
    expect(writes).toEqual(['program']);
    await next();
    expect(state.sections).toHaveLength(7);
    expect(state.sections.every((x) => x.programId === 'program-2')).toBe(true);
    expect(state.programs[0]).toEqual(old);
  });
  it('adds a Noorani class preset and a manually entered subject using canonical writes', async () => {
    await render();
    await next();
    await next();
    await click('নূরানী / মক্তব');
    await next();
    expect(current()).toBe('বিষয়');
    expect(state.programs[0]?.grades.map((g) => g.name)).toContain('নূরানী প্রথম');
    const input = host.querySelector<HTMLInputElement>('input[placeholder="যেমন: কুরআন শিক্ষা"]');
    if (!input) throw Error('missing subject input');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
        input,
        'নিজস্ব কুরআন শিক্ষা',
      );
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await settle();
    });
    await click('+ বিষয় যোগ করুন');
    expect(host.textContent).toContain('নিজস্ব কুরআন শিক্ষা');
    await next();
    expect(current()).toBe('শ্রেণি-শাখা');
    expect(state.courses.map((c) => c.name)).toContain('নিজস্ব কুরআন শিক্ষা');
  });
  it('adds a Noorani education track alongside the existing general school without replacing its classes', async () => {
    state.years = [
      { id: 'year', name: '2026', code: 'AY-2026', startsOn: '2026-01-01', endsOn: '2026-12-31' },
    ];
    state.terms = [
      {
        id: 'term',
        name: 'Full year',
        yearId: 'year',
        startsOn: '2026-01-01',
        endsOn: '2026-12-31',
        sequence: 1,
      },
    ];
    state.curricula = [{ id: 'curriculum', name: 'সাধারণ স্কুল' }];
    state.programs = [
      {
        id: 'program-1',
        name: 'General',
        curriculumId: 'curriculum',
        grades: [{ id: 'grade1', name: '1' }],
      },
    ];
    state.courses = [{ id: 'courseBN', name: 'বাংলা', curriculumId: 'curriculum' }];
    await render();
    expect(current()).toBe('শ্রেণি-শাখা');
    const gradeStep = Array.from(host.querySelectorAll('.wizard-steps button')).find(
      (button) => button.textContent?.includes('শ্রেণি') && !button.textContent?.includes('শাখা'),
    );
    await act(async () => {
      gradeStep?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await settle();
    });
    expect(current()).toBe('শ্রেণি');
    const trackChoice = host.querySelector('.wizard-info select');
    if (!trackChoice) throw Error('No track select');
    await act(async () => {
      (trackChoice as HTMLSelectElement).value = 'noorani';
      trackChoice.dispatchEvent(new Event('change', { bubbles: true }));
      await settle();
    });
    await click('+ শিক্ষাধারা যোগ করুন');
    // Track creation performs multiple signed requests; do not depend on an
    // unrelated fixed 20ms test-helper delay under parallel CI load.
    await vi.waitFor(() => expect(state.curricula, host.textContent ?? '').toHaveLength(2), {
      timeout: 5000,
    });
    expect(state.curricula[0]).toEqual({ id: 'curriculum', name: 'সাধারণ স্কুল' });
    expect(host.textContent).toContain('নূরানী প্রথম');
    await click('+ শিক্ষাধারা যোগ করুন');
    expect(writes.filter((name) => name === 'curriculum')).toHaveLength(1);
    await next();
    expect(current()).toBe('বিষয়');
    expect(state.programs[0]?.grades.map((grade) => grade.name)).toEqual(['1']);
    expect(state.programs[1]?.curriculumId).toBe('curriculum-2');
    expect(state.programs[1]?.grades.map((grade) => grade.name)).toContain('নূরানী প্রথম');
  });
  it('skips without mutating and preserves the existing advanced settings', async () => {
    await render();
    await click('পরে করব');
    expect(current()).toBe('শিক্ষাবর্ষ ও টার্ম');
    expect(writes).toEqual([]);
    await click('বিস্তারিত সেটিংস');
    expect(host.textContent).toContain('এক ক্লিকে ডিফল্ট সেটআপ');
    await click('সহজ সেটআপে ফিরুন');
    expect(current()).toBe('স্কুল পরিচিতি');
    expect(writes).toEqual([]);
  });
  it('keeps the previous safe settings view for multi-campus or role-only administrators', async () => {
    state.singleCampus = false;
    await render();
    expect(host.querySelector('.wizard-panel')).toBeNull();
    expect(host.textContent).toContain('যৌথ সেটিংস পরিবর্তন বন্ধ');
    expect(writes).toEqual([]);
  });
});
