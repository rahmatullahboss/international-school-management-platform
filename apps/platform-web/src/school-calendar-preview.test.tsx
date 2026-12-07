// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SchoolCalendarPreview } from './school-calendar-preview';

let host: HTMLDivElement;
let root: Root;
const fetchMock = vi.fn(() => {
  throw Error('Calendar draft must not issue a network request');
});

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => {
    root.render(<SchoolCalendarPreview startsOn="2026-12-01" endsOn="2026-12-31" />);
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function inputValue(input: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('S06 weekend and holiday draft screen', () => {
  it('shows unmistakable non-persistence disclosure and no-default-weekend preview', () => {
    const details = host.querySelector('details.wizard-calendar-preview');
    expect(details).not.toBeNull();
    expect(details?.textContent).toContain('বন্ধের দিনগুলো এখনো সার্ভারে সংরক্ষিত হবে না');
    expect(host.querySelector('[aria-label="ক্যালেন্ডার পরিকল্পনার সারাংশ"]')).not.toBeNull();
    const checkboxes = host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect(checkboxes).toHaveLength(7);
    expect(checkboxes[5]?.checked).toBe(false);
    expect(host.textContent).toContain('কোনো দিন স্বয়ংক্রিয়ভাবে নির্বাচন করা হয়নি');
    expect(checkboxes[6]?.checked).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows accurate per-term instructional and closure counts from the same unsaved preview', () => {
    const terms = [
      { sequence: 1, startsOn: '2026-12-01', endsOn: '2026-12-15' },
      { sequence: 2, startsOn: '2026-12-16', endsOn: '2026-12-31' },
    ];
    act(() => {
      root.render(
        <SchoolCalendarPreview startsOn="2026-12-01" endsOn="2026-12-31" terms={terms} />,
      );
    });
    const list = host.querySelector('[aria-label="টার্মভিত্তিক পাঠদানের দিন"]');
    expect(list?.querySelectorAll('li')).toHaveLength(2);
    expect(list?.textContent).toContain('পাঠদান ১৫ দিন');
    expect(list?.textContent).toContain('পাঠদান ১৬ দিন');
    act(() => host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[5]?.click());
    expect(list?.textContent).toContain('পাঠদান ১৩ দিন');
    expect(list?.textContent).toContain('পাঠদান ১৪ দিন');
    expect(list?.textContent).toContain('বন্ধ ২ দিন');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('previews explicitly selected Friday/Saturday closures without persisting a policy', () => {
    const checkboxes = host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    act(() => {
      checkboxes[5]?.click();
      checkboxes[6]?.click();
    });
    expect(checkboxes[6]?.checked).toBe(true);
    const summary = host.querySelector('[aria-label="ক্যালেন্ডার পরিকল্পনার সারাংশ"]');
    expect(summary?.textContent).toContain('পাঠদান ২৩ দিন');
    expect(summary?.textContent).toContain('বন্ধ ৮ দিন');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('adds and removes a special holiday, and does not double-count Friday', () => {
    const friday = host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[5];
    act(() => friday?.click());
    const fields = host.querySelectorAll<HTMLInputElement>('.wizard-calendar-preview input');
    const dateField = Array.from(fields).find((item) => item.type === 'date');
    const nameField = Array.from(fields).find((item) => item.placeholder === 'যেমন: বার্ষিক ছুটি');
    if (!dateField || !nameField) throw Error('Missing holiday fields');
    inputValue(dateField, '2026-12-04');
    inputValue(nameField, 'অনুষ্ঠান');
    const button = Array.from(host.querySelectorAll('button')).find((item) =>
      item.textContent?.includes('+ বিশেষ ছুটি যোগ করুন'),
    );
    act(() => button?.click());
    expect(host.querySelectorAll('[aria-label="খসড়া ছুটির তালিকা"] li')).toHaveLength(1);
    const summary = host.querySelector('[aria-label="ক্যালেন্ডার পরিকল্পনার সারাংশ"]');
    expect(summary?.textContent).toContain('সাপ্তাহিক বন্ধ ৩ দিন');
    expect(summary?.textContent).toContain('বিশেষ ছুটি ১ দিন');
    expect(summary?.textContent).toContain('বন্ধ ৪ দিন');
    const remove = host.querySelector<HTMLButtonElement>(
      'button[aria-label="2026-12-04 ছুটি বাদ দিন"]',
    );
    act(() => remove?.click());
    expect(host.querySelectorAll('[aria-label="খসড়া ছুটির তালিকা"] li')).toHaveLength(0);
    expect(summary?.textContent).toContain('বিশেষ ছুটি ০ দিন');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a date outside the selected year and preserves existing entries', () => {
    const date = host.querySelector<HTMLInputElement>(
      '.wizard-calendar-preview input[type="date"]',
    );
    const name = host.querySelector<HTMLInputElement>(
      '.wizard-calendar-preview input[placeholder="যেমন: বার্ষিক ছুটি"]',
    );
    if (!date || !name) throw Error('Missing holiday inputs');
    inputValue(date, '2027-01-01');
    inputValue(name, 'পরের বছরের ছুটি');
    const add = Array.from(host.querySelectorAll('button')).find((item) =>
      item.textContent?.includes('+ বিশেষ ছুটি যোগ করুন'),
    );
    act(() => add?.click());
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('শিক্ষাবর্ষের মধ্যে');
    expect(host.querySelectorAll('[aria-label="খসড়া ছুটির তালিকা"] li')).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
