// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BasicFeeDemands } from './basic-fee-demands';

const sectionId = '97000000-0000-4000-8000-000000000001';
const itemId = '97000000-0000-4000-8000-000000000002';
const scheduleId = (part: number): string =>
  '97000000-0000-4000-8000-' + String(part).padStart(12, '0');

const schedules = [
  { id: scheduleId(1), name: 'Monthly tuition', frequency: 'monthly' },
  { id: scheduleId(2), name: 'One-time exam', frequency: 'one-time' },
  { id: scheduleId(3), name: 'Weekly tuition', frequency: 'weekly' },
  { id: scheduleId(4), name: 'Quarterly tuition', frequency: 'quarterly' },
  { id: scheduleId(5), name: 'Annual tuition', frequency: 'annually' },
  { id: scheduleId(6), name: 'Term planning', frequency: 'termly' },
  { id: scheduleId(7), name: 'Unknown schedule', frequency: 'unsupported' },
].map((entry) => ({
  ...entry,
  sectionName: 'Class 1',
  sectionId,
  amountMinor: '15000',
  startsOn: '2026-12-01',
  endsOn: null,
}));

const response = {
  ok: true,
  date: '2026-12-08',
  openingCutover: '2026-12-01',
  students: [{ id: scheduleId(100), name: 'Synthetic student', sectionId, roll: 1 }],
  sections: [{ id: sectionId, name: 'Class 1' }],
  items: [{ id: itemId, name: 'Tuition', code: 'TUITION', amountMinor: '15000' }],
  accounts: [{ id: scheduleId(200), name: 'Income', code: 'INCOME' }],
  schedules,
  drafts: [],
};

function generationForm(host: HTMLElement): HTMLFormElement {
  const form = [...host.querySelectorAll('form')].find(
    (item) =>
      item.querySelector('input[name="month"]') && !item.querySelector('input[name="reference"]'),
  );
  if (!form) throw Error('Expected the existing monthly fee generation form');
  return form;
}

function optionById(select: HTMLSelectElement | null, id: string): HTMLOptionElement | null {
  return select?.querySelector<HTMLOptionElement>(`option[value="${id}"]`) ?? null;
}

