// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BasicExamMarks } from './basic-exam-marks';
import type * as SchoolBranding from './basic-school-branding';

vi.mock('./basic-school-branding', async (importOriginal) => {
  const original = await importOriginal<typeof SchoolBranding>();
  return { ...original, usePrintBrand: () => ({ brand: undefined, error: '' }) };
});

const examId = '95000000-0000-4000-8000-000000000001';
const draftId = '95000000-0000-4000-8000-000000000008';
const subjectId = '95000000-0000-4000-8000-000000000002';
let root: Root;
let host: HTMLDivElement;
let marksStatus: number;
let examListAllowed: boolean;
let examDetailAllowed: boolean;
let componentAllowed: boolean;
let calls: Array<{ path: string; search: string; credentials: RequestCredentials | undefined }>;
const settle = () => new Promise((resolve) => setTimeout(resolve, 40));

async function render() {
  await act(async () => {
    root.render(<BasicExamMarks />);
    await settle();
  });
}
async function chooseExam() {
  const choice = host.querySelector('select');
  expect(choice).not.toBeNull();
  await act(async () => {
    if (!choice) return;
    choice.value = examId;
    choice.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
  });
}
function response(value: unknown, status = 200): Promise<Response> {
  return Promise.resolve(Response.json(value, { status }));
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  marksStatus = 403;
  examListAllowed = true;
  examDetailAllowed = true;
  componentAllowed = true;
  calls = [];
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const u = new URL(
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
        'https://school.example.test',
      );
      calls.push({ path: u.pathname, search: u.search, credentials: init?.credentials });
      if (u.pathname === '/auth/v1/academics/marks')
        return response(
          { ok: false, reason: marksStatus === 401 ? 'session-inactive' : 'permission-denied' },
          marksStatus,
        );
      if (u.pathname === '/auth/v1/academics/exams' && !u.search) {
        if (!examListAllowed) return response({ ok: false, reason: 'permission-denied' }, 403);
        return response({
          ok: true,
          canManage: true,
          canApprove: false,
          exams: [
            { id: examId, title: 'প্রকাশিত পরীক্ষা', section: 'ষষ্ঠ', state: 'published' },
            { id: draftId, title: 'খসড়া পরীক্ষা', section: 'ষষ্ঠ', state: 'draft' },
          ],
        });
      }
      if (u.pathname === '/auth/v1/academics/exams' && u.searchParams.get('view') === 'detail') {
        if (!examDetailAllowed) return response({ ok: false, reason: 'permission-denied' }, 403);
        return response({
          ok: true,
          examId,
          state: 'published',
          subjects: [{ id: subjectId, name: 'বাংলা', canWrite: false }],
        });
      }
      if (
        u.pathname === '/auth/v1/academics/component-marks' &&
        u.searchParams.get('examId') === examId &&
        !u.searchParams.has('subjectId')
      ) {
        if (!componentAllowed) return response({ ok: false, reason: 'permission-denied' }, 403);
        return response({
          ok: true,
          examId,
          mode: 'component',
          prepared: true,
          examVersion: 3,
          canApprove: true,
          final: false,
        });
      }
      throw Error('Unexpected request: ' + u.pathname + u.search);
    }),
  );
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe('S05 original native Owner AAL1 marks navigation', () => {
  it('uses authorized exam management when the legacy AAL2 marks listing denies, exposing only published component actions', async () => {
    await render();
    const select = host.querySelector('select');
    expect(select?.querySelector(`option[value="${examId}"]`)).not.toBeNull();
    expect(select?.querySelector(`option[value="${draftId}"]`)).toBeNull();
    await chooseExam();
    expect(host.textContent).toContain('গ্রেডিং নীতি অনুযায়ী নম্বর এন্ট্রি');
    expect(host.textContent).toContain('ফল প্রকাশের প্রস্তুতি যাচাই');
    expect(calls.filter((c) => c.path.endsWith('/exams'))).toHaveLength(2);
    expect(calls.every((c) => c.credentials === 'include')).toBe(true);
    expect(
      calls.every(
        (c) => c.path !== '/auth/v1/academics/component-marks' || c.search.includes('examId='),
      ),
    ).toBe(true);
  });

  it('does not use the fallback for expired or unauthenticated sessions', async () => {
    marksStatus = 401;
    await render();
    expect(host.textContent).toContain('পরীক্ষার তালিকা পাওয়া যায়নি।');
    expect(calls.filter((call) => call.path === '/auth/v1/academics/exams')).toHaveLength(0);
    expect(host.textContent).not.toContain('ফল প্রকাশের প্রস্তুতি যাচাই');
  });

  it('never presents a cross-role component result when the alternative exam list also denies access', async () => {
    examListAllowed = false;
    await render();
    expect(host.textContent).toContain('পরীক্ষার তালিকা পাওয়া যায়নি।');
    expect(host.querySelector('select')?.querySelectorAll('option')).toHaveLength(1);
    expect(host.textContent).not.toContain('ফল প্রকাশের প্রস্তুতি যাচাই');
  });

  it('fails closed when owner is denied exam detail even though the component mode is available', async () => {
    examDetailAllowed = false;
    await render();
    await chooseExam();
    expect(host.textContent).toContain('নম্বরের তথ্য পাওয়া যায়নি।');
    expect(host.textContent).not.toContain('ফল প্রকাশের প্রস্তুতি যাচাই');
  });

  it('does not infer approval permission from the allowed exam listing when component authorization denies', async () => {
    componentAllowed = false;
    await render();
    await chooseExam();
    expect(host.textContent).toContain('পরীক্ষার নম্বরের ধরন যাচাই করা যায়নি');
    expect(host.textContent).not.toContain('ফল প্রকাশের প্রস্তুতি যাচাই');
  });
});
