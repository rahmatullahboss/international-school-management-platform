import { describe, expect, it, vi } from 'vitest';

import { DatabaseOperatorRouteReadStore } from './database-operator-route-read-store.js';

const sessionId = '97000000-0000-4000-8000-000000000001';

function databaseWith(rows: unknown[]) {
  return { query: vi.fn().mockResolvedValue(rows) };
}

describe('database operator route read store', () => {
  it('validates scoped interview reads and sends only session plus route to the resolver', async () => {
    const database = databaseWith([
      {
        result: {
          schemaVersion: 1,
          role: 'admissions',
          route: '/admissions/interviews',
          items: [
            {
              interviewId: '97000000-0000-4000-8000-000000000010',
              applicationNumber: 'APP-1001',
              applicantName: 'Ayesha Rahman',
              scheduledAt: '2026-10-06T08:00:00.000Z',
              status: 'scheduled',
              interviewerCount: 2,
            },
          ],
        },
      },
    ]);
    const store = new DatabaseOperatorRouteReadStore(database);

    await expect(store.resolve(sessionId, '/admissions/interviews')).resolves.toMatchObject({
      role: 'admissions',
      items: [{ applicationNumber: 'APP-1001', interviewerCount: 2 }],
    });
    expect(database.query).toHaveBeenCalledWith(
      expect.stringContaining('platform.resolve_operator_route_read'),
      [sessionId, '/admissions/interviews'],
    );
  });

  it('preserves invoice bigint minor units as strings', async () => {
    const store = new DatabaseOperatorRouteReadStore(
      databaseWith([
        {
          result: {
            schemaVersion: 1,
            role: 'finance',
            route: '/finance/invoices',
            items: [
              {
                invoiceId: '97000000-0000-4000-8000-000000000011',
                invoiceNumber: 'INV-1001',
                accountHolderRef: 'HOUSEHOLD-18',
                dueDate: '2026-10-31',
                currency: 'BDT',
                totalMinor: '9007199254740993',
                balanceMinor: '9007199254740992',
                status: 'issued',
              },
            ],
          },
        },
      ]),
    );

    await expect(store.resolve(sessionId, '/finance/invoices')).resolves.toMatchObject({
      items: [
        {
          totalMinor: '9007199254740993',
          balanceMinor: '9007199254740992',
        },
      ],
    });
  });

  it('validates cashier nullable close evidence', async () => {
    const store = new DatabaseOperatorRouteReadStore(
      databaseWith([
        {
          result: {
            schemaVersion: 1,
            role: 'finance',
            route: '/finance/cashier',
            items: [
              {
                cashierSessionId: '97000000-0000-4000-8000-000000000012',
                cashierId: 'counter-a',
                openedAt: '2026-10-06T08:00:00.000Z',
                currency: 'BDT',
                expectedCashMinor: '2500000',
                countedCashMinor: null,
                varianceMinor: null,
                status: 'open',
              },
            ],
          },
        },
      ]),
    );

    await expect(store.resolve(sessionId, '/finance/cashier')).resolves.toMatchObject({
      items: [{ status: 'open', countedCashMinor: null, varianceMinor: null }],
    });
  });

  it('returns undefined when database authority denies or cannot resolve the scoped read', async () => {
    const store = new DatabaseOperatorRouteReadStore(databaseWith([{ result: null }]));
    await expect(store.resolve(sessionId, '/finance/invoices')).resolves.toBeUndefined();
  });

  it('fails closed on route-role mismatch and malformed rows', async () => {
    const mismatched = new DatabaseOperatorRouteReadStore(
      databaseWith([
        {
          result: { schemaVersion: 1, role: 'finance', route: '/admissions/interviews', items: [] },
        },
      ]),
    );
    await expect(mismatched.resolve(sessionId, '/admissions/interviews')).rejects.toThrow(
      /role-mismatched/u,
    );

    const malformed = new DatabaseOperatorRouteReadStore(
      databaseWith([
        {
          result: {
            schemaVersion: 1,
            role: 'finance',
            route: '/finance/invoices',
            items: [
              {
                invoiceId: 'not-a-uuid',
                invoiceNumber: 'INV-1001',
                accountHolderRef: 'HOUSEHOLD-18',
                dueDate: '2026-10-31',
                currency: 'BDT',
                totalMinor: '100',
                balanceMinor: '100',
                status: 'issued',
              },
            ],
          },
        },
      ]),
    );
    await expect(malformed.resolve(sessionId, '/finance/invoices')).rejects.toThrow(
      /invalid invoice/u,
    );
  });

  it('rejects malformed session identifiers before database access', async () => {
    const database = databaseWith([]);
    const store = new DatabaseOperatorRouteReadStore(database);
    await expect(store.resolve('not-a-session', '/finance/invoices')).rejects.toThrow(/UUID/u);
    expect(database.query).not.toHaveBeenCalled();
  });
});
