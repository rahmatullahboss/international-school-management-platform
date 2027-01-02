import type { ProductionWorkspace } from './production-gateway';
import { isCapacitorNative, resolveApiUrl } from './native-runtime';
import {
  clearAllLocalSchoolData,
  enqueueOfflineMutation,
  getReadSnapshot,
  putReadSnapshot,
  saveWorkspaceSnapshot,
  syncOutbox,
  workspaceScopeKey,
  type SyncResult,
} from './offline-local-db';

const EXCLUDED_PREFIXES = ['/auth/v1/workspace', '/auth/v1/native/', '/auth/v1/logout'];
const WARM_INTERVAL_MS = 5 * 60 * 1000;

let installedRawFetch: typeof fetch | undefined;
let installedScopeKey: string | undefined;
let lastWarmAt = 0;

function toRelativeAuthUrl(input: RequestInfo | URL): string | null {
  try {
    const raw =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const base = typeof window !== 'undefined' ? window.location.origin : 'https://school.ozzyl.com';
    const parsed = new URL(raw, base);
    if (typeof window !== 'undefined' && parsed.origin !== window.location.origin) return null;
    if (!parsed.pathname.startsWith('/auth/v1/')) return null;
    if (EXCLUDED_PREFIXES.some((prefix) => parsed.pathname.startsWith(prefix))) return null;
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return null;
  }
}

export function resolveModuleLabel(relUrl: string): string {
  const path = relUrl.split('?')[0] ?? relUrl;
  if (path.includes('/attendance/daily')) return 'দৈনিক হাজিরা';
  if (path.includes('/attendance/staff')) return 'কর্মচারীর হাজিরা';
  if (path.includes('/exams/marks') || path.includes('/component-marks')) return 'পরীক্ষার নম্বর';
  if (path.includes('/exams')) return 'পরীক্ষা';
  if (path.includes('/cash-counter') || path.includes('/cashier')) return 'ক্যাশ কাউন্টার';
  if (path.includes('/fee-demands') || path.includes('/fees')) return 'ফি ডিমান্ড';
  if (path.includes('/finance/donations') || path.includes('/donations')) return 'অনুদান ও লিল্লাহ ফান্ড';
  if (path.includes('/expenses')) return 'স্কুল আয়-ব্যয়';
  if (path.includes('/academics/hifz') || path.includes('/hifz')) return 'হিফজ ও নাযেরা';
  if (path.includes('/campus/boarding') || path.includes('/boarding')) return 'আবাসিক ও খুরুজ';
  if (path.includes('/comms/notices') || path.includes('/notices')) return 'নোটিশ ও SMS';
  if (path.includes('/students') || path.includes('/lifecycle')) return 'শিক্ষার্থী তথ্য';
  if (path.includes('/timetable')) return 'ক্লাস রুটিন';
  if (path.includes('/staff')) return 'শিক্ষক ও কর্মচারী';
  if (path.includes('/branding') || path.includes('/setup')) return 'স্কুল সেটআপ';
  return 'স্কুল কার্যক্রম';
}

function summarizeBody(body: string, moduleLabel: string): string {
  try {
    const parsed = JSON.parse(body) as Record<string, unknown>;
    const action = typeof parsed.action === 'string' ? parsed.action : '';
    const date = typeof parsed.date === 'string' ? parsed.date : '';
    const name =
      typeof parsed.name === 'string'
        ? parsed.name
        : typeof parsed.description === 'string'
          ? parsed.description
          : '';
    const parts = [moduleLabel];
    if (action) parts.push(action);
    if (date) parts.push(date);
    if (name) parts.push(name.slice(0, 36));
    return parts.join(' · ');
  } catch {
    return moduleLabel;
  }
}

function readHeader(input: RequestInfo | URL, init: RequestInit | undefined, name: string): string | null {
  if (init?.headers) {
    const value = new Headers(init.headers).get(name);
    if (value) return value;
  }
  if (typeof Request !== 'undefined' && input instanceof Request) {
    return input.headers.get(name);
  }
  return null;
}

function offlineSnapshotResponse(data: unknown, updatedAt: number): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'x-school-offline-snapshot': '1',
      'x-school-offline-updated-at': String(updatedAt),
    },
  });
}

function offlineQueuedResponse(queueId: string, idempotencyKey: string): Response {
  return new Response(
    JSON.stringify({
      ok: true,
      offlineQueued: true,
      queueId,
      idempotencyKey,
      receiptNumber: 'OFFLINE-PENDING',
    }),
    {
      status: 202,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'x-school-offline-queued': '1',
      },
    },
  );
}

export function triggerLocalOutboxSync(): Promise<SyncResult> {
  const fetcher = installedRawFetch ?? globalThis.fetch.bind(globalThis);
  return syncOutbox(fetcher, installedScopeKey);
}

