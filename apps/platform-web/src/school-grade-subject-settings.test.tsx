// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Setup } from './basic-school-setup';
import { SchoolGradeSubjectSettings } from './school-grade-subject-settings';

const fixture = (): Setup => ({
  ok: true,
  school: 'QA School',
  campus: 'Main',
  date: '2026-12-06',
  timezone: 'Asia/Dhaka',
  canSetup: true,
  singleCampus: true,
  canRoles: true,
  financeReady: false,
  dailyPolicyId: null,
  years: [],
  terms: [],
  curricula: [
    { id: 'curriculum-general', name: 'সাধারণ স্কুল' },
    { id: 'curriculum-noorani', name: 'নূরানী' },
  ],
  programs: [
    {
      id: 'program-general',
      name: 'সাধারণ',
      curriculumId: 'curriculum-general',
      grades: [
        { id: 'grade-one', name: 'প্রথম' },
        { id: 'grade-ten', name: 'দশম' },
      ],
    },
    {
      id: 'program-noorani',
      name: 'নূরানী',
      curriculumId: 'curriculum-noorani',
      grades: [{ id: 'grade-nursery', name: 'নূরানী শিশু' }],
    },
  ],
  courses: [
    { id: 'bangla', name: 'বাংলা', curriculumId: 'curriculum-general' },
    { id: 'math', name: 'গণিত', curriculumId: 'curriculum-general' },
    { id: 'arabic', name: 'আরবি', curriculumId: 'curriculum-noorani' },
  ],
  sections: [],
  staff: [],
  assignments: [],
  policies: [],
  permissions: [],
  roles: [],
});
let root: Root;
let host: HTMLDivElement;
let snapshot: Setup;
let writes: Array<{
  action: string;
  programId: string;
  gradeId: string;
  expectedVersion: number;
  assignments: { courseId: string; requirement: string }[];
}>;
let saved: Record<
  string,
  { version: number; assignments: { courseId: string; requirement: string }[] }
