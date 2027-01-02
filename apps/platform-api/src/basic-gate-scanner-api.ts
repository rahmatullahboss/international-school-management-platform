import { createHttpDatabase } from '@school/database';
import { resolveAuthenticatedBrowserSessionContext, type AuthBindings } from './auth-boundary.js';
import { DurableAuthStore } from './auth-durable-store.js';
import { isAllowedAuthMutationOrigin } from './auth-logout.js';
import { decodeCardJpeg } from './basic-office-students-api.js';
import { readBoundedUtf8RequestBody } from './bounded-request-body.js';

export interface GateScannerBindings extends AuthBindings {
  readonly APP_ENV: string;
  readonly DATABASE_URL?: string;
}

const KIOSKS_PATH = '/auth/v1/attendance/gate-kiosks';
const GATE_ROSTER_PATH = '/auth/v1/gate/roster';
const GATE_PHOTO_PATH = '/auth/v1/gate/photo';
const GATE_SCANS_PATH = '/auth/v1/gate/scans';
const PAIRING_BASE_URL = 'https://school.ozzyl.com/gate-scanner';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const IDEMPOTENCY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/u;
const GATE_TOKEN_PATTERN = /^[a-f0-9]{64}$/iu;
const SOURCE_EVENT_KEY_PATTERN = /^qr:[a-f0-9]{64}$/u;
const ISO_UTC_PATTERN =
  /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,3})?Z$/u;
const QR_PAYLOAD_PATTERN = /^v1\.[st]-[0-9a-f]{32}\.[0-9a-f]{16}$/u;
const MAX_GATE_BATCH_BYTES = 131_072;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

function reply(value: unknown, status: number, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...(extraHeaders ?? {}),
    },
  });
}

function fail(reason: string, status: number): Response {
  return reply({ ok: false, reason }, status);
}

export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function buildGatePairingUrl(kioskToken: string, baseUrl = PAIRING_BASE_URL): string {
  // Put kiosk token strictly in the URL hash fragment (#kiosk=...) so it is never sent in HTTP requests or access logs.
  return `${baseUrl.replace(/\/+$/u, '')}#kiosk=${encodeURIComponent(kioskToken)}`;
}

export function parseGateKioskMutation(
  value: unknown,
): { readonly action: 'create' | 'toggle' | 'revoke'; readonly payload: Record<string, unknown> } | undefined {
  if (!isRecord(value)) return undefined;
  const { action, ...payload } = value;
  const keys = Object.keys(payload);
  if (action === 'create') {
    if (
      keys.length !== 1 ||
      typeof payload.label !== 'string' ||
      payload.label.trim().length < 1 ||
      payload.label.trim().length > 80
    ) {
      return undefined;
    }
    return { action, payload: { label: payload.label.trim() } };
  }
  if (action === 'toggle') {
    if (keys.length !== 2 || !isUuid(payload.kioskId) || typeof payload.enabled !== 'boolean') {
      return undefined;
    }
    return { action, payload: { kioskId: payload.kioskId, enabled: payload.enabled } };
  }
  if (action === 'revoke') {
    if (keys.length !== 1 || !isUuid(payload.kioskId)) {
      return undefined;
    }
    return { action, payload: { kioskId: payload.kioskId } };
  }
  return undefined;
}

export interface GateScanBatchRow {
  readonly sourceEventKey: string;
  readonly qrCodePayload: string;
  readonly occurredAtUtc: string;
  readonly direction: 'in' | 'out' | 'auto';
}

export function parseGateScanBatch(value: unknown): readonly GateScanBatchRow[] | undefined {
  if (!isRecord(value) || Object.keys(value).length !== 1 || !Array.isArray(value.scans)) {
    return undefined;
  }
  if (value.scans.length < 1 || value.scans.length > 100) return undefined;
  const parsed: GateScanBatchRow[] = [];
  for (const item of value.scans) {
    if (!isRecord(item)) return undefined;
    const keys = Object.keys(item);
    if (keys.length < 3 || keys.length > 4) return undefined;
    const sourceEventKey = item.sourceEventKey;
    const qrCodePayload = item.qrCodePayload;
    const occurredAtUtc = item.occurredAtUtc;
    const direction = item.direction ?? 'auto';
    if (
      typeof sourceEventKey !== 'string' ||
      !SOURCE_EVENT_KEY_PATTERN.test(sourceEventKey) ||
      typeof qrCodePayload !== 'string' ||
      !QR_PAYLOAD_PATTERN.test(qrCodePayload) ||
      typeof occurredAtUtc !== 'string' ||
      !ISO_UTC_PATTERN.test(occurredAtUtc) ||
      (direction !== 'in' && direction !== 'out' && direction !== 'auto')
    ) {
      return undefined;
    }
    parsed.push({ sourceEventKey, qrCodePayload, occurredAtUtc, direction });
  }
  return parsed;
}

