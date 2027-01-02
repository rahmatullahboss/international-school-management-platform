import type { ProductionWorkspace } from './production-gateway';

const DB_NAME = 'ozzyl_school_local_db';
const DB_VERSION = 1;
const STORE_WORKSPACE = 'workspace_meta';
const STORE_SNAPSHOTS = 'snapshots';
const STORE_OUTBOX = 'outbox';
const WORKSPACE_RECORD_ID = 'current';
const MAX_SNAPSHOTS_PER_SCOPE = 250;

export type OutboxStatus = 'pending' | 'syncing' | 'conflict';

export interface WorkspaceMetaRecord {
  readonly id: string;
  readonly workspace: ProductionWorkspace;
  readonly scopeKey: string;
  readonly savedAt: number;
  readonly lastSyncedAt?: number | undefined;
}

export interface SnapshotRecord {
  readonly key: string;
  readonly scopeKey: string;
  readonly url: string;
  readonly data: unknown;
  readonly updatedAt: number;
}

export interface OutboxEntry {
  readonly id: string;
  readonly scopeKey: string;
  readonly method: string;
  readonly url: string;
  readonly body: string;
  readonly idempotencyKey: string;
  readonly moduleLabel: string;
  readonly summary: string;
  readonly createdAt: number;
  readonly status: OutboxStatus;
  readonly attempts: number;
  readonly lastError?: string | undefined;
  readonly httpStatus?: number | undefined;
}

export interface LocalDbStats {
  readonly snapshotCount: number;
  readonly pendingCount: number;
  readonly conflictCount: number;
  readonly lastSyncedAt: number | null;
}

export interface SyncResult {
  readonly synced: number;
  readonly conflicts: number;
  readonly remaining: number;
  readonly authRequired: boolean;
}

type Listener = () => void;

const listeners = new Set<Listener>();
let dbPromise: Promise<IDBDatabase | null> | undefined;
let activeSync: Promise<SyncResult> | undefined;

// Graceful in-memory fallback when IndexedDB is unavailable (e.g. private mode / unit tests).
const memoryWorkspace = new Map<string, WorkspaceMetaRecord>();
const memorySnapshots = new Map<string, SnapshotRecord>();
const memoryOutbox = new Map<string, OutboxEntry>();

function notify(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors.
    }
  }
}

