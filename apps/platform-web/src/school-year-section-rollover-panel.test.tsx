// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Setup } from './basic-school-setup';
import { SchoolYearSectionRollover } from './school-year-section-rollover-panel';

function school(): Setup {
  return {
    ok: true,
    school: 'School',
    campus: 'Campus',
    date: '2026-12-07',
    timezone: 'Asia/Dhaka',
    canSetup: true,
    singleCampus: true,
    canRoles: false,
    financeReady: false,
    dailyPolicyId: null,
    years: [
      { id: 'old-year', code: '2026', name: '2026', startsOn: '2026-01-01', endsOn: '2026-12-31' },
      { id: 'new-year', code: '2027', name: '2027', startsOn: '2027-01-01', endsOn: '2027-12-31' },
    ],
    terms: [
      {
        id: 'old-term',
        yearId: 'old-year',
        name: '2026 term',
        sequence: 1,
        startsOn: '2026-01-01',
        endsOn: '2026-12-31',
      },
      {
        id: 'new-term',
        yearId: 'new-year',
        name: '2027 term',
        sequence: 1,
        startsOn: '2027-01-01',
        endsOn: '2027-12-31',
      },
    ],
    curricula: [{ id: 'curriculum', name: 'General' }],
    programs: [
      {
        id: 'program',
        name: 'One',
        curriculumId: 'curriculum',
        grades: [{ id: 'grade', name: 'One' }],
      },
    ],
    courses: [{ id: 'course', name: 'Bangla', curriculumId: 'curriculum' }],
    sections: [
      {
        id: 'source-section',
        name: 'One - A',
        yearId: 'old-year',
        termId: 'old-term',
        courseId: 'course',
        programId: 'program',
        gradeId: 'grade',
        capacity: 30,
      },
    ],
    staff: [],
    assignments: [],
    policies: [],
    permissions: [],
    roles: [],
  };
}

let host: HTMLDivElement;
let root: Root;
let state: Setup;
let writes: Record<string, unknown>[];
let fetchMock: ReturnType<typeof vi.fn>;

function selectYear(select: HTMLSelectElement, value: string): void {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set?.call(select, value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  state = school();
  writes = [];
  fetchMock = vi.fn((_input: string, options?: RequestInit) => {
    if (options?.method === 'POST') {
      if (typeof options.body !== 'string') throw Error('Expected JSON');
      const body = JSON.parse(options.body) as Record<string, unknown>;
      if (
        body.action !== 'section' ||
        !new Headers(options.headers).get('idempotency-key')?.startsWith('school-wizard:')
      )
        throw Error('Expected canonical signed school section writer');
      writes.push(body);
      state.sections.push({
        id: 'new-section',
        name: String(body.name),
        yearId: 'new-year',
        termId: String(body.termId),
        programId: String(body.programId),
        gradeId: String(body.gradeId),
        courseId: String(body.courseId),
        capacity: Number(body.capacity),
      });
    }
    return Promise.resolve(Response.json(structuredClone(state)));
  });
  vi.stubGlobal('fetch', fetchMock);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root.render(
      <SchoolYearSectionRollover
        setup={state}
        onUpdated={(next) => {
          state = next;
        }}
      />,
    ),
  );
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe('S06 year section-only rollover screen', () => {
  it('requires explicit year choice, confirmation and only a signed section write', async () => {
    expect(host.querySelector('[aria-label="শিক্ষাবর্ষের শাখা স্থানান্তর পরিকল্পনা"]')).toBeNull();
    const selectors = host.querySelectorAll<HTMLSelectElement>('.wizard-rollover select');
    expect(selectors).toHaveLength(2);
    selectYear(selectors[0]!, 'old-year');
    selectYear(selectors[1]!, 'new-year');
    expect(host.textContent).toContain('নতুন কপি হবে ১টি');
    expect(host.textContent).toContain('শিক্ষার্থী');
    const button = Array.from(host.querySelectorAll('button')).find((item) =>
      item.textContent?.includes('শুধু শাখার কাঠামো কপি করুন'),
    );
    expect(button?.disabled).toBe(false);
    vi.stubGlobal(
      'confirm',
      vi.fn(() => false),
    );
    act(() => button?.click());
    expect(fetchMock).not.toHaveBeenCalled();
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true),
    );
    await act(async () => {
      button?.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      action: 'section',
      name: 'One - A',
      termId: 'new-term',
      courseId: 'course',
      programId: 'program',
      gradeId: 'grade',
      capacity: 30,
    });
    expect(writes[0]).not.toHaveProperty('studentId');
    expect(writes[0]).not.toHaveProperty('staffId');
    expect(host.textContent).toContain('নতুন টার্মে পাওয়া গেছে');
    expect(host.querySelectorAll('button')).toBeDefined();
    expect(state.sections.filter((section) => section.yearId === 'new-year')).toHaveLength(1);
  });

  it('never offers rollover for unauthorized or multi-campus accounts', () => {
    const forbidden = { ...school(), canSetup: false, singleCampus: false };
    act(() => root.render(<SchoolYearSectionRollover setup={forbidden} onUpdated={() => {}} />));
    expect(host.textContent).toContain('অনুমোদিত এক-ক্যাম্পাস');
    expect(host.querySelectorAll('select')).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