describe('S07 recurring schedule visibility without release authorization', () => {
  let root: Root | undefined;
  let host: HTMLDivElement | undefined;

  afterEach(() => {
    if (root) act(() => root?.unmount());
    host?.remove();
    root = undefined;
    host = undefined;
    vi.unstubAllGlobals();
  });

  it('correctly labels seven frequencies and disables unsupported live commands', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const network = vi.fn((input: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') !== 'GET') throw Error('Unreleased S07 must not POST');
      expect(input).toBe('/auth/v1/finance/fee-demands');
      return Promise.resolve(
        new Response(JSON.stringify(response), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    });
    vi.stubGlobal('fetch', network);
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root?.render(
        <BasicFeeDemands
          capabilities={[
            'billing.fee.write',
            'billing.invoice.write',
            'billing.opening-balance.write',
          ]}
          assurance="aal1"
        />,
      );
      await Promise.resolve();
    });

    const invoiceForm = generationForm(host);
    const invoiceSelect = invoiceForm.querySelector<HTMLSelectElement>('select[name="scheduleId"]');
    expect(invoiceSelect).not.toBeNull();
    const found = schedules.map((schedule) => optionById(invoiceSelect, schedule.id));
    expect(found).toHaveLength(7);
    expect(found.map((option) => option?.disabled)).toEqual([
      false,
      false,
      true,
      true,
      true,
      true,
      true,
    ]);
    expect(found.map((option) => option?.textContent)).toEqual([
      expect.stringContaining('মাসিক'),
      expect.stringContaining('এককালীন'),
      expect.stringContaining('সাপ্তাহিক'),
      expect.stringContaining('প্রতি তিন মাসে'),
      expect.stringContaining('বার্ষিক'),
      expect.stringContaining('টার্মভিত্তিক'),
      expect.stringContaining('অপরিচিত সময়সূচি'),
    ]);
    expect(found[2]?.textContent).toContain('লাইভ বিলিং বন্ধ');

    const opening = [...host.querySelectorAll('form')].find((form) =>
      form.querySelector('input[name="reference"]'),
    );
    const openingSelect =
      opening?.querySelector<HTMLSelectElement>('select[name="scheduleId"]') ?? null;
    const openingOptions = schedules.map((schedule) => optionById(openingSelect, schedule.id));
    expect(openingOptions).toHaveLength(7);
    expect(openingOptions.map((option) => option?.disabled)).toEqual([
      false,
      false,
      true,
      true,
      true,
      true,
      true,
    ]);

    // Simulate a forged DOM selection of a disabled advanced option.
    // The component submit guard must still refuse to send a monthly bill.
    act(() => {
      if (!invoiceSelect) throw Error('Expected the invoice schedule selector');
      invoiceSelect.value = schedules[2]!.id;
    });
    act(() => {
      invoiceForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(host.textContent).toContain('লাইভ দাবি তৈরির অনুমোদন নেই');
    expect(network).toHaveBeenCalledTimes(1);
  });
  it('enables exact occurrence-date billing only after signed tenant status and keeps opening balance legacy-only', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const network = vi.fn((input: string, init?: RequestInit) => {
      expect(input).toBe('/auth/v1/finance/fee-demands');
      const post = init?.method === 'POST';
      if (post) {
        if (typeof init?.body !== 'string') throw Error('Expected JSON request body');
        const body = JSON.parse(init.body) as Record<string, unknown>;
        expect(body).toEqual({
          action: 'fee-generate',
          scheduleId: schedules[2]!.id,
          occurrenceOn: '2026-12-01',
        });
      }
      return Promise.resolve(
        new Response(
          JSON.stringify(
            post ? { ok: true, created: 1, existing: 0 } : { ...response, recurringAllowed: true },
          ),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
    });
    vi.stubGlobal('fetch', network);
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root?.render(
        <BasicFeeDemands
          capabilities={[
            'billing.invoice.write',
            'billing.fee.write',
            'billing.opening-balance.write',
          ]}
          assurance="aal1"
        />,
      );
      await Promise.resolve();
    });
    const invoiceForm = generationForm(host);
    const invoiceSelect = invoiceForm.querySelector<HTMLSelectElement>('select[name="scheduleId"]');
    const optionStates = schedules.map((entry) => optionById(invoiceSelect, entry.id)?.disabled);
    expect(optionStates).toEqual([false, false, false, false, false, true, true]);
    const opening = [...host.querySelectorAll('form')].find((f) =>
      f.querySelector('input[name="reference"]'),
    );
    const openingSelect =
      opening?.querySelector<HTMLSelectElement>('select[name="scheduleId"]') ?? null;
    expect(optionById(openingSelect, schedules[2]!.id)?.disabled).toBe(true);
    act(() => {
      if (!invoiceSelect) throw Error('Missing fee schedule selector');
      invoiceSelect.value = schedules[2]!.id;
      // happy-dom's dynamically typed dispatchEvent is only used in this isolated UI test.
      // eslint-disable-next-line @typescript-eslint/no-unsafe-call
      invoiceSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(
      invoiceForm.querySelector<HTMLInputElement>('input[name="occurrenceOn"]'),
    ).not.toBeNull();
    expect(invoiceForm.querySelector<HTMLInputElement>('input[name="month"]')).toBeNull();
    await act(async () => {
      invoiceForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });
    expect(network.mock.calls.filter((call) => call[1]?.method === 'POST')).toHaveLength(1);
  });

  it('takes Termly dates only from signed published academic terms and never trusts form dates', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const term = {
      id: scheduleId(400),
      sectionId,
      name: 'Published QA term',
      startsOn: '2026-12-01',
      endsOn: '2026-12-31',
    };
    const posts: Record<string, unknown>[] = [];
    const network = vi.fn((_input: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        if (typeof init.body !== 'string') throw Error('Expected JSON request body');
        const body = JSON.parse(init.body) as Record<string, unknown>;
        posts.push(body);
      }
      return Promise.resolve(
        new Response(
          JSON.stringify(
            init?.method === 'POST'
              ? { ok: true, created: 1, existing: 0 }
              : { ...response, recurringAllowed: true, termlyEnabled: true, terms: [term] },
          ),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
    });
    vi.stubGlobal('fetch', network);
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root?.render(
        <BasicFeeDemands
          capabilities={['billing.fee.write', 'billing.invoice.write']}
          assurance="aal1"
        />,
      );
      await Promise.resolve();
    });
    const setup = [...host.querySelectorAll('form')].find((form) =>
      form.querySelector('select[name="frequency"]'),
    );
    if (!setup) throw Error('Expected published term setup form');
    const section = setup.querySelector<HTMLSelectElement>('select[name="sectionId"]');
    const frequency = setup.querySelector<HTMLSelectElement>('select[name="frequency"]');
    act(() => {
      if (!section || !frequency) throw Error('Missing section and frequency selection');
      section.value = sectionId;
      // happy-dom dynamic event dispatch is only used in this isolated UI fixture.
      // eslint-disable-next-line @typescript-eslint/no-unsafe-call
      section.dispatchEvent(new Event('change', { bubbles: true }));
      frequency.value = 'termly';
      // eslint-disable-next-line @typescript-eslint/no-unsafe-call
      frequency.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const termSelect = setup.querySelector<HTMLSelectElement>('select[name="termId"]');
    expect(termSelect).not.toBeNull();
    expect(setup.querySelector('input[name="startsOn"]')).toBeNull();
    expect(setup.querySelector('input[name="endsOn"]')).toBeNull();
    await act(async () => {
      const itemSelect = setup.querySelector<HTMLSelectElement>('select[name="feeItemId"]');
      if (!termSelect || !itemSelect) throw Error('Signed term setup inputs missing');
      termSelect.value = term.id;
      itemSelect.value = itemId;
      setup.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });
    expect(posts[0]).toEqual({
      action: 'fee-schedule',
      feeItemId: itemId,
      sectionId,
      frequency: 'termly',
      startsOn: term.startsOn,
      endsOn: term.endsOn,
      dueDays: 10,
    });
    const invoiceForm = generationForm(host);
    const schedule = invoiceForm.querySelector<HTMLSelectElement>('select[name="scheduleId"]');
    expect(optionById(schedule, schedules[5]!.id)?.disabled).toBe(false);
    act(() => {
      if (!schedule) throw Error('Missing Termly invoice selector');
      schedule.value = schedules[5]!.id;
      // eslint-disable-next-line @typescript-eslint/no-unsafe-call
      schedule.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const occurrence = invoiceForm.querySelector<HTMLInputElement>('input[name="occurrenceOn"]');
    expect(occurrence?.readOnly).toBe(true);
    expect(occurrence?.value).toBe(term.startsOn);
    await act(async () => {
      invoiceForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });
    expect(posts[1]).toEqual({
      action: 'fee-generate',
      scheduleId: schedules[5]!.id,
      occurrenceOn: term.startsOn,
    });
  });
});
