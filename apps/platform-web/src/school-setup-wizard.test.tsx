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
            id: 'year',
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
          state.curricula.push({ id: 'curriculum', name: String(b.name) });
          break;
        case 'program':
          state.programs.push({
            id: 'program',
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
        select.value = 'courseBN';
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
