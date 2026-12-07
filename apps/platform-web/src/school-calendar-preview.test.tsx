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
    expect(details?.textContent).toContain(
      'প্রকাশ না করা পর্যন্ত বন্ধের দিনগুলো সার্ভারে সংরক্ষিত হবে না',
    );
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

  it('shows published status and does not offer a second publish action', async () => {
    const yearId = '99300000-0000-4000-8000-000000000100';
    const request = vi.fn(() =>
      Promise.resolve(
        Response.json({
          ok: true,
          calendars: [
            {
              id: 'fixture-calendar',
              yearId,
              state: 'published',
              version: 1,
              weekends: [5],
              specialHolidays: [],
              days: 31,
              closed: 4,
            },
          ],
        }),
      ),
    );
    vi.stubGlobal('fetch', request);
    await act(async () => {
      root.render(
        <SchoolCalendarPreview startsOn="2026-12-01" endsOn="2026-12-31" yearId={yearId} />,
      );
      await Promise.resolve();
    });
    expect(host.textContent).toContain('ক্যালেন্ডার ইতিমধ্যে প্রকাশিত');
    expect(host.querySelectorAll('fieldset[disabled]')).toHaveLength(2);
    expect(
      host.querySelector('[aria-label="ক্যালেন্ডার পরিকল্পনার সারাংশ"]')?.textContent,
    ).toContain('সাপ্তাহিক বন্ধ ৪ দিন');
    expect(host.textContent).not.toContain('এই শিক্ষাবর্ষের ক্যালেন্ডার প্রকাশ করুন');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('publishes only after explicit confirmation and verified scoped read', async () => {
    const yearId = '99300000-0000-4000-8000-000000000100';
    const request = vi.fn((_path: string, options?: RequestInit) =>
      Promise.resolve(
        options?.method === 'POST'
          ? Response.json({ ok: true, id: 'fixture-calendar', version: 1 })
          : Response.json({ ok: true, calendars: [] }),
      ),
    );
    vi.stubGlobal('fetch', request);
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    await act(async () => {
      root.render(
        <SchoolCalendarPreview startsOn="2026-12-01" endsOn="2026-12-31" yearId={yearId} />,
      );
      await Promise.resolve();
    });
    const publish = Array.from(host.querySelectorAll('button')).find((item) =>
      item.textContent?.includes('এই শিক্ষাবর্ষের ক্যালেন্ডার প্রকাশ করুন'),
    );
    expect(publish).toBeDefined();
    act(() => publish?.click());
    expect(request).toHaveBeenCalledTimes(1);
    confirm.mockReturnValue(true);
    await act(async () => {
      publish?.click();
      await Promise.resolve();
    });
    expect(request).toHaveBeenCalledTimes(2);
    const postOptions = request.mock.calls[1]?.[1];
    expect(postOptions?.credentials).toBe('include');
    expect(postOptions?.method).toBe('POST');
    if (typeof postOptions?.body !== 'string') throw Error('Expected JSON body');
    expect(JSON.parse(postOptions.body)).toMatchObject({
      action: 'publish',
      yearId,
      weekends: [],
      holidays: [],
      expectedVersion: 0,
    });
    expect(host.textContent).toContain('ক্যালেন্ডার প্রকাশিত হয়েছে');
    expect(host.textContent).not.toContain('এই শিক্ষাবর্ষের ক্যালেন্ডার প্রকাশ করুন');
  });

  it('publishes an explicit immutable calendar amendment only after a reason and confirmation', async () => {
    const yearId = '99300000-0000-4000-8000-000000000100';
    let revision = 1;
    const request = vi.fn((_url: string, options?: RequestInit) => {
      if (options?.method === 'POST') {
        revision = 2;
        return Promise.resolve(
          Response.json({ ok: true, id: 'fixture-calendar', version: 2, replayed: false }),
        );
      }
      return Promise.resolve(
        Response.json({
          ok: true,
          calendars: [
            {
              id: 'fixture-calendar',
              yearId,
              state: 'published',
              version: revision,
              weekends: revision === 1 ? [5] : [0, 5],
              specialHolidays: [],
              days: 31,
              closed: revision === 1 ? 4 : 8,
            },
          ],
        }),
      );
    });
    vi.stubGlobal('fetch', request);
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    await act(async () => {
      root.render(
        <SchoolCalendarPreview startsOn="2026-12-01" endsOn="2026-12-31" yearId={yearId} />,
      );
      await Promise.resolve();
    });
    const edit = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('ক্যালেন্ডার সংশোধন করুন'),
    );
    expect(edit).toBeDefined();
    expect(host.querySelectorAll('fieldset[disabled]')).toHaveLength(2);
    act(() => edit?.click());
    expect(host.querySelectorAll('fieldset[disabled]')).toHaveLength(0);
    const days = host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    act(() => days[0]?.click());
    const area = host.querySelector('textarea');
    if (!area) throw Error('Missing calendar amendment reason');
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(
        area,
        'শিক্ষাপঞ্জির নির্ধারিত সাপ্তাহিক ছুটি সংশোধন',
      );
      area.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const publish = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('সংশোধিত সংস্করণ প্রকাশ করুন'),
    );
    expect(publish).toBeDefined();
    expect(publish?.disabled).toBe(false);
    act(() => publish?.click());
    expect(request).toHaveBeenCalledTimes(1);
    confirm.mockReturnValue(true);
    await act(async () => {
      publish?.click();
      await Promise.resolve();
    });
    const post = request.mock.calls.find((args) => args[1]?.method === 'POST');
    expect(post?.[0]).toBe('/auth/v1/school/calendar-amendment');
    if (typeof post?.[1]?.body !== 'string') throw Error('Missing signed amendment JSON');
    expect(JSON.parse(post[1].body)).toMatchObject({
      action: 'amend',
      yearId,
      weekends: [0, 5],
      expectedVersion: 1,
      reason: 'শিক্ষাপঞ্জির নির্ধারিত সাপ্তাহিক ছুটি সংশোধন',
    });
    expect(host.textContent).toContain('নতুন সংস্করণ প্রকাশিত হয়েছে');
    expect(host.textContent).toContain('বর্তমান সংস্করণ ২');
    expect(host.querySelectorAll('fieldset[disabled]')).toHaveLength(2);
  });

  it('fails closed when the signed read route is unavailable', async () => {
    const request = vi.fn(() =>
      Promise.resolve(Response.json({ ok: false, reason: 'permission-denied' }, { status: 403 })),
    );
    vi.stubGlobal('fetch', request);
    await act(async () => {
      root.render(
        <SchoolCalendarPreview
          startsOn="2026-12-01"
          endsOn="2026-12-31"
          yearId="99300000-0000-4000-8000-000000000100"
        />,
      );
      await Promise.resolve();
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('অনুমতি নেই');
    expect(host.textContent).toContain('MFA (AAL2)');
    expect(
      host.querySelector<HTMLAnchorElement>('a[href="/account-security"]')?.textContent,
    ).toContain('Authenticator চালু করুন');
    expect(host.textContent).toContain('অন্য');
    expect(host.textContent).not.toContain('এই শিক্ষাবর্ষের ক্যালেন্ডার প্রকাশ করুন');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('does not misdiagnose an unavailable calendar service as missing MFA', async () => {
    const request = vi.fn(() =>
      Promise.resolve(Response.json({ ok: false, reason: 'unavailable' }, { status: 503 })),
    );
    vi.stubGlobal('fetch', request);
    await act(async () => {
      root.render(
        <SchoolCalendarPreview
          startsOn="2026-12-01"
          endsOn="2026-12-31"
          yearId="99300000-0000-4000-8000-000000000100"
        />,
      );
      await Promise.resolve();
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('যাচাই করা যায়নি');
    expect(host.querySelector('a[href="/account-security"]')).toBeNull();
    expect(host.textContent).not.toContain('এই শিক্ষাবর্ষের ক্যালেন্ডার প্রকাশ করুন');
    expect(request).toHaveBeenCalledTimes(1);
  });
});