export function subscribeOfflineDb(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function workspaceScopeKey(workspace: Pick<ProductionWorkspace, 'role' | 'path'>): string {
  return `${workspace.role}:${workspace.path}`;
}

function snapshotKey(scopeKey: string, url: string): string {
  return `${scopeKey}::${url}`;
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_WORKSPACE)) {
          db.createObjectStore(STORE_WORKSPACE, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_SNAPSHOTS)) {
          const store = db.createObjectStore(STORE_SNAPSHOTS, { keyPath: 'key' });
          store.createIndex('by_scope', 'scopeKey', { unique: false });
          store.createIndex('by_updatedAt', 'updatedAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
          const store = db.createObjectStore(STORE_OUTBOX, { keyPath: 'id' });
          store.createIndex('by_scope', 'scopeKey', { unique: false });
          store.createIndex('by_status', 'status', { unique: false });
          store.createIndex('by_createdAt', 'createdAt', { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function idbTransactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export async function saveWorkspaceSnapshot(workspace: ProductionWorkspace): Promise<void> {
  const scopeKey = workspaceScopeKey(workspace);
  const existing = await readWorkspaceMeta();
  const record: WorkspaceMetaRecord = {
    id: WORKSPACE_RECORD_ID,
    workspace,
    scopeKey,
    savedAt: Date.now(),
    lastSyncedAt: existing?.scopeKey === scopeKey ? existing.lastSyncedAt : undefined,
  };
  const db = await openDb();
  if (!db) {
    if (existing && existing.scopeKey !== scopeKey) {
      memorySnapshots.clear();
      memoryOutbox.clear();
    }
    memoryWorkspace.set(WORKSPACE_RECORD_ID, record);
    notify();
    return;
  }
  const tx = db.transaction([STORE_WORKSPACE, STORE_SNAPSHOTS, STORE_OUTBOX], 'readwrite');
  if (existing && existing.scopeKey !== scopeKey) {
    tx.objectStore(STORE_SNAPSHOTS).clear();
    tx.objectStore(STORE_OUTBOX).clear();
  }
  tx.objectStore(STORE_WORKSPACE).put(record);
  await idbTransactionDone(tx).catch(() => undefined);
  notify();
}

async function readWorkspaceMeta(): Promise<WorkspaceMetaRecord | null> {
  const db = await openDb();
  if (!db) return memoryWorkspace.get(WORKSPACE_RECORD_ID) ?? null;
  try {
    const tx = db.transaction(STORE_WORKSPACE, 'readonly');
    const result = await idbRequest<WorkspaceMetaRecord | undefined>(
      tx.objectStore(STORE_WORKSPACE).get(WORKSPACE_RECORD_ID),
    );
    return result ?? null;
  } catch {
    return null;
  }
}

export async function loadValidWorkspaceSnapshot(): Promise<ProductionWorkspace | null> {
  const record = await readWorkspaceMeta();
  if (!record) return null;
  const expiresMs = Date.parse(record.workspace.expiresAt);
  if (!Number.isFinite(expiresMs) || expiresMs <= Date.now()) {
    await clearAllLocalSchoolData();
    return null;
  }
  return record.workspace;
}

export async function clearAllLocalSchoolData(): Promise<void> {
  memoryWorkspace.clear();
  memorySnapshots.clear();
  memoryOutbox.clear();
  const db = await openDb();
  if (db) {
    try {
      const tx = db.transaction([STORE_WORKSPACE, STORE_SNAPSHOTS, STORE_OUTBOX], 'readwrite');
      tx.objectStore(STORE_WORKSPACE).clear();
      tx.objectStore(STORE_SNAPSHOTS).clear();
      tx.objectStore(STORE_OUTBOX).clear();
      await idbTransactionDone(tx);
    } catch {
      // Best-effort wipe.
    }
  }
  notify();
}

export async function putReadSnapshot(
  scopeKey: string,
  url: string,
  data: unknown,
): Promise<void> {
  const record: SnapshotRecord = {
    key: snapshotKey(scopeKey, url),
    scopeKey,
    url,
    data,
    updatedAt: Date.now(),
  };
  const db = await openDb();
  if (!db) {
    memorySnapshots.set(record.key, record);
    if (memorySnapshots.size > MAX_SNAPSHOTS_PER_SCOPE) {
      const oldest = [...memorySnapshots.values()]
        .filter((item) => item.scopeKey === scopeKey)
        .sort((a, b) => a.updatedAt - b.updatedAt);
      for (const item of oldest.slice(0, oldest.length - MAX_SNAPSHOTS_PER_SCOPE)) {
        memorySnapshots.delete(item.key);
      }
    }
    notify();
    return;
  }
  try {
    const tx = db.transaction(STORE_SNAPSHOTS, 'readwrite');
    tx.objectStore(STORE_SNAPSHOTS).put(record);
    await idbTransactionDone(tx);
    notify();
  } catch {
    // Ignore quota/storage errors so live UI is unaffected.
  }
}

export async function getReadSnapshot<T = unknown>(
  scopeKey: string,
  url: string,
): Promise<{ data: T; updatedAt: number } | null> {
  const key = snapshotKey(scopeKey, url);
  const db = await openDb();
  if (!db) {
    const found = memorySnapshots.get(key);
    return found ? { data: found.data as T, updatedAt: found.updatedAt } : null;
  }
  try {
    const tx = db.transaction(STORE_SNAPSHOTS, 'readonly');
    const found = await idbRequest<SnapshotRecord | undefined>(
      tx.objectStore(STORE_SNAPSHOTS).get(key),
    );
    return found ? { data: found.data as T, updatedAt: found.updatedAt } : null;
  } catch {
    return null;
  }
}

export async function enqueueOfflineMutation(input: {
  scopeKey: string;
  method: string;
  url: string;
  body: string;
  idempotencyKey: string;
  moduleLabel: string;
  summary: string;
}): Promise<OutboxEntry> {
  const existing = await listOutboxEntries(input.scopeKey);
  const duplicate = existing.find((item) => item.idempotencyKey === input.idempotencyKey);
  if (duplicate) return duplicate;

  const entry: OutboxEntry = {
    id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `q-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    scopeKey: input.scopeKey,
    method: input.method.toUpperCase(),
    url: input.url,
    body: input.body,
    idempotencyKey: input.idempotencyKey,
    moduleLabel: input.moduleLabel,
    summary: input.summary,
    createdAt: Date.now(),
    status: 'pending',
    attempts: 0,
  };
  const db = await openDb();
  if (!db) {
    memoryOutbox.set(entry.id, entry);
    notify();
    return entry;
  }
  const tx = db.transaction(STORE_OUTBOX, 'readwrite');
  tx.objectStore(STORE_OUTBOX).put(entry);
  await idbTransactionDone(tx);
  notify();
  return entry;
}

export async function listOutboxEntries(scopeKey?: string): Promise<OutboxEntry[]> {
  const db = await openDb();
  let items: OutboxEntry[];
  if (!db) {
    items = [...memoryOutbox.values()];
  } else {
    try {
      const tx = db.transaction(STORE_OUTBOX, 'readonly');
      items = await idbRequest<OutboxEntry[]>(tx.objectStore(STORE_OUTBOX).getAll());
    } catch {
      items = [];
    }
  }
  return items
    .filter((item) => (scopeKey ? item.scopeKey === scopeKey : true))
    .sort((a, b) => a.createdAt - b.createdAt);
}

export async function updateOutboxEntry(
  id: string,
  patch: Partial<Pick<OutboxEntry, 'status' | 'attempts' | 'lastError' | 'httpStatus'>>,
): Promise<void> {
  const db = await openDb();
  if (!db) {
    const existing = memoryOutbox.get(id);
    if (!existing) return;
    memoryOutbox.set(id, { ...existing, ...patch });
    notify();
    return;
  }
  try {
    const tx = db.transaction(STORE_OUTBOX, 'readwrite');
    const store = tx.objectStore(STORE_OUTBOX);
    const existing = await idbRequest<OutboxEntry | undefined>(store.get(id));
    if (existing) {
      store.put({ ...existing, ...patch });
    }
    await idbTransactionDone(tx);
    notify();
  } catch {
    // Ignore update failure.
  }
}

export async function removeOutboxEntry(id: string): Promise<void> {
  const db = await openDb();
  if (!db) {
    memoryOutbox.delete(id);
    notify();
    return;
  }
  try {
    const tx = db.transaction(STORE_OUTBOX, 'readwrite');
    tx.objectStore(STORE_OUTBOX).delete(id);
    await idbTransactionDone(tx);
    notify();
  } catch {
    // Ignore delete failure.
  }
}

export async function retryOutboxEntry(id: string): Promise<void> {
  await updateOutboxEntry(id, {
    status: 'pending',
    lastError: undefined,
    httpStatus: undefined,
  });
}

async function markLastSynced(scopeKey?: string): Promise<void> {
  const existing = await readWorkspaceMeta();
  if (!existing || (scopeKey && existing.scopeKey !== scopeKey)) return;
  const updated: WorkspaceMetaRecord = { ...existing, lastSyncedAt: Date.now() };
  const db = await openDb();
  if (!db) {
    memoryWorkspace.set(WORKSPACE_RECORD_ID, updated);
    return;
  }
  try {
    const tx = db.transaction(STORE_WORKSPACE, 'readwrite');
    tx.objectStore(STORE_WORKSPACE).put(updated);
    await idbTransactionDone(tx);
  } catch {
    // Best-effort timestamp update.
  }
}

export async function getLocalDbStats(scopeKey?: string): Promise<LocalDbStats> {
  const [meta, outbox] = await Promise.all([readWorkspaceMeta(), listOutboxEntries(scopeKey)]);
  let snapshotCount = 0;
  const db = await openDb();
  if (!db) {
    snapshotCount = [...memorySnapshots.values()].filter((s) =>
      scopeKey ? s.scopeKey === scopeKey : true,
    ).length;
  } else {
    try {
      const tx = db.transaction(STORE_SNAPSHOTS, 'readonly');
      const all = await idbRequest<SnapshotRecord[]>(tx.objectStore(STORE_SNAPSHOTS).getAll());
      snapshotCount = all.filter((s) => (scopeKey ? s.scopeKey === scopeKey : true)).length;
    } catch {
      snapshotCount = 0;
    }
  }
  return {
    snapshotCount,
    pendingCount: outbox.filter((item) => item.status === 'pending' || item.status === 'syncing')
      .length,
    conflictCount: outbox.filter((item) => item.status === 'conflict').length,
    lastSyncedAt: meta?.lastSyncedAt ?? null,
  };
}

function conflictMessageForStatus(status: number, reason?: string): string {
  if (reason === 'revision-conflict') return 'সার্ভারে তথ্য আগেই পরিবর্তিত হয়েছে।';
  if (reason === 'permission-denied') return 'এই কাজটির অনুমতি আর নেই।';
  if (reason === 'balance-conflict') return 'ক্যাশ ব্যালেন্সে অমিল রয়েছে।';
  if (reason === 'salary-month-conflict') return 'এই মাসের বেতন আগেই রেকর্ড হয়েছে।';
  if (status === 409) return 'সার্ভারের তথ্যের সঙ্গে কনফ্লিক্ট রয়েছে।';
  if (status === 403) return 'এই কাজের অনুমতি নেই।';
  return 'সার্ভার অনুরোধটি গ্রহণ করেনি। যাচাই করে পুনরায় চেষ্টা করুন।';
}

export function syncOutbox(
  rawFetch: typeof fetch,
  scopeKey?: string,
): Promise<SyncResult> {
  if (activeSync) return activeSync;
  activeSync = (async (): Promise<SyncResult> => {
    const entries = (await listOutboxEntries(scopeKey)).filter((item) => item.status === 'pending');
    let synced = 0;
    let conflicts = 0;
    let authRequired = false;

    for (const entry of entries) {
      await updateOutboxEntry(entry.id, { status: 'syncing', attempts: entry.attempts + 1 });
      try {
        const response = await rawFetch(entry.url, {
          method: entry.method,
          credentials: 'include',
          cache: 'no-store',
          headers: {
            'content-type': 'application/json',
            'idempotency-key': entry.idempotencyKey,
          },
          body: entry.body,
        });
        if (response.status === 401) {
          await updateOutboxEntry(entry.id, { status: 'pending', httpStatus: 401 });
          authRequired = true;
          break;
        }
        if (response.ok) {
          await removeOutboxEntry(entry.id);
          synced += 1;
          continue;
        }
        if (response.status >= 400 && response.status < 500) {
          let reason: string | undefined;
          try {
            const parsed = (await response.json()) as { reason?: string };
            reason = parsed?.reason;
          } catch {
            // Non-JSON error body.
          }
          await updateOutboxEntry(entry.id, {
            status: 'conflict',
            httpStatus: response.status,
            lastError: conflictMessageForStatus(response.status, reason),
          });
          conflicts += 1;
          continue;
        }
        await updateOutboxEntry(entry.id, {
          status: 'pending',
          httpStatus: response.status,
          lastError: 'সার্ভার সাময়িকভাবে ব্যস্ত। আবার চেষ্টা করা হবে।',
        });
        break;
      } catch {
        await updateOutboxEntry(entry.id, {
          status: 'pending',
          lastError: 'নেটওয়ার্ক পাওয়া যায়নি। সংযোগ ফিরলে আবার চেষ্টা হবে।',
        });
        break;
      }
    }

    if (synced > 0) {
      await markLastSynced(scopeKey);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('school-offline-synced', { detail: { synced, conflicts } }),
        );
      }
    }

    const remainingEntries = (await listOutboxEntries(scopeKey)).filter(
      (item) => item.status === 'pending',
    );
    notify();
    return {
      synced,
      conflicts,
      remaining: remainingEntries.length,
      authRequired,
    };
  })().finally(() => {
    activeSync = undefined;
  });
  return activeSync;
}

export function resetOfflineLocalDbForTests(): void {
  memoryWorkspace.clear();
  memorySnapshots.clear();
  memoryOutbox.clear();
  dbPromise = undefined;
  activeSync = undefined;
  listeners.clear();
}
