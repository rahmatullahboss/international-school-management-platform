// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BasicSchoolSetup } from './basic-school-setup';
import type { SchoolAutoSetupState } from './school-setup-auto';

const seed = (): SchoolAutoSetupState => ({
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
});
let host: HTMLDivElement;
let root: Root;
let state: SchoolAutoSetupState;
let writes: { action: string; idempotency: string | null; code?: string }[];
let denial = false;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'confirm',
    vi.fn(() => true),
  );
  state = seed();
  writes = [];
  denial = false;
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
        'https://school.test',
      );
      if (url.pathname.endsWith('/branding')) {
        return Promise.resolve(
          Response.json({
            ok: true,
            editable: false,
            school: 'QA School',
            campus: 'QA Campus',
            logoJpeg: null,
            address: '',
            phone: '',
            email: '',
            schoolCode: '',
            motto: '',
            palette: 'navy',
            inkSaver: false,
            revision: 1,
          }),
        );
      }
      if (!url.pathname.endsWith('/setup')) throw Error('Unexpected read: ' + url.pathname);
      if (denial)
        return Promise.resolve(
          Response.json({ ok: false, reason: 'permission-denied' }, { status: 403 }),
        );
      if (init?.method !== 'POST') {
        return Promise.resolve(
          Response.json({
            ...structuredClone(state),
            ok: true,
            school: 'QA School',
            campus: 'QA Campus',
            timezone: 'Asia/Dhaka',
            canRoles: false,
            financeReady: false,
            sections: [],
            staff: [],
            assignments: [],
            permissions: [],
            roles: [],
          }),
        );
      }
      if (typeof init.body !== 'string') throw Error('Expected JSON body');
      const body = JSON.parse(init.body) as { action: string; [key: string]: unknown };
      writes.push({
        action: body.action,
        idempotency: new Headers(init.headers).get('idempotency-key'),
        ...(typeof body.code === 'string' ? { code: body.code } : {}),
      });
      switch (body.action) {
        case 'year':
          state.years.push({
            id: 'y1',
            startsOn: String(body.startsOn),
            endsOn: String(body.endsOn),
          });
          break;
        case 'term':
          state.terms.push({ id: 't1', yearId: String(body.yearId) });
          break;
        case 'curriculum':
          state.curricula.push({ id: 'c1', name: String(body.name) });
          break;
        case 'program':
          state.programs.push({
            id: 'p1',
            curriculumId: String(body.curriculumId),
            grades: (body.grades as string[]).map((grade) => ({
              id: 'grade-' + grade,
              name: grade,
            })),
          });
          break;
        case 'course':
          state.courses.push({
            id: 'course-' + String(body.code),
            curriculumId: String(body.curriculumId),
            name: String(body.name),
          });
          break;
        case 'policy':
          state.policies.push({ id: 'policy-1', name: String(body.name) });
          state.dailyPolicyId = 'policy-1';
          break;
        case 'policy-select':
          state.dailyPolicyId = String(body.policyId);
          break;
        default:
          throw Error('Unexpected auto action ' + body.action);
      }
      return Promise.resolve(Response.json({ ok: true, id: 'new-row' }));
    }),
  );
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => {
    root.unmount();
  });
  host.remove();
  vi.unstubAllGlobals();
});
async function render() {
  await act(async () => {
    root.render(<BasicSchoolSetup />);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}
describe('Default school setup mounted UI', () => {
  it('shows preview and creates defaults only after owner clicks/accepts', async () => {
    await render();
    const area = host.querySelector<HTMLElement>('[aria-label="ডিফল্ট স্কুল সেটআপ"]');
    expect(area).not.toBeNull();
    expect(area?.textContent).toContain('প্রস্তাবিত 6টি বিষয়');
    expect(writes).toHaveLength(0);
    const btn = Array.from(area?.querySelectorAll('button') ?? []).find((v) =>
      v.textContent?.includes('ডিফল্ট সেটআপ করুন'),
    );
    expect(btn).toBeDefined();
    await act(async () => {
      btn?.click();
      await new Promise((resolve) => setTimeout(resolve, 80));
    });
    expect(writes).toHaveLength(11);
    expect(new Set(writes.map((x) => x.idempotency)).size).toBe(11);
    expect(writes.every((x) => x.idempotency?.startsWith('school-defaults:'))).toBe(true);
    expect(state.courses).toHaveLength(6);
    expect(state.dailyPolicyId).toBe('policy-1');
    expect(host.textContent).toContain('11টি ডিফল্ট ধাপ সম্পন্ন');
    expect(host.textContent).toContain('প্রস্তাবিত ডিফল্টগুলো দেওয়া আছে');
  });
  it('auto-generates distinct subject codes for two curricula in Advanced Settings', async () => {
    state.curricula = [
      { id: 'c1', name: 'সাধারণ' },
      { id: 'c2', name: 'মাদ্রাসা' },
    ];
    await render();
    async function submitCourse(curriculumId: string) {
      const detail = Array.from(host.querySelectorAll('details')).find(
        (item) => item.querySelector(':scope > summary')?.textContent?.trim() === 'বিষয়',
      );
      if (!detail) throw new Error('subject form missing');
      const form = detail.querySelector('form');
      const curriculum = form?.querySelector('select[name="curriculumId"]');
      const preset = form?.querySelector('select:not([name])');
      if (!form || !curriculum || !preset) throw new Error('subject fields missing');
      await act(async () => {
        (curriculum as HTMLSelectElement).value = curriculumId;
        curriculum.dispatchEvent(new Event('change', { bubbles: true }));
        (preset as HTMLSelectElement).value = 'BN';
        preset.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(form.querySelector<HTMLInputElement>('input[name="code"]')?.value).toBe('');
      await act(async () => {
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await new Promise((resolve) => setTimeout(resolve, 40));
      });
    }
    await submitCourse('c1');
    await submitCourse('c2');
    const subjectWrites = writes.filter((item) => item.action === 'course');
    expect(subjectWrites).toHaveLength(2);
    expect(subjectWrites.map((item) => item.code)).toEqual([
      expect.stringMatching(/^SUB-[a-f0-9]{32}$/),
      expect.stringMatching(/^SUB-[a-f0-9]{32}$/),
    ]);
    expect(new Set(subjectWrites.map((item) => item.code)).size).toBe(2);
    expect(state.courses.map((course) => course.curriculumId)).toEqual(['c1', 'c2']);
  });
  it('does not send mutations if user rejects confirmation', async () => {
    await render();
    vi.mocked(confirm).mockReturnValueOnce(false);
    const btn = Array.from(host.querySelectorAll('button')).find(
      (v) => v.textContent?.trim() === 'ডিফল্ট সেটআপ করুন',
    );
    await act(async () => {
      btn?.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(writes).toEqual([]);
  });
  it('does not offer the button without permission or for shared multi-campus settings', async () => {
    state.canSetup = false;
    await render();
    expect(host.textContent).not.toContain('ডিফল্ট সেটআপ করুন');
    await act(async () => {
      state.canSetup = true;
      state.singleCampus = false;
      root.unmount();
      root = createRoot(host);
      root.render(<BasicSchoolSetup />);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(host.textContent).not.toContain('ডিফল্ট সেটআপ করুন');
    expect(writes).toHaveLength(0);
  });
});
