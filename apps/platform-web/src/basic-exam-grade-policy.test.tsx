// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BasicExamGradePolicy } from './basic-exam-grade-policy';

const examId = '97000000-0000-4000-8000-000000000001';
const policyId = '97000000-0000-4000-8000-000000000002';
let root: Root, host: HTMLDivElement;
let policies: { id: string; version: number; name: string; code: string; mode: 'numeric' }[];
let state: {
  examId: string;
  policyId: string | null;
  version: number;
  examState: 'draft' | 'published';
  prepared: boolean;
};
let writes: { action: string; examId: string; policyId: string; expectedVersion: number }[];
let shouldConflict = false;
const settle = () => new Promise((done) => setTimeout(done, 24));
async function render() {
  await act(async () => {
    root.render(<BasicExamGradePolicy examId={examId} />);
    await settle();
  });
}
async function click(text: string) {
  const target = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(text));
  if (!target) throw Error('missing button ' + text);
  await act(async () => {
    target.click();
    await settle();
  });
}
async function choose(value: string) {
  const target = host.querySelector<HTMLSelectElement>(
    'select[aria-label="পরীক্ষার গ্রেডিং নীতি"]',
  );
  if (!target) throw Error('missing grading selector');
  await act(async () => {
    target.value = value;
    // happy-dom's runtime dispatchEvent is safe, but its proxy type is unresolved by ESLint.
    // eslint-disable-next-line @typescript-eslint/no-unsafe-call
    target.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
  });
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  policies = [
    { id: policyId, code: 'GENERAL', name: 'প্রতিষ্ঠানের নীতি', version: 1, mode: 'numeric' },
  ];
  state = { examId, policyId: null, version: 0, examState: 'draft', prepared: false };
  writes = [];
  shouldConflict = false;
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL, options?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (!url.startsWith('/auth/v1/academics/exam-grade-policy')) throw Error('unexpected URL');
      if (options?.method === 'POST') {
        if (typeof options.body !== 'string') throw Error('missing body');
        if (!new Headers(options.headers).get('idempotency-key')?.startsWith('school-exam-grade:'))
          throw Error('missing idempotency key');
        const body = JSON.parse(options.body) as (typeof writes)[number];
        writes.push(body);
        if (shouldConflict || body.expectedVersion !== state.version) {
          return Promise.resolve(
            Response.json({ ok: false, reason: 'revision-conflict' }, { status: 409 }),
          );
        }
        state = { ...state, policyId: body.policyId, version: state.version + 1 };
        return Promise.resolve(Response.json({ ok: true, version: state.version }));
      }
      return Promise.resolve(
        Response.json({
          ok: true,
          ...state,
          mode: 'planning-only',
          available: state.examState === 'draft' ? policies : [],
        }),
      );
    }),
  );
  vi.stubGlobal(
    'confirm',
    vi.fn(() => true),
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
describe('S05 draft exam policy selector is planning-only', () => {
  it('makes planning status explicit and saves versioned exam binding after confirmation', async () => {
    await render();
    expect(host.textContent).toContain(
      'এই নির্বাচন এখনো পরীক্ষা, নম্বর, GPA বা মার্কশিটের হিসাব পরিবর্তন করবে না',
    );
    await choose(policyId);
    await click('পরীক্ষার খসড়ায় নীতি বেছে রাখুন');
    expect(writes).toEqual([{ action: 'select', examId, policyId, expectedVersion: 0 }]);
    expect(host.textContent).toContain('নির্বাচনের সংস্করণ: 1');
  });
  it('refuses save if owner cancels confirmation', async () => {
    await render();
    await choose(policyId);
    vi.mocked(confirm).mockReturnValueOnce(false);
    await click('পরীক্ষার খসড়ায় নীতি বেছে রাখুন');
    expect(writes).toHaveLength(0);
  });
  it('does not show any selection action for published exams', async () => {
    state.examState = 'published';
    state.policyId = policyId;
    state.version = 2;
    await render();
    expect(host.textContent).toContain('পরীক্ষা এখন পরিবর্তনযোগ্য নয়');
    expect(host.querySelector('select')).toBeNull();
    expect(writes).toHaveLength(0);
  });
  it('reports server revision conflict instead of claiming policy binding succeeded', async () => {
    await render();
    await choose(policyId);
    shouldConflict = true;
    await click('পরীক্ষার খসড়ায় নীতি বেছে রাখুন');
    expect(host.textContent).toContain('ইতোমধ্যে বদলেছে');
    expect(writes).toHaveLength(1);
    expect(host.textContent).not.toContain('খসড়ায় নীতি নির্বাচন সংরক্ষিত');
  });
});
