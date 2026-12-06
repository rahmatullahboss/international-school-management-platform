// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { SchoolGradingPolicySettings } from './school-grading-policy-settings';
import { suggestedGradingPolicy } from './school-grading-policy';

let root: Root, host: HTMLDivElement;
let entries: Array<{
  id: string;
  code: string;
  version: number;
  config: ReturnType<typeof suggestedGradingPolicy>;
}>;
let posted: unknown[];
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
const button = (txt: string) =>
  [...host.querySelectorAll('button')].find((x) => x.textContent?.includes(txt));
async function click(txt: string) {
  const el = button(txt);
  if (!el) throw Error('Button missing ' + txt);
  await act(async () => {
    el.click();
    await settle();
  });
}
async function render() {
  await act(async () => {
    root.render(<SchoolGradingPolicySettings />);
    await settle();
  });
}
async function change(element: HTMLInputElement | HTMLSelectElement, value: string) {
  await act(async () => {
    if (element instanceof HTMLInputElement) {
      const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
      if (descriptor?.set) descriptor.set.call(element, value);
      element.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      element.value = value;
      element.dispatchEvent(new Event('change', { bubbles: true }));
    }
    await settle();
  });
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  entries = [];
  posted = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: RequestInfo | URL, init?: RequestInit) => {
      const path = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
      if (path !== '/auth/v1/school/grading-policy') throw Error('Unexpected ' + path);
      if (!init?.method || init.method === 'GET')
        return Promise.resolve(Response.json({ ok: true, policies: structuredClone(entries) }));
      if (init.method !== 'POST' || typeof init.body !== 'string') throw Error('Bad request');
      if (!new Headers(init.headers).get('idempotency-key')?.startsWith('school-grading:'))
        throw Error('Missing idempotency');
      const payload = JSON.parse(init.body) as ReturnType<typeof suggestedGradingPolicy> & {
        expectedVersion: number;
        action: string;
      };
      posted.push(payload);
      const latest = entries.find((e) => e.code === payload.code);
      if (payload.expectedVersion !== (latest?.version ?? 0))
        return Promise.resolve(
          Response.json({ ok: false, reason: 'revision-conflict' }, { status: 409 }),
        );
      const id =
        '97000000-0000-4000-8000-0000000000' + (entries.length + 10).toString().padStart(2, '0');
      const version = payload.expectedVersion + 1;
      const { expectedVersion: _expectedVersion, action: _action, ...config } = payload;
      void _expectedVersion;
      void _action;
      entries.unshift({ id, code: payload.code, version, config });
      return Promise.resolve(Response.json({ ok: true, id, version }));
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
describe('S05 mounted grade policy settings', () => {
  it('previews a grade without saving student data and publishes only after confirmation', async () => {
    await render();
    expect(host.textContent).toContain('প্রতিষ্ঠানের নিয়ম');
    const input = host.querySelector<HTMLInputElement>('input[aria-label="লিখিত নমুনা নম্বর"]');
    if (!input) throw Error('Sample input missing');
    await change(input, '80');
    expect(host.textContent).toContain('80%');
    expect(host.textContent).toContain('GPA point 5');
    await click('নতুন গ্রেডিং নীতি প্রকাশ করুন');
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ action: 'publish', code: 'GENERAL', expectedVersion: 0 });
    expect(host.textContent).toContain('v2');
    expect(entries[0]?.version).toBe(1);
  });
  it('rejects publication on cancellation and blocks invalid component weights', async () => {
    await render();
    vi.mocked(confirm).mockReturnValueOnce(false);
    await click('নতুন গ্রেডিং নীতি প্রকাশ করুন');
    expect(posted).toHaveLength(0);
    const weight = [...host.querySelectorAll<HTMLInputElement>('input[type="number"]')].find(
      (x) => x.value === '100',
    );
    if (!weight) throw Error('Weight field missing');
    await change(weight, '90');
    expect(host.textContent).toContain('যোগফল ১০০%');
    expect(button('নতুন গ্রেডিং নীতি প্রকাশ করুন')?.disabled).toBe(true);
  });
  it('loads an immutable version, publishes a new version and supports new-policy reset', async () => {
    const saved = suggestedGradingPolicy();
    entries = [
      { id: '97000000-0000-4000-8000-000000000010', code: 'GENERAL', version: 2, config: saved },
    ];
    await render();
    const select = [...host.querySelectorAll('select')].find((s) =>
      s.textContent?.includes('GENERAL'),
    );
    if (!select) throw Error('Saved policy selector missing');
    await change(select, '97000000-0000-4000-8000-000000000010');
    expect(host.textContent).toContain('v3');
    const code = [...host.querySelectorAll<HTMLInputElement>('input')].find(
      (input) => input.value === 'GENERAL',
    );
    expect(code?.disabled).toBe(true);
    await click('নতুন গ্রেডিং নীতি প্রকাশ করুন');
    expect(posted[0]).toMatchObject({ expectedVersion: 2 });
    await change(select, '');
    expect(code?.disabled).toBe(false);
  });
});
