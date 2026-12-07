// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { SchoolHifzMilestonePreview } from './school-hifz-milestone-preview';

let host: HTMLDivElement;
let root: Root;
let network: ReturnType<typeof vi.fn>;

function changeSelect(el: HTMLSelectElement, value: string): void {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set?.call(el, value);
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
function changeNumber(el: HTMLInputElement, value: string): void {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  network = vi.fn(() => Promise.reject(Error('S10 preview cannot call APIs')));
  vi.stubGlobal('fetch', network);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(<SchoolHifzMilestonePreview />));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe('S10 Hifz optional no-write planning UX', () => {
  it('shows clear draft-only/GPA separation and no save or API action', () => {
    expect(host.textContent).toContain('হিফজ মুখস্থ');
    expect(host.textContent).toContain('কোনো শিক্ষার্থীর');
    expect(host.textContent).toContain('GPA');
    expect(host.querySelector('form')).toBeNull();
    expect(host.querySelector('button')).toBeNull();
    expect(network).not.toHaveBeenCalled();
  });

  it('supports 114 surah and shows last partial block without bogus assessment result', () => {
    const selects = host.querySelectorAll<HTMLSelectElement>('select');
    const numbers = host.querySelectorAll<HTMLInputElement>('input[type="number"]');
    expect(selects).toHaveLength(3);
    expect(numbers).toHaveLength(3);
    changeSelect(selects[0]!, 'surah');
    changeNumber(numbers[0]!, '110');
    changeNumber(numbers[1]!, '114');
    changeNumber(numbers[2]!, '3');
    const summary = host.querySelector('[aria-label="হিফজ অনুশীলনের খসড়া তালিকা"]')?.textContent;
    expect(summary).toContain('২টি ধাপ');
    expect(summary).toContain('সূরা 110–112');
    expect(summary).toContain('সূরা 113–114');
    expect(summary).toContain('মৌখিক মূল্যায়ন এখনো হয়নি');
    expect(network).not.toHaveBeenCalled();
  });

  it('distinguishes oral rubric display from any recorded evaluation', () => {
    const selects = host.querySelectorAll<HTMLSelectElement>('select');
    changeSelect(selects[2]!, 'guided');
    expect(host.textContent).toContain('মৌখিক অবস্থার নমুনা: সহায়তা নিয়ে শুনিয়েছে');
    expect(host.textContent).toContain('সব ধাপের মূল্যায়ন হিসেবে গণ্য নয়');
    expect(network).not.toHaveBeenCalled();
  });

  it('fails closed for invalid numbers instead of showing an invented plan', () => {
    const numbers = host.querySelectorAll<HTMLInputElement>('input[type="number"]');
    changeNumber(numbers[0]!, '0');
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="হিফজ অনুশীলনের খসড়া তালিকা"]')).toBeNull();
    expect(network).not.toHaveBeenCalled();
  });
});
