// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { SchoolFeeCadencePreview } from './school-fee-cadence-preview';

let root: Root;
let host: HTMLDivElement;
let network: ReturnType<typeof vi.fn>;

const items = [
  { id: 'tuition', name: 'বেতন', amountMinor: '15000' },
  { id: 'large', name: 'প্রস্তুতি ফি', amountMinor: '999999999999999999' },
];

function selectValue(element: HTMLSelectElement, value: string): void {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set?.call(
      element,
      value,
    );
    element.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function dateValue(element: HTMLInputElement, value: string): void {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  network = vi.fn(() => Promise.reject(Error('Draft-only widget must not contact API')));
  vi.stubGlobal('fetch', network);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(<SchoolFeeCadencePreview feeItems={items} today="2026-12-07" />));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe('S07 draft-only fee schedule calculator UI', () => {
  it('clearly discloses unsupported billing and never displays submit or makes an API call', () => {
    expect(host.textContent).toContain('কোনো ফি, দাবি বা ছাড় সংরক্ষণ');
    expect(host.textContent).toContain('সাপ্তাহিক, তিন-মাস অন্তর ও বার্ষিক বিলিং এখনো চালু হয়নি');
    expect(host.querySelectorAll('button[type="submit"]')).toHaveLength(0);
    expect(host.querySelector('form')).toBeNull();
    expect(network).not.toHaveBeenCalled();
  });

  it('calculates quarterly dates and amount after the operator selects a fee item', () => {
    const selects = host.querySelectorAll<HTMLSelectElement>('select');
    expect(selects).toHaveLength(2);
    selectValue(selects[0]!, 'tuition');
    selectValue(selects[1]!, 'quarterly');
    dateValue(host.querySelectorAll<HTMLInputElement>('input[type="date"]')[0]!, '2026-01-31');
    dateValue(host.querySelectorAll<HTMLInputElement>('input[type="date"]')[1]!, '2026-12-31');
    const content = host.querySelector('[aria-label="ফি পরিকল্পনার খসড়া সারাংশ"]')?.textContent;
    expect(content).toContain('৪টি ফি-ঘটনা');
    expect(content).toContain('2026-04-30');
    expect(content).toContain('2026-10-31');
    expect(content).toContain('৳৬০০.০০');
    expect(network).not.toHaveBeenCalled();
  });

  it('shows validation instead of a potentially misleading total for impossible dates', () => {
    const selects = host.querySelectorAll<HTMLSelectElement>('select');
    selectValue(selects[0]!, 'tuition');
    dateValue(host.querySelectorAll<HTMLInputElement>('input[type="date"]')[1]!, '2026-01-01');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('৭৩১');
    expect(host.querySelector('[aria-label="ফি পরিকল্পনার খসড়া সারাংশ"]')).toBeNull();
    expect(network).not.toHaveBeenCalled();
  });

  it('distinguishes blank due days from an intentional zero-day deadline', () => {
    selectValue(host.querySelectorAll<HTMLSelectElement>('select')[0]!, 'tuition');
    const due = host.querySelector<HTMLInputElement>('input[type="number"]')!;
    dateValue(due, '');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('০–৩৬৫');
    expect(host.querySelector('[aria-label="ফি পরিকল্পনার খসড়া সারাংশ"]')).toBeNull();
    dateValue(due, '0');
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.querySelector('[aria-label="ফি পরিকল্পনার খসড়া সারাংশ"]')?.textContent).toContain(
      '2026-12-01 · শেষ সময় 2026-12-01',
    );
    expect(network).not.toHaveBeenCalled();
  });

  it('keeps huge minor-unit display exact without JS Number conversion', () => {
    const selects = host.querySelectorAll<HTMLSelectElement>('select');
    selectValue(selects[0]!, 'large');
    selectValue(selects[1]!, 'one-time');
    const summary =
      host.querySelector('[aria-label="ফি পরিকল্পনার খসড়া সারাংশ"]')?.textContent ?? '';
    expect(summary).toContain('৳৯,৯৯,৯৯,৯৯,৯৯,৯৯,৯৯,৯৯৯.৯৯');
    expect(network).not.toHaveBeenCalled();
  });
});