>;
const settle = () => new Promise((resolve) => setTimeout(resolve, 24));
function select(label: string) {
  return [...host.querySelectorAll('label')]
    .find((element) => element.textContent?.includes(label))
    ?.querySelector('select');
}
async function render() {
  await act(async () => {
    root.render(<SchoolGradeSubjectSettings initial={snapshot} />);
    await settle();
  });
}
async function changeSelect(element: HTMLSelectElement, value: string) {
  await act(async () => {
    element.value = value;
    element.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
  });
}
async function click(label: string) {
  const button = [...host.querySelectorAll('button')].find(
    (item) => item.textContent?.trim() === label,
  );
  if (!button) throw Error('Missing button: ' + label);
  await act(async () => {
    button.click();
    await settle();
  });
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  snapshot = fixture();
  writes = [];
  saved = {};
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
        'https://school.test',
      );
      if (url.pathname === '/auth/v1/school/setup')
        return Promise.resolve(Response.json(structuredClone(snapshot)));
      if (url.pathname !== '/auth/v1/school/grade-subjects')
        throw Error('Unexpected endpoint: ' + url.pathname);
      if (init?.method !== 'POST') {
        const programId = url.searchParams.get('programId') ?? '';
        const gradeId = url.searchParams.get('gradeId') ?? '';
        const program = snapshot.programs.find((item) => item.id === programId);
        const data = saved[programId + ':' + gradeId];
        const courses = snapshot.courses
          .filter((item) => item.curriculumId === program?.curriculumId)
          .map((item) => ({
            id: item.id,
            name: item.name,
            requirement: data?.assignments.find((a) => a.courseId === item.id)?.requirement ?? null,
          }));
        return Promise.resolve(
          Response.json({
            ok: true,
            programId,
            gradeId,
            mode: data ? 'allocated' : 'legacy-curriculum',
            version: data?.version ?? 0,
            courses,
          }),
        );
      }
      const key = new Headers(init.headers).get('idempotency-key');
      if (!key?.startsWith('school-grade-course:')) throw Error('Missing idempotency key');
      if (typeof init.body !== 'string') throw Error('Missing JSON body');
      const payload = JSON.parse(init.body) as (typeof writes)[number];
      writes.push(payload);
      const identity = payload.programId + ':' + payload.gradeId;
      const current = saved[identity];
      if (payload.expectedVersion !== (current?.version ?? 0)) {
        return Promise.resolve(
          Response.json({ ok: false, reason: 'revision-conflict' }, { status: 409 }),
        );
      }
      saved[identity] = {
        version: (current?.version ?? 0) + 1,
        assignments: structuredClone(payload.assignments),
      };
      return Promise.resolve(Response.json({ ok: true, version: saved[identity].version }));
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
describe('S04 grade-based subject allocation UI', () => {
  it('loads unchanged legacy policy, saves selected required/optional subjects, reloads version', async () => {
    await render();
    expect(host.textContent).toContain('পাঠ্যক্রমের সব বিষয়');
    const checkbox = [...host.querySelectorAll('input[type="checkbox"]')].find((input) =>
      input.parentElement?.textContent?.includes('বাংলা'),
    );
    if (!(checkbox instanceof HTMLInputElement)) throw Error('Bangla toggle missing');
    await act(async () => {
      checkbox.click();
      await settle();
    });
    const math = [...host.querySelectorAll('input[type="checkbox"]')].find((input) =>
      input.parentElement?.textContent?.includes('গণিত'),
    );
    if (!(math instanceof HTMLInputElement)) throw Error('Math toggle missing');
    await act(async () => {
      math.click();
      await settle();
    });
    const requirement = host.querySelector<HTMLSelectElement>(
      'select[aria-label="গণিত বিষয়ের ধরন"]',
    );
    if (!requirement) throw Error('requirement select missing');
    await changeSelect(requirement, 'optional');
    await click('বিষয় বরাদ্দ সংরক্ষণ');
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      action: 'set',
      programId: 'program-general',
      gradeId: 'grade-one',
      expectedVersion: 0,
    });
    expect(writes[0]?.assignments).toEqual([
      { courseId: 'bangla', requirement: 'required' },
      { courseId: 'math', requirement: 'optional' },
    ]);
    expect(host.textContent).toContain('Version 1');
    await click('বিষয় বরাদ্দ সংরক্ষণ');
    expect(writes[1]?.expectedVersion).toBe(1);
    expect(host.textContent).toContain('Version 2');
  });

  it('changes grade and curriculum without carrying another grade subject policy', async () => {
    await render();
    const grade = select('শ্রেণি / জামাত');
    if (!grade) throw Error('grade selector missing');
    await changeSelect(grade, 'grade-ten');
    expect(host.textContent).toContain('পাঠ্যক্রমের সব বিষয়');
    const program = select('প্রোগ্রাম / শিক্ষাধারা');
    if (!program) throw Error('program selector missing');
    await changeSelect(program, 'program-noorani');
    expect(host.textContent).toContain('আরবি');
    expect(host.textContent).not.toContain('গণিত');
    expect(writes).toHaveLength(0);
  });
  it('rejects role-only/multicampus setup without touching API or saving data', async () => {
    snapshot.singleCampus = false;
    await render();
    expect(host.textContent).toContain('অনুমতি নেই');
    expect(writes).toHaveLength(0);
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });
  it('refreshes outdated edits rather than overwriting changed policy', async () => {
    await render();
    const input = host.querySelector<HTMLInputElement>('input[type="checkbox"]');
    if (!input) throw Error('missing checkbox');
    await act(async () => {
      input.click();
      await settle();
    });
    saved['program-general:grade-one'] = {
      version: 9,
      assignments: [{ courseId: 'math', requirement: 'required' }],
    };
    await click('বিষয় বরাদ্দ সংরক্ষণ');
    expect(host.textContent).toContain('অন্য ব্যবহারকারী');
    expect(host.textContent).toContain('Version 9');
    expect(saved['program-general:grade-one']?.assignments[0]?.courseId).toBe('math');
  });
});
