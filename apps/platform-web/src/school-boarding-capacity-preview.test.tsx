// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SchoolBoardingCapacityPreview } from './school-boarding-capacity-preview';

let host: HTMLDivElement;
let root: Root;
let network: ReturnType<typeof vi.fn>;

function inputNumber(element: HTMLInputElement, value: string): void {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  network = vi.fn(() => Promise.reject(Error('Boarding capacity preview must not contact APIs')));
  vi.stubGlobal('fetch', network);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(<SchoolBoardingCapacityPreview />));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe('S11 optional read-only residential capacity preview', () => {
  it('discloses draft-only, no student allocation or financial side effects', () => {
    expect(host.textContent).toContain('কোনো বাস্তব শিক্ষার্থী/অভিভাবক তথ্য');
    expect(host.textContent).toContain('কোনো বাস্তব আবাসিক বরাদ্দ');
    expect(host.querySelector('form')).toBeNull();
    expect(host.querySelectorAll('button[type="submit"]')).toHaveLength(0);
    expect(network).not.toHaveBeenCalled();
  });

  it('adds and edits local rooms without POST or persisted allocations', () => {
    const add = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('অস্থায়ী খসড়ায় কক্ষ যোগ করুন'),
    );
    expect(add).toBeDefined();
    act(() => add?.click());
    act(() => add?.click());
    expect(host.querySelectorAll('fieldset')).toHaveLength(2);
    const numbers = host.querySelectorAll<HTMLInputElement>('input[type="number"]');
    inputNumber(numbers[1]!, '2');
    inputNumber(numbers[5]!, '1');
    const summary = host.querySelector(
      '[aria-label="আবাসিক শয্যা সক্ষমতার খসড়া সারাংশ"]',
    )?.textContent;
    expect(summary).toContain('২টি কক্ষ');
    expect(summary).toContain('৮টি শয্যা');
    expect(summary).toContain('দখলে ৩');
    expect(summary).toContain('খালি ৫টি');
    expect(network).not.toHaveBeenCalled();
  });

  it('fails closed when occupancy plus reservations exceed room capacity', () => {
    act(() => host.querySelector('button')?.click());
    const numbers = host.querySelectorAll<HTMLInputElement>('input[type="number"]');
    inputNumber(numbers[1]!, '4');
    inputNumber(numbers[2]!, '1');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('ধারণক্ষমতার বেশি');
    expect(host.querySelector('[aria-label="আবাসিক শয্যা সক্ষমতার খসড়া সারাংশ"]')).toBeNull();
    expect(network).not.toHaveBeenCalled();
  });

  it('removes only the local draft room and reuses an empty safe state', () => {
    act(() => host.querySelector('button')?.click());
    const remove = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('শুধু খসড়া থেকে কক্ষ বাদ দিন'),
    );
    act(() => remove?.click());
    expect(host.querySelectorAll('fieldset')).toHaveLength(0);
    expect(host.textContent).toContain('খসড়ায় কোনো কক্ষ যোগ করা হয়নি');
    expect(network).not.toHaveBeenCalled();
  });
});
