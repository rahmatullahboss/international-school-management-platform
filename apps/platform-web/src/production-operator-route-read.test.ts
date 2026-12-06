import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  loadProductionOperatorRouteRead,
  type ProductionOperatorReadRoute,
} from './production-operator-route-read';

const interview = {
  interviewId: 'fixture-alpha',
  applicationNumber: 'QA-001',
  applicantName: 'পরীক্ষামূলক শিক্ষার্থী',
  scheduledAt: '2026-12-06T09:00:00.000Z',
  interviewerCount: 2,
  status: 'scheduled',
};
const invoice = {
  invoiceId: 'fixture-invoice',
  invoiceNumber: 'INV-1',
  accountHolderRef: 'Account A',
  dueDate: '2026-12-31',
  currency: 'BDT',
  totalMinor: '900719925474099312345',
  balanceMinor: '-125',
  status: 'open',
};
const cashier = {
  cashierSessionId: 'fixture-session',
  cashierId: 'Cashier A',
  openedAt: '2026-12-06T09:00:00.000Z',
  currency: 'BDT',
  expectedCashMinor: '125000',
  countedCashMinor: null,
  varianceMinor: null,
  status: 'open',
};

function response(route: ProductionOperatorReadRoute, items: unknown[], role?: string) {
  return {
    schemaVersion: 1,
    route,
    role: role ?? (route.startsWith('/finance') ? 'finance' : 'admissions'),
    items,
  };
}

function mockFetch(body: unknown, status = 200) {
  const fn = vi.fn().mockResolvedValue(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );
  vi.stubGlobal('fetch', fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('browser operator register read boundary', () => {
  it.each([
    ['/admissions/interviews', interview, 'admissions'],
    ['/finance/invoices', invoice, 'finance'],
    ['/finance/cashier', cashier, 'finance'],
  ] as const)(
    'accepts verified %s records without changing their source data',
    async (route, item, role) => {
      const original = response(route, [item]);
      const fn = mockFetch(original);
      expect(await loadProductionOperatorRouteRead(route)).toEqual({
        state: 'ready',
        route,
        role,
        items: [item],
      });
      expect(fn).toHaveBeenCalledWith(
        `/auth/v1/operator/route-read?route=${encodeURIComponent(route)}`,
        expect.objectContaining({ credentials: 'include', cache: 'no-store' }),
      );
      expect(original.items).toEqual([item]);
    },
  );

  it('rejects a malformed interview instead of rendering invalid search cells', async () => {
    mockFetch(
      response('/admissions/interviews', [{ ...interview, applicantName: { nested: true } }]),
    );
    expect(await loadProductionOperatorRouteRead('/admissions/interviews')).toMatchObject({
      state: 'unavailable',
    });
  });

  it('rejects invalid invoice currency and numeric fields instead of inventing amounts', async () => {
    for (const bad of [
      { ...invoice, totalMinor: 12345 },
      { ...invoice, balanceMinor: '1.50' },
      { ...invoice, currency: 'US' },
      { ...invoice, status: { html: 'invalid' } },
    ]) {
      mockFetch(response('/finance/invoices', [bad]));
      expect(await loadProductionOperatorRouteRead('/finance/invoices')).toMatchObject({
        state: 'unavailable',
      });
    }
  });

  it('rejects a malformed cashier session and a mismatched route/role', async () => {
    mockFetch(response('/finance/cashier', [{ ...cashier, countedCashMinor: '1.50' }]));
    expect(await loadProductionOperatorRouteRead('/finance/cashier')).toMatchObject({
      state: 'unavailable',
    });
    mockFetch(response('/finance/cashier', [cashier], 'admissions'));
    expect(await loadProductionOperatorRouteRead('/finance/cashier')).toMatchObject({
      state: 'unavailable',
    });
    mockFetch(response('/finance/invoices', [invoice]));
    expect(await loadProductionOperatorRouteRead('/finance/cashier')).toMatchObject({
      state: 'unavailable',
    });
  });

  it('fails closed for oversized, versioned, or non-array payloads', async () => {
    for (const payload of [
      response(
        '/finance/invoices',
        Array.from({ length: 26 }, () => invoice),
      ),
      { ...response('/finance/invoices', [invoice]), schemaVersion: 2 },
      { ...response('/finance/invoices', [invoice]), items: {} },
    ]) {
      mockFetch(payload);
      expect(await loadProductionOperatorRouteRead('/finance/invoices')).toMatchObject({
        state: 'unavailable',
      });
    }
  });

  it('preserves denied HTTP status instead of showing stale verified rows', async () => {
    mockFetch({ error: { message: 'Read denied' } }, 403);
    expect(await loadProductionOperatorRouteRead('/finance/cashier')).toEqual({
      state: 'denied',
      message: 'Read denied',
    });
  });

  it('handles unreadable JSON and network errors without exposing data', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network internal')));
    expect(await loadProductionOperatorRouteRead('/finance/invoices')).toEqual({
      state: 'unavailable',
      message: 'The route data could not be reached.',
    });
  });
});