async function resolveKioskTokenHash(request: Request): Promise<string | undefined> {
  const token = request.headers.get('x-gate-token')?.trim() ?? '';
  if (!GATE_TOKEN_PATTERN.test(token)) return undefined;
  return sha256Hex(token.toLowerCase());
}

export async function handleBasicGateScanner(
  request: Request,
  env: GateScannerBindings,
): Promise<Response | undefined> {
  const url = new URL(request.url);
  const isKiosks = url.pathname === KIOSKS_PATH;
  const isRoster = url.pathname === GATE_ROSTER_PATH;
  const isPhoto = url.pathname === GATE_PHOTO_PATH;
  const isScans = url.pathname === GATE_SCANS_PATH;

  if ((!isKiosks && !isRoster && !isPhoto && !isScans) || env.APP_ENV !== 'production') {
    return undefined;
  }

  const databaseUrl = env.DATABASE_URL?.trim();
  if (!databaseUrl) return fail('unavailable', 503);

  // 1. Admin Kiosk Manager: GET/POST /auth/v1/attendance/gate-kiosks
  if (isKiosks) {
    if (request.method !== 'GET' && request.method !== 'POST') {
      return fail('method-not-allowed', 405);
    }
    if (
      env.AUTH_SESSION_REGISTRY_SOURCE !== 'database' ||
      env.AUTH_PERMISSION_SOURCE !== 'database' ||
      (env.AUTH_SESSION_SECRET?.trim().length ?? 0) < 32 ||
      (request.method === 'POST' && env.RUNTIME_MUTATION_SOURCE !== 'database')
    ) {
      return fail('unavailable', 503);
    }

    let action: 'list' | 'create' | 'toggle' | 'revoke' = 'list';
    let payload: Record<string, unknown> = {};
    let key = '';

    if (request.method === 'POST') {
      if (
        !isAllowedAuthMutationOrigin(
          env.AUTH_ALLOWED_WEB_ORIGINS,
          request.headers.get('origin') ?? undefined,
        )
      ) {
        return fail('origin-denied', 403);
      }
      key = request.headers.get('idempotency-key') ?? '';
      if (
        !IDEMPOTENCY_PATTERN.test(key) ||
        !/^application\/json(?:\s*;.*)?$/iu.test(request.headers.get('content-type') ?? '')
      ) {
        return fail('invalid', 400);
      }
      try {
        const raw = await readBoundedUtf8RequestBody(request.body, 4096);
        if (raw === undefined) return fail('payload-too-large', 413);
        const parsed = parseGateKioskMutation(JSON.parse(raw));
        if (!parsed) return fail('invalid', 400);
        action = parsed.action;
        payload = parsed.payload;
      } catch {
        return fail('invalid', 400);
      }
    }

    try {
      const session = await resolveAuthenticatedBrowserSessionContext(
        env,
        request.headers.get('cookie') ?? undefined,
        (id) => new DurableAuthStore(createHttpDatabase(databaseUrl)).isSessionActive(id),
      );
      if (!session.ok) return fail(session.code, session.status);
      const db = createHttpDatabase(databaseUrl);
      const rows = await db.query<{ value: unknown }>(
        'SELECT attendance.basic_gate_kiosk_manage($1::uuid, $2::text, $3::jsonb, $4::text) AS value',
        [session.context.sessionId, action, JSON.stringify(payload), key || null],
      );
      const value = rows[0]?.value;
      if (!isRecord(value) || typeof value.ok !== 'boolean') {
        return fail('unavailable', 503);
      }
      if (value.ok) {
        if (action === 'create' && typeof value.kioskToken === 'string') {
          return reply(
            {
              ...value,
              pairingUrl: buildGatePairingUrl(value.kioskToken),
            },
            201,
          );
        }
        return reply(value, 200);
      }
      const reason = typeof value.reason === 'string' ? value.reason : 'unavailable';
      return fail(
        reason,
        reason === 'session-inactive'
          ? 401
          : reason === 'permission-denied'
            ? 403
            : reason === 'scope-not-found'
              ? 404
              : reason === 'invalid'
                ? 400
                : 503,
      );
    } catch {
      return fail('unavailable', 503);
    }
  }

  // 2. Least-Privilege Kiosk Token Endpoints (/auth/v1/gate/*)
  const tokenHash = await resolveKioskTokenHash(request);
  if (!tokenHash) return fail('kiosk-denied', 401);

  if (isRoster) {
    if (request.method !== 'GET') return fail('method-not-allowed', 405);
    try {
      const db = createHttpDatabase(databaseUrl);
      const rows = await db.query<{ value: unknown }>(
        'SELECT attendance.basic_gate_roster($1::text) AS value',
        [tokenHash],
      );
      const value = rows[0]?.value;
      if (!isRecord(value) || typeof value.ok !== 'boolean') {
        return fail('unavailable', 503);
      }
      if (!value.ok) {
        return fail(typeof value.reason === 'string' ? value.reason : 'kiosk-denied', 401);
      }
      const version = typeof value.rosterVersion === 'string' ? value.rosterVersion : '';
      const etag = version ? `"gate-roster-${version}"` : undefined;
      if (etag && request.headers.get('if-none-match') === etag) {
        return new Response(null, {
          status: 304,
          headers: { etag, 'cache-control': 'private, no-cache' },
        });
      }
      return reply(value, 200, etag ? { etag } : undefined);
    } catch {
      return fail('unavailable', 503);
    }
  }

  if (isPhoto) {
    if (request.method !== 'GET') return fail('method-not-allowed', 405);
    const personId = url.searchParams.get('personId') ?? '';
    const photoId = url.searchParams.get('photoId') ?? '';
    if (!isUuid(personId) || !isUuid(photoId)) return fail('invalid', 400);
    try {
      const db = createHttpDatabase(databaseUrl);
      const rows = await db.query<{ value: unknown }>(
        'SELECT attendance.basic_gate_photo($1::text, $2::uuid, $3::uuid) AS value',
        [tokenHash, personId, photoId],
      );
      const value = rows[0]?.value;
      if (!isRecord(value) || typeof value.ok !== 'boolean') {
        return fail('unavailable', 503);
      }
      if (!value.ok) {
        const reason = typeof value.reason === 'string' ? value.reason : 'kiosk-denied';
        return fail(reason, reason === 'scope-not-found' ? 404 : 401);
      }
      const bytes =
        typeof value.jpeg === 'string'
          ? decodeCardJpeg(value.jpeg.replace(/\s/g, ''))
          : undefined;
      if (!bytes || typeof value.sha256 !== 'string') return fail('unavailable', 503);
      return new Response(bytes.slice().buffer, {
        headers: {
          'content-type': 'image/jpeg',
          'cache-control': 'private, max-age=3600',
          'x-content-type-options': 'nosniff',
          'cross-origin-resource-policy': 'cross-origin',
        },
      });
    } catch {
      return fail('unavailable', 503);
    }
  }

  // POST /auth/v1/gate/scans
  if (request.method !== 'POST') return fail('method-not-allowed', 405);
  const idempotencyKey = request.headers.get('idempotency-key') ?? '';
  if (
    !IDEMPOTENCY_PATTERN.test(idempotencyKey) ||
    !/^application\/json(?:\s*;.*)?$/iu.test(request.headers.get('content-type') ?? '')
  ) {
    return fail('invalid', 400);
  }

  let scans: readonly GateScanBatchRow[];
  try {
    const raw = await readBoundedUtf8RequestBody(request.body, MAX_GATE_BATCH_BYTES);
    if (raw === undefined) return fail('payload-too-large', 413);
    const parsed = parseGateScanBatch(JSON.parse(raw));
    if (!parsed) return fail('invalid', 400);
    scans = parsed;
  } catch {
    return fail('invalid', 400);
  }

  try {
    const db = createHttpDatabase(databaseUrl);
    const rows = await db.query<{ value: unknown }>(
      'SELECT attendance.basic_gate_ingest($1::text, $2::jsonb) AS value',
      [tokenHash, JSON.stringify(scans)],
    );
    const value = rows[0]?.value;
    if (!isRecord(value) || typeof value.ok !== 'boolean') {
      return fail('unavailable', 503);
    }
    if (!value.ok) {
      const reason = typeof value.reason === 'string' ? value.reason : 'kiosk-denied';
      return fail(reason, reason === 'invalid' ? 400 : 401);
    }
    return reply(value, 200);
  } catch {
    return fail('unavailable', 503);
  }
}
