import { createHttpDatabase } from '@school/database';
import { resolveAuthenticatedBrowserSessionContext, type AuthBindings } from './auth-boundary.js';
import { DurableAuthStore } from './auth-durable-store.js';
import { isAllowedAuthMutationOrigin } from './auth-logout.js';
import { readBoundedUtf8RequestBody } from './bounded-request-body.js';

interface Bindings extends AuthBindings {
  readonly APP_ENV: string;
  readonly DATABASE_URL?: string;
}
const path = '/auth/v1/office/students';
const cardPath = '/auth/v1/office/student-cards';
const uuid = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(v);
function reply(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}
function fail(reason: string, status: number): Response {
  return reply({ ok: false, reason }, status);
}
const fields = [
  'sectionId',
  'admissionDate',
  'birthDate',
  'roll',
  'studentNumber',
  'givenName',
  'familyName',
  'guardianName',
  'phone',
];
export function validOfficeRegistration(
  value: unknown,
  edit = false,
): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const input = value as Record<string, unknown>;
  const expectedFields = edit
    ? [
        'studentId',
        'rosterId',
        'expectedVersion',
        'birthDate',
        'roll',
        'givenName',
        'familyName',
        'guardianName',
        'phone',
      ]
    : fields;
  if (
    Object.keys(input).length !== expectedFields.length ||
    expectedFields.some((key) => !Object.hasOwn(input, key))
  )
    return false;
  if (
    !expectedFields
      .filter((key) => key !== 'roll')
      .every((key) => typeof input[key] === 'string' && input[key].length <= 180)
  )
    return false;
  const date = (v: unknown): boolean =>
    typeof v === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/u.test(v) &&
    Number.isFinite(Date.parse(v + 'T00:00:00Z')) &&
    new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;
  return (
    (edit
      ? typeof input.studentId === 'string' &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(input.studentId) &&
        typeof input.rosterId === 'string' &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(input.rosterId) &&
        typeof input.expectedVersion === 'string' &&
        /^[1-9][0-9]{0,17}$/u.test(input.expectedVersion)
      : typeof input.sectionId === 'string' &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(input.sectionId) &&
        date(input.admissionDate)) &&
    (input.birthDate === '' || date(input.birthDate)) &&
    typeof input.roll === 'number' &&
    Number.isSafeInteger(input.roll) &&
    input.roll > 0 &&
    input.roll <= 2147483647
  );
}
// Only small JPEGs, with bounded dimensions and mandatory frame/SOS markers.
export function decodeCardJpeg(input: unknown): Uint8Array | undefined {
  if (
    typeof input !== 'string' ||
    input.length > 273068 ||
    !/^[A-Za-z0-9+/]+={0,2}$/u.test(input) ||
    input.length % 4 !== 0
  )
    return undefined;
  let b: Uint8Array;
  try {
    b = Uint8Array.from(atob(input), (c) => c.charCodeAt(0));
  } catch {
    return undefined;
  }
  if (
    b.length < 16 ||
    b.length > 204800 ||
    b[0] !== 255 ||
    b[1] !== 216 ||
    b[2] !== 255 ||
    b[b.length - 2] !== 255 ||
    b[b.length - 1] !== 217
  )
    return undefined;
  let i = 2,
    frame = false;
  while (i < b.length - 2) {
    if (b[i++] !== 255) return undefined;
    while (b[i] === 255) i++;
    const marker = b[i++];
    if (
      marker === undefined ||
      marker === 0 ||
      marker === 216 ||
      marker === 217 ||
      (marker >= 208 && marker <= 215) ||
      i + 1 >= b.length
    )
      return undefined;
    const len = (b[i] ?? 0) * 256 + (b[i + 1] ?? 0);
    if (len < 2 || i + len > b.length - 2) return undefined;
    if (marker === 192 || marker === 194) {
      if (frame || len < 8 || b[i + 2] !== 8) return undefined;
      const h = (b[i + 3] ?? 0) * 256 + (b[i + 4] ?? 0),
        w = (b[i + 5] ?? 0) * 256 + (b[i + 6] ?? 0);
      if (h < 1 || w < 1 || h > 640 || w > 640) return undefined;
      frame = true;
    } else if (marker === 218) {
      return frame && i + len < b.length - 2 ? b : undefined;
    } else if (marker >= 192 && marker <= 207 && marker !== 196 && marker !== 204) return undefined;
    i += len;
  }
  return undefined;
}
export function validCardUpload(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const p = value as Record<string, unknown>;
  return (
    Object.keys(p).length === 4 &&
    uuid(p.sectionId) &&
    uuid(p.studentId) &&
    Object.hasOwn(p, 'expectedPhotoId') &&
    (p.expectedPhotoId === null || uuid(p.expectedPhotoId)) &&
    decodeCardJpeg(p.jpeg) !== undefined
  );
}
export async function handleBasicOfficeStudents(
  request: Request,
  env: Bindings,
): Promise<Response | undefined> {
  const url = new URL(request.url);
  const cards = url.pathname === cardPath;
  const management = url.pathname === '/auth/v1/school/management-read';
  if ((!management && !cards && url.pathname !== path) || env.APP_ENV !== 'production')
    return undefined;
  if (
    !(management ? ['GET'] : cards ? ['GET', 'POST'] : ['GET', 'POST', 'PATCH']).includes(
      request.method,
    )
  )
    return fail('method-not-allowed', 405);
  const databaseUrl = env.DATABASE_URL?.trim();
  if (
    !databaseUrl ||
    env.AUTH_SESSION_REGISTRY_SOURCE !== 'database' ||
    env.AUTH_PERMISSION_SOURCE !== 'database' ||
    (env.AUTH_SESSION_SECRET?.trim().length ?? 0) < 32 ||
    (request.method !== 'GET' && env.RUNTIME_MUTATION_SOURCE !== 'database')
  )
    return fail('unavailable', 503);
  let payload: Record<string, unknown>;
  let cardAction = 'list';
  let pagedList = false;
  let key = '';
  if (request.method !== 'GET') {
    if (
      !isAllowedAuthMutationOrigin(
        env.AUTH_ALLOWED_WEB_ORIGINS,
        request.headers.get('origin') ?? undefined,
      )
    )
      return fail('origin-denied', 403);
    key = request.headers.get('idempotency-key') ?? '';
    if (
      !/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/u.test(key) ||
      !/^application\/json(?:\s*;.*)?$/iu.test(request.headers.get('content-type') ?? '')
    )
      return fail('invalid', 400);
    try {
      const body = await readBoundedUtf8RequestBody(request.body, cards ? 280000 : 4096);
      const parsed: unknown = JSON.parse(body ?? '');
      if (cards) {
        if (!validCardUpload(parsed)) return fail('invalid', 400);
        payload = parsed;
        cardAction = 'upload';
      } else {
        if (!validOfficeRegistration(parsed, request.method === 'PATCH'))
          return fail('invalid', 400);
        payload = parsed;
      }
    } catch {
      return fail('invalid', 400);
    }
  } else if (management) {
    const studentId = url.searchParams.get('studentId');
    if (
      url.searchParams.size !== Number(studentId !== null) ||
      (studentId !== null && !uuid(studentId))
    )
      return fail('invalid', 400);
    payload = { studentId };
  } else if (cards) {
    const sectionId = url.searchParams.get('sectionId');
    const studentId = url.searchParams.get('studentId');
    const photoId = url.searchParams.get('photoId');
    if (
      !uuid(sectionId) ||
      (studentId !== null && !uuid(studentId)) ||
      (photoId !== null && (!uuid(photoId) || !studentId)) ||
      url.searchParams.size !== 1 + Number(studentId !== null) + Number(photoId !== null)
    )
      return fail('invalid', 400);
    cardAction = photoId ? 'photo' : 'list';
    payload = { sectionId, ...(studentId ? { studentId } : {}), ...(photoId ? { photoId } : {}) };
  } else {
    const search = url.searchParams.get('search') ?? '';
    const page = url.searchParams.get('page');
    const sectionId = url.searchParams.get('sectionId');
    pagedList = page !== null;
    if (
      search.length > 120 ||
      (pagedList &&
        (!/^[1-9][0-9]{0,4}$/u.test(page ?? '') ||
          Number(page) > 10000 ||
          (sectionId !== null && sectionId !== '' && !uuid(sectionId)) ||
          url.searchParams.size !==
            1 + Number(url.searchParams.has('search')) + Number(sectionId !== null))) ||
      (!pagedList &&
        (sectionId !== null || url.searchParams.size !== Number(url.searchParams.has('search'))))
    )
      return fail('invalid', 400);
    payload = pagedList
      ? { search, page: Number(page), ...(sectionId ? { sectionId } : {}) }
      : { search };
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
      management
        ? 'SELECT platform.basic_management_read($1::uuid,$2::uuid) AS value'
        : cards
          ? 'SELECT platform.basic_student_cards($1::uuid,$2::text,$3::jsonb,$4::text) AS value'
          : pagedList
            ? 'SELECT platform.basic_office_students_page($1::uuid,$2::jsonb) AS value'
            : 'SELECT platform.basic_office_students($1::uuid,$2::text,$3::jsonb,$4::text) AS value',
      management
        ? [session.context.sessionId, payload.studentId]
        : pagedList
          ? [session.context.sessionId, JSON.stringify(payload)]
          : [
              session.context.sessionId,
              cards
                ? cardAction
                : request.method === 'GET'
                  ? 'list'
                  : request.method === 'PATCH'
                    ? 'edit'
                    : 'register',
              JSON.stringify(payload),
              key,
            ],
    );
    const value = rows[0]?.value;
    if (rows.length !== 1 || !value || typeof value !== 'object' || !('ok' in value))
      return fail('unavailable', 503);
    if (value.ok === true && cards && cardAction === 'photo') {
      const bytes =
        'jpeg' in value && typeof value.jpeg === 'string'
          ? decodeCardJpeg(value.jpeg.replace(/\s/g, ''))
          : undefined;
      if (!bytes || !('sha256' in value) || typeof value.sha256 !== 'string')
        return fail('unavailable', 503);
      const hash = Array.from(
        new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.slice().buffer)),
        (b) => b.toString(16).padStart(2, '0'),
      ).join('');
      if (hash !== value.sha256) return fail('unavailable', 503);
      return new Response(bytes.slice().buffer, {
        headers: {
          'content-type': 'image/jpeg',
          'cache-control': 'private, no-store',
          'x-content-type-options': 'nosniff',
          'cross-origin-resource-policy': 'same-origin',
          'content-security-policy': "default-src 'none'; sandbox",
        },
      });
    }
    if (value.ok === true)
      return reply(
        value,
        request.method === 'POST' && 'replayed' in value && value.replayed === false ? 201 : 200,
      );
    const reason =
      'reason' in value && typeof value.reason === 'string' ? value.reason : 'unavailable';
    return fail(
      reason,
      reason === 'session-inactive'
        ? 401
        : reason === 'permission-denied'
          ? 403
          : reason === 'scope-not-found'
            ? 404
            : reason === 'conflict' ||
                reason === 'revision-conflict' ||
                reason === 'existing-photo-review' ||
                reason === 'card-batch-limit'
              ? 409
              : reason === 'invalid'
                ? 400
                : 503,
    );
  } catch {
    return fail('unavailable', 503);
  }
}
