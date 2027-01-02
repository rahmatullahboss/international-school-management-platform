// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProductionWorkspace } from './production-gateway';
import {
  clearAllLocalSchoolData,
  enqueueOfflineMutation,
  getLocalDbStats,
  getReadSnapshot,
  listOutboxEntries,
  loadValidWorkspaceSnapshot,
  putReadSnapshot,
  resetOfflineLocalDbForTests,
  saveWorkspaceSnapshot,
  syncOutbox,
  workspaceScopeKey,
} from './offline-local-db';
import { installOfflineFetchBridge, triggerLocalOutboxSync } from './offline-fetch-bridge';

const workspace: ProductionWorkspace = {
  role: 'admin',
  path: '/admin',
  assurance: 'aal2',
  expiresAt: '2099-01-01T00:00:00Z',
  capabilities: ['attendance.take', 'sis.office.register', 'billing.expense.write'],
};

describe('offline local database and transactional outbox', () => {
  const originalFetch = globalThis.fetch.bind(globalThis);

  beforeEach(() => {
    resetOfflineLocalDbForTests();
  });

  afterEach(() => {
    window.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('persists valid workspace snapshots and rejects expired ones', async () => {
    await saveWorkspaceSnapshot(workspace);
    expect(await loadValidWorkspaceSnapshot()).toEqual(workspace);

    await saveWorkspaceSnapshot({ ...workspace, expiresAt: '2000-01-01T00:00:00Z' });
    expect(await loadValidWorkspaceSnapshot()).toBeNull();
  });

  it('stores read snapshots and deduplicates outbox entries by idempotency key', async () => {
    const scope = workspaceScopeKey(workspace);
    await putReadSnapshot(scope, '/auth/v1/office/students', { ok: true, students: [{ id: 's1' }] });
    const snap = await getReadSnapshot<{ ok: boolean; students: { id: string }[] }>(
      scope,
      '/auth/v1/office/students',
    );
    expect(snap?.data.students[0]?.id).toBe('s1');

    const first = await enqueueOfflineMutation({
      scopeKey: scope,
      method: 'POST',
      url: '/auth/v1/attendance/daily',
      body: JSON.stringify({ action: 'save', date: '2026-12-26' }),
      idempotencyKey: 'attendance.daily.save:key-1',
      moduleLabel: 'দৈনিক হাজিরা',
      summary: 'দৈনিক হাজিরা · save · 2026-12-26',
    });
    const duplicate = await enqueueOfflineMutation({
      scopeKey: scope,
      method: 'POST',
      url: '/auth/v1/attendance/daily',
      body: JSON.stringify({ action: 'save', date: '2026-12-26' }),
      idempotencyKey: 'attendance.daily.save:key-1',
      moduleLabel: 'দৈনিক হাজিরা',
      summary: 'দৈনিক হাজিরা · save · 2026-12-26',
    });
    expect(duplicate.id).toBe(first.id);
    const stats = await getLocalDbStats(scope);
    expect(stats.snapshotCount).toBe(1);
    expect(stats.pendingCount).toBe(1);
  });

  it('serves cached GET snapshots and queues idempotent POSTs when offline, then syncs FIFO', async () => {
    const sent: { url: string; key: string | null }[] = [];
    const requestUrl = (input: RequestInfo | URL): string =>
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const mockFetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      if (init?.method === 'POST') {
        sent.push({ url, key: new Headers(init.headers).get('idempotency-key') });
        if (url.includes('expenses')) {
          return Promise.resolve(
            new Response(JSON.stringify({ ok: false, reason: 'balance-conflict' }), {
              status: 409,
              headers: { 'content-type': 'application/json' },
            }),
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ ok: true, students: [{ id: 'stu-1', name: 'আহমেদ' }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    });
    window.fetch = mockFetch;

    const cleanup = installOfflineFetchBridge(workspace);
    try {
      // 1. Online GET populates Local DB snapshot
      const onlineRes = await window.fetch('/auth/v1/office/students');
      expect(onlineRes.status).toBe(200);
      await new Promise((r) => setTimeout(r, 10));

      // 2. Network drops -> GET serves from Local DB, POST queues in Outbox
      mockFetch.mockRejectedValue(new TypeError('Failed to fetch'));
      const offlineGet = await window.fetch('/auth/v1/office/students');
      expect(offlineGet.status).toBe(200);
      expect(offlineGet.headers.get('x-school-offline-snapshot')).toBe('1');
      const offlineJson = JSON.parse(await offlineGet.text()) as { students: { name: string }[] };
      expect(offlineJson.students[0]?.name).toBe('আহমেদ');

      const queuedAttendance = await window.fetch('/auth/v1/attendance/daily', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': 'att-key-1' },
        body: JSON.stringify({ action: 'submit', date: '2026-12-26' }),
      });
      expect(queuedAttendance.status).toBe(202);
      expect(queuedAttendance.headers.get('x-school-offline-queued')).toBe('1');

      const queuedExpense = await window.fetch('/auth/v1/finance/expenses', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': 'exp-key-2' },
        body: JSON.stringify({ description: 'চক-ডাস্টার', amountMinor: '5000' }),
      });
      expect(queuedExpense.status).toBe(202);
      expect((await listOutboxEntries()).length).toBe(2);

      // 3. Network returns -> syncOutbox replays FIFO with original idempotency keys
      mockFetch.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
        const url = requestUrl(input);
        sent.push({ url, key: new Headers(init?.headers).get('idempotency-key') });
        if (url.includes('expenses')) {
          return Promise.resolve(
            new Response(JSON.stringify({ ok: false, reason: 'balance-conflict' }), {
              status: 409,
              headers: { 'content-type': 'application/json' },
            }),
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      });

      const result = await triggerLocalOutboxSync();
      expect(result.synced).toBe(1);
      expect(result.conflicts).toBe(1);
      expect(result.remaining).toBe(0);
      expect(sent.map((item) => item.key)).toEqual(['att-key-1', 'exp-key-2']);

      const remaining = await listOutboxEntries();
      expect(remaining).toHaveLength(1);
      expect(remaining[0]?.status).toBe('conflict');
      expect(remaining[0]?.lastError).toContain('ক্যাশ ব্যালেন্সে অমিল');
    } finally {
      cleanup();
    }
  });

  it('wipes all local school data on clearAllLocalSchoolData and pauses sync on 401', async () => {
    const scope = workspaceScopeKey(workspace);
    await saveWorkspaceSnapshot(workspace);
    await enqueueOfflineMutation({
      scopeKey: scope,
      method: 'POST',
      url: '/auth/v1/attendance/daily',
      body: '{}',
      idempotencyKey: 'k-401',
      moduleLabel: 'দৈনিক হাজিরা',
      summary: 'দৈনিক হাজিরা',
    });

    const authFailFetch = vi.fn(() => Promise.resolve(new Response('', { status: 401 })));
    const res = await syncOutbox(authFailFetch, scope);
    expect(res.authRequired).toBe(true);
    expect(res.remaining).toBe(1);

    await clearAllLocalSchoolData();
    expect(await loadValidWorkspaceSnapshot()).toBeNull();
    expect(await listOutboxEntries()).toHaveLength(0);
  });
});