export async function warmLocalSchoolDb(workspace: ProductionWorkspace): Promise<void> {
  if (typeof navigator !== 'undefined') {
    if (navigator.onLine === false) return;
    if ((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) {
      return;
    }
  }
  const now = Date.now();
  if (now - lastWarmAt < WARM_INTERVAL_MS) return;
  lastWarmAt = now;

  const caps = new Set(workspace.capabilities);
  const endpoints: string[] = ['/auth/v1/school/branding'];
  if (caps.has('attendance.take') || caps.has('attendance.approve')) {
    endpoints.push('/auth/v1/attendance/daily?view=sections');
  }
  if (caps.has('sis.office.register') || caps.has('school.basic.setup')) {
    endpoints.push('/auth/v1/office/students');
  }
  if (caps.has('hr.attendance.manage') || caps.has('hr.attendance.correct')) {
    endpoints.push('/auth/v1/attendance/staff');
  }
  if (caps.has('billing.expense.write') || caps.has('billing.expense.approve')) {
    endpoints.push('/auth/v1/finance/expenses');
  }
  if (caps.has('school.basic.setup') || caps.has('attendance.take')) {
    endpoints.push('/auth/v1/timetable');
  }

  for (const url of endpoints) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) break;
    try {
      await fetch(url, { credentials: 'include', cache: 'no-store' });
    } catch {
      // Best-effort background warmup.
    }
  }
}

export function installOfflineFetchBridge(workspace: ProductionWorkspace): () => void {
  if (typeof window === 'undefined' || typeof window.fetch !== 'function') {
    return () => undefined;
  }

  const scopeKey = workspaceScopeKey(workspace);
  const rawFetch = installedRawFetch ?? window.fetch.bind(window);
  installedRawFetch = rawFetch;
  installedScopeKey = scopeKey;
  void saveWorkspaceSnapshot(workspace);

  const bridgedFetch: typeof fetch = async (input, init) => {
    const relUrl = toRelativeAuthUrl(input);
    if (!relUrl) return rawFetch(input, init);
    const targetInput: RequestInfo | URL =
      isCapacitorNative() && typeof input === 'string' && input.startsWith('/')
        ? resolveApiUrl(input)
        : input;

    const method = (
      init?.method ??
      (typeof Request !== 'undefined' && input instanceof Request ? input.method : 'GET')
    ).toUpperCase();

    if (method === 'GET') {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        const cached = await getReadSnapshot(scopeKey, relUrl);
        if (cached) return offlineSnapshotResponse(cached.data, cached.updatedAt);
      }
      try {
        const response = await rawFetch(targetInput, init);
        if (response.status === 401) {
          void clearAllLocalSchoolData();
          return response;
        }
        const contentType = response.headers.get('content-type') ?? '';
        if (response.ok && contentType.includes('application/json')) {
          void response
            .clone()
            .json()
            .then((json) => putReadSnapshot(scopeKey, relUrl, json))
            .catch(() => undefined);
        }
        return response;
      } catch (error) {
        const cached = await getReadSnapshot(scopeKey, relUrl);
        if (cached) return offlineSnapshotResponse(cached.data, cached.updatedAt);
        throw error;
      }
    }

    if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
      const idempotencyKey = readHeader(input, init, 'idempotency-key');
      const body = typeof init?.body === 'string' ? init.body : null;
      if (!idempotencyKey || body === null) {
        return rawFetch(targetInput, init);
      }
      const moduleLabel = resolveModuleLabel(relUrl);
      const summary = summarizeBody(body, moduleLabel);

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        const entry = await enqueueOfflineMutation({
          scopeKey,
          method,
          url: relUrl,
          body,
          idempotencyKey,
          moduleLabel,
          summary,
        });
        return offlineQueuedResponse(entry.id, entry.idempotencyKey);
      }

      try {
        const response = await rawFetch(targetInput, init);
        if (response.status === 401) {
          void clearAllLocalSchoolData();
        }
        return response;
      } catch {
        const entry = await enqueueOfflineMutation({
          scopeKey,
          method,
          url: relUrl,
          body,
          idempotencyKey,
          moduleLabel,
          summary,
        });
        return offlineQueuedResponse(entry.id, entry.idempotencyKey);
      }
    }

    return rawFetch(targetInput, init);
  };

  window.fetch = bridgedFetch;

  const onOnline = () => {
    void syncOutbox(rawFetch, scopeKey);
  };
  const onSessionEnding = () => {
    void clearAllLocalSchoolData();
  };
  window.addEventListener('online', onOnline);
  window.addEventListener('school-session-ending', onSessionEnding);

  const syncTimer = setInterval(() => {
    if (typeof navigator !== 'undefined' && navigator.onLine !== false) {
      void syncOutbox(rawFetch, scopeKey);
    }
  }, 30_000);

  const warmTimer = setTimeout(() => {
    void warmLocalSchoolDb(workspace);
  }, 1500);

  return () => {
    clearInterval(syncTimer);
    clearTimeout(warmTimer);
    window.removeEventListener('online', onOnline);
    window.removeEventListener('school-session-ending', onSessionEnding);
    if (window.fetch === bridgedFetch) {
      window.fetch = rawFetch;
    }
    if (installedScopeKey === scopeKey) {
      installedScopeKey = undefined;
    }
  };
}
