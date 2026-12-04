import { createHttpDatabase, type HttpDatabase } from '@school/database';

import { type AuthLoginBindings } from './auth-login-routes.js';
import { resolveAuthenticatedBrowserSessionContext } from './auth-boundary.js';
import { DurableAuthStore } from './auth-durable-store.js';
import { isAllowedAuthMutationOrigin } from './auth-logout.js';
import {
  createSchoolInvitation,
  digestSchoolInvitation,
  schoolInvitationLink,
} from './school-invitation-token.js';
import { sendSchoolMail, type SchoolMailBindings } from './school-mail.js';
import {
  createSchoolMfaSecret,
  matchSchoolMfaCounter,
  openSchoolMfa,
  sealSchoolMfa,
} from './school-mfa.js';
import { authenticateSchoolPassword } from './school-native-session.js';
import {
  hashSchoolPassword,
  isSchoolPasswordAcceptable,
  verifySchoolPassword,
} from './school-password.js';

export interface SchoolNativeBindings extends AuthLoginBindings, SchoolMailBindings {
  readonly AUTH_NATIVE_ENABLED?: string;
  readonly AUTH_NATIVE_MFA_KEY?: string;
  readonly AUTH_NATIVE_PUBLIC_ORIGIN?: string;
}

interface Row extends Record<string, unknown> {
  value: boolean;
}
interface EnrollmentRow extends Record<string, unknown> {
  email: string;
  mfa_envelope: string | null;
  existing_account?: boolean;
}
interface CredentialRow extends Record<string, unknown> {
  subject: string;
  password_hash: string;
  mfa_envelope: string | null;
  email_verified: boolean;
  disabled: boolean;
  last_mfa_counter: string | number;
  schools: unknown;
}

function json(payload: unknown, status = 200, headers?: HeadersInit): Response {
  return Response.json(payload, {
    status,
    headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', ...headers },
  });
}
function error(code: string, status: number): Response {
  return json({ error: { code } }, status);
}
function config(env: SchoolNativeBindings): boolean {
  return (
    env.AUTH_NATIVE_ENABLED === 'true' &&
    !!env.DATABASE_URL?.trim() &&
    (env.AUTH_SESSION_SECRET?.length ?? 0) >= 32 &&
    (env.AUTH_NATIVE_MFA_KEY?.length ?? 0) >= 32 &&
    env.AUTH_MEMBERSHIP_SOURCE === 'database' &&
    env.AUTH_SESSION_REGISTRY_SOURCE === 'database' &&
    env.AUTH_PERMISSION_SOURCE === 'database' &&
    !!env.RESEND_API_KEY?.trim() &&
    !!env.RESEND_FROM_EMAIL?.trim() &&
    !!env.AUTH_NATIVE_PUBLIC_ORIGIN &&
    isAllowedAuthMutationOrigin(env.AUTH_ALLOWED_WEB_ORIGINS, env.AUTH_NATIVE_PUBLIC_ORIGIN)
  );
}
async function bool(
  db: HttpDatabase,
  sql: string,
  args: readonly (string | number | null)[],
): Promise<boolean> {
  const rows = await db.query<Row>(sql, [...args]);
  return rows.length === 1 && rows[0]?.value === true;
}
async function body(request: Request): Promise<Record<string, unknown> | undefined> {
  if (
    request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json'
  )
    return undefined;
  if (!request.body) return undefined;
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let text = '',
    size = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > 8192) {
        await reader.cancel();
        return undefined;
      }
      text += decoder.decode(next.value, { stream: true });
    }
    text += decoder.decode();
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  } finally {
    reader.releaseLock();
  }
}
function field(input: Record<string, unknown>, key: string): string {
  return typeof input[key] === 'string' ? input[key] : '';
}
function emailAddress(input: string): string | undefined {
  const email = input.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/u.test(email)
    ? email
    : undefined;
}
async function readEnrollment(
  db: HttpDatabase,
  digest: string,
  invite = false,
): Promise<EnrollmentRow | undefined> {
  const rows = await db.query<EnrollmentRow>(
    invite
      ? 'SELECT * FROM iam.school_native_invitation_read($1::text)'
      : 'SELECT email,mfa_envelope FROM iam.school_native_enrollment_read($1::text)',
    [digest],
  );
  return rows.length === 1 ? rows[0] : undefined;
}

export async function handleSchoolNativeRequest(
  request: Request,
  env: SchoolNativeBindings,
): Promise<Response | undefined> {
  const path = new URL(request.url).pathname;
  if (!path.startsWith('/auth/v1/native/')) return undefined;
  if (path === '/auth/v1/native/readiness') {
    if (request.method !== 'GET') return error('method-not-allowed', 405);
    if (!config(env)) return json({ schemaVersion: 1, ready: false });
    try {
      const db = createHttpDatabase(env.DATABASE_URL!);
      const ready = await bool(
        db,
        "SELECT to_regprocedure('iam.school_native_complete(text,text,text,bigint)') IS NOT NULL AND to_regprocedure('iam.school_native_invitation_accept(text,text,text,bigint)') IS NOT NULL AND to_regprocedure('iam.school_native_reset_complete(text,text,text,bigint)') IS NOT NULL AND to_regprocedure('iam.school_native_enable_mfa(uuid,text,text,bigint)') IS NOT NULL AS value",
        [],
      );
      return json({ schemaVersion: 1, ready });
    } catch {
      return json({ schemaVersion: 1, ready: false });
    }
  }
  if (request.method !== 'POST') return error('method-not-allowed', 405);
  if (!config(env)) return error('native-auth-unavailable', 503);
  if (
    !isAllowedAuthMutationOrigin(
      env.AUTH_ALLOWED_WEB_ORIGINS,
      request.headers.get('origin') ?? undefined,
    )
  )
    return error('origin-denied', 403);
  const input = await body(request);
  if (!input) return error('invalid-request', 400);
  const db = createHttpDatabase(env.DATABASE_URL!);
  const mfaKey = env.AUTH_NATIVE_MFA_KEY!;
  const origin = env.AUTH_NATIVE_PUBLIC_ORIGIN!;
  try {
    if (path === '/auth/v1/native/security') {
      const auth = new DurableAuthStore(db);
      const session = await resolveAuthenticatedBrowserSessionContext(
        env,
        request.headers.get('cookie') ?? undefined,
        (id) => auth.isSessionActive(id),
      );
      if (!session.ok) return error('permission-denied', session.status);
      const rows = await db.query<CredentialRow & { email: string }>(
        'SELECT * FROM iam.school_native_security_credential($1::uuid)',
        [session.context.sessionId],
      );
      const row = rows.length === 1 ? rows[0] : undefined;
      if (!row) return error('native-account-required', 403);
      const action = field(input, 'action');
      if (action === 'status') return json({ enabled: !!row.mfa_envelope });
      if (!['begin', 'enable'].includes(action) || row.mfa_envelope)
        return error('invalid-request', 400);
      const credentials = await db.query<CredentialRow>(
        'SELECT * FROM iam.school_native_lookup($1::text)',
        [row.email],
      );
      const current = credentials.length === 1 ? credentials[0] : undefined;
      if (
        !(await verifySchoolPassword(field(input, 'password'), current?.password_hash)) ||
        !current ||
        current.disabled ||
        current.mfa_envelope ||
        current.password_hash !== row.password_hash
      )
        return error('invalid-credentials', 401);
      if (action === 'begin') {
        const secret = createSchoolMfaSecret();
        return json({ secret, envelope: sealSchoolMfa(secret, mfaKey, row.email) });
      }
      const envelope = field(input, 'envelope');
      if (!/^[0-9a-f]{24}:[0-9a-f]{64}:[0-9a-f]{32}$/u.test(envelope))
        return error('invalid-request', 400);
      const counter = matchSchoolMfaCounter(
        openSchoolMfa(envelope, mfaKey, row.email),
        field(input, 'code'),
      );
      if (counter === undefined) return error('invalid-code', 400);
      const enabled = await bool(
        db,
        'SELECT iam.school_native_enable_mfa($1::uuid,$2,$3,$4) AS value',
        [session.context.sessionId, row.password_hash, envelope, counter],
      );
      return enabled ? json({ enabled: true }) : error('invalid-request', 400);
    }
    if (path === '/auth/v1/native/invitations') {
      const auth = new DurableAuthStore(db);
      const session = await resolveAuthenticatedBrowserSessionContext(
        env,
        request.headers.get('cookie') ?? undefined,
        (id) => auth.isSessionActive(id),
      );
      if (!session.ok) return error('permission-denied', session.status);
      // SQL enforces AAL2 or the verified native-owner exception, with tenant scope.
      const action = field(input, 'action'),
        staff = field(input, 'staffId'),
        role = field(input, 'role'),
        invite = field(input, 'invitationId');
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
      if (
        !['list', 'issue', 'revoke'].includes(action) ||
        (action === 'issue' &&
          (!uuid.test(staff) || !['teacher', 'admissions', 'finance', 'cashier'].includes(role))) ||
        (action === 'revoke' && !uuid.test(invite))
      )
        return error('invalid-request', 400);
      const capability = action === 'issue' ? await createSchoolInvitation() : undefined;
      const rows = await db.query<Record<string, unknown>>(
        'SELECT iam.school_native_invitation_admin($1::uuid,$2::text,$3::uuid,$4::text,$5::text,$6::uuid,$7::text) AS value',
        [
          session.context.sessionId,
          action,
          staff || null,
          role || null,
          capability?.tokenDigest ?? null,
          invite || null,
          null,
        ],
      );
      const value = rows[0]?.value;
      if (typeof value !== 'object' || value === null || !('ok' in value) || value.ok !== true)
        return error('invitation-denied', 403);
      if (
        capability &&
        'id' in value &&
        typeof value.id === 'string' &&
        'email' in value &&
        typeof value.email === 'string'
      ) {
        const result = await sendSchoolMail(env, {
          to: value.email,
          subject: 'School staff invitation',
          text: `Your school invited you to create or link your account. Open this link within seven days:\n${schoolInvitationLink(capability.token, origin)}`,
          idempotencyKey: `school-invite/${value.id}`,
        });
        await db.query(
          'SELECT iam.school_native_invitation_admin($1::uuid,$2::text,$3::uuid,$4::text,$5::text,$6::uuid,$7::text)',
          [
            session.context.sessionId,
            'delivery',
            null,
            null,
            null,
            value.id,
            result.ok ? 'sent' : 'failed',
          ],
        );
        return json({ ok: true, delivery: result.ok ? 'sent' : 'failed' });
      }
      return json(value);
    }
    if (path === '/auth/v1/native/reset-request') {
      const email = emailAddress(field(input, 'email'));
      if (!email) return error('invalid-request', 400);
      const { token, tokenDigest } = await createSchoolInvitation();
      const created = await bool(db, 'SELECT iam.school_native_reset_begin($1,$2) AS value', [
        email,
        tokenDigest,
      ]);
      if (created) {
        const link = new URL(`/reset-password#token=${token}`, origin).href;
        const result = await sendSchoolMail(env, {
          to: email,
          subject: 'Reset school account password',
          text: `Reset your password within 30 minutes using your verified email and, if enabled, your authenticator:\n${link}\nIf you did not request this, ignore this email.`,
          idempotencyKey: `school-reset/${tokenDigest}`,
        });
        if (!result.ok)
          return json(
            {
              error: {
                code: 'mail-unavailable',
                reason: result.reason ?? result.code,
                ...(result.status === undefined ? {} : { providerStatus: result.status }),
              },
            },
            503,
          );
      }
      return json({ accepted: true }, 202);
    }
    if (path === '/auth/v1/native/reset-complete' || path === '/auth/v1/native/reset-enrollment') {
      const digest = await digestSchoolInvitation(field(input, 'token'));
      const password = field(input, 'password');
      if (!digest || (path.endsWith('complete') && !isSchoolPasswordAcceptable(password)))
        return error('invalid-request', 400);
      const rows = await db.query<CredentialRow & { email: string }>(
        'SELECT * FROM iam.school_native_reset_read($1::text)',
        [digest],
      );
      const row = rows.length === 1 ? rows[0] : undefined;
      if (!row) return error('invalid-or-expired-link', 400);
      if (path.endsWith('enrollment')) return json({ mfaRequired: !!row.mfa_envelope });
      const counter = row.mfa_envelope
        ? matchSchoolMfaCounter(
            openSchoolMfa(row.mfa_envelope, mfaKey, row.email),
            field(input, 'code'),
          )
        : null;
      if (counter === undefined || (counter !== null && counter <= Number(row.last_mfa_counter)))
        return error('invalid-code', 400);
      const completed = await bool(
        db,
        'SELECT iam.school_native_reset_complete($1,$2,$3,$4) AS value',
        [digest, await hashSchoolPassword(password), row.mfa_envelope, counter],
      );
      return completed ? json({ created: true }, 200) : error('invalid-or-expired-link', 400);
    }
    if (path === '/auth/v1/native/signup') {
      const email = emailAddress(field(input, 'email'));
      const school = field(input, 'schoolName').trim(),
        owner = field(input, 'ownerName').trim();
      if (!email || !school || school.length > 160 || !owner || owner.length > 160)
        return error('invalid-request', 400);
      const { token, tokenDigest } = await createSchoolInvitation();
      const created = await bool(db, 'SELECT iam.school_native_begin($1,$2,$3,$4) AS value', [
        email,
        school,
        owner,
        tokenDigest,
      ]);
      if (created) {
        const link = new URL(`/signup#token=${token}`, origin).href;
        const result = await sendSchoolMail(env, {
          to: email,
          subject: 'Verify your school registration',
          text: `Complete your school registration within 30 minutes:\n${link}\nIf you did not request this, ignore this email.`,
          idempotencyKey: `school-signup/${tokenDigest}`,
        });
        if (!result.ok)
          return json(
            {
              error: {
                code: 'mail-unavailable',
                reason: result.reason ?? result.code,
                ...(result.status === undefined ? {} : { providerStatus: result.status }),
              },
            },
            503,
          );
      }
      return json({ accepted: true }, 202);
    }
    if (
      [
        '/auth/v1/native/enrollment',
        '/auth/v1/native/complete',
        '/auth/v1/native/invite-enrollment',
        '/auth/v1/native/invite-complete',
      ].includes(path)
    ) {
      const invite = path.includes('/invite-');
      const digest = await digestSchoolInvitation(field(input, 'token'));
      if (!digest) return error('invalid-or-expired-link', 400);
      const enrollment = await readEnrollment(db, digest, invite);
      if (!enrollment) return error('invalid-or-expired-link', 400);
      if (path.endsWith('enrollment')) {
        return json({ existing: !!enrollment.existing_account, email: enrollment.email });
      }
      const password = field(input, 'password');
      if (invite && enrollment.existing_account) {
        const rows = await db.query<CredentialRow>(
          'SELECT * FROM iam.school_native_lookup($1::text)',
          [enrollment.email],
        );
        const row = rows.length === 1 ? rows[0] : undefined;
        if (
          !(await verifySchoolPassword(password, row?.password_hash)) ||
          !row ||
          row.disabled ||
          !row.email_verified
        )
          return error('invalid-credentials', 401);
        const counter = row.mfa_envelope
          ? matchSchoolMfaCounter(
              openSchoolMfa(row.mfa_envelope, mfaKey, enrollment.email),
              field(input, 'code'),
            )
          : null;
        if (counter === undefined)
          return error(field(input, 'code') ? 'invalid-code' : 'mfa-required', 400);
        const completed = await bool(
          db,
          'SELECT iam.school_native_invitation_accept($1,$2,$3,$4) AS value',
          [digest, row.password_hash, row.mfa_envelope, counter],
        );
        return completed ? json({ created: true }, 201) : error('invalid-or-expired-link', 400);
      }
      if (!isSchoolPasswordAcceptable(password)) return error('invalid-request', 400);
      const hash = await hashSchoolPassword(password);
      const completed = await bool(
        db,
        invite
          ? 'SELECT iam.school_native_invitation_accept($1,$2,$3,$4) AS value'
          : 'SELECT iam.school_native_complete($1,$2,$3,$4) AS value',
        [digest, hash, null, null],
      );
      return completed ? json({ created: true }, 201) : error('invalid-or-expired-link', 400);
    }
    if (path === '/auth/v1/native/login') {
      const auth = new DurableAuthStore(db);
      let schools: unknown;
      let admitted:
        | { subject: string; hash: string; envelope: string | null; counter: number | null }
        | undefined;
      const tenantId = field(input, 'tenantId');
      const campusId = field(input, 'campusId');
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
      if ((tenantId && !uuid.test(tenantId)) || (campusId && !uuid.test(campusId)))
        return error('invalid-request', 400);
      const result = await authenticateSchoolPassword(
        {
          email: field(input, 'email'),
          password: field(input, 'password'),
          mfaCode: field(input, 'code'),
          sessionSecret: env.AUTH_SESSION_SECRET!,
          selection: { ...(tenantId ? { tenantId } : {}), ...(campusId ? { campusId } : {}) },
        },
        {
          findCredential: async (email) => {
            const rows = await db.query<CredentialRow>(
              'SELECT * FROM iam.school_native_lookup($1::text)',
              [email],
            );
            const row = rows.length === 1 ? rows[0] : undefined;
            schools = row?.schools;
            if (row && !row.mfa_envelope)
              admitted = {
                subject: row.subject,
                hash: row.password_hash,
                envelope: null,
                counter: null,
              };
            return row
              ? {
                  subject: row.subject,
                  passwordHash: row.password_hash,
                  ...(row.mfa_envelope
                    ? {
                        mfaEnvelope: row.mfa_envelope,
                        lastMfaCounter: Number(row.last_mfa_counter),
                      }
                    : {}),
                  emailVerified: row.email_verified,
                  disabled: row.disabled,
                }
              : undefined;
          },
          verifyMfa: (credential, email, code, now, consume) => {
            if (!credential.mfaEnvelope) return Promise.resolve(false);
            const counter = matchSchoolMfaCounter(
              openSchoolMfa(credential.mfaEnvelope, mfaKey, email),
              code,
              now,
            );
            if (
              counter === undefined ||
              !Number.isSafeInteger(credential.lastMfaCounter) ||
              counter <= credential.lastMfaCounter!
            )
              return Promise.resolve(false);
            if (consume)
              admitted = {
                subject: credential.subject,
                hash: credential.passwordHash,
                envelope: credential.mfaEnvelope,
                counter,
              };
            return Promise.resolve(true);
          },
          resolveMembership: (identity, selection) => auth.resolveMembership(identity, selection),
          registerSession: async (claims) => {
            if (!admitted) return false;
            const rows = await db.query<Row>(
              'SELECT iam.school_native_admit_session($1,$2,$3,$4,$5::uuid,$6::uuid,$7::uuid,$8::uuid,$9::uuid,$10::uuid[],to_timestamp($11::double precision),to_timestamp($12::double precision)) AS value',
              [
                admitted.subject,
                admitted.hash,
                admitted.envelope,
                admitted.counter,
                claims.sessionId,
                claims.principalId,
                claims.tenantId,
                claims.membershipId,
                claims.campusId ?? null,
                [...claims.roleIds],
                claims.issuedAt,
                claims.expiresAt,
              ],
            );
            return rows.length === 1 && rows[0]?.value === true;
          },
        },
      );
      if (!result.ok && result.code === 'selection-required')
        return json({
          selectionRequired: true,
          schools: Array.isArray(schools)
            ? schools.filter(
                (item: unknown) =>
                  typeof item === 'object' &&
                  item !== null &&
                  'tenantId' in item &&
                  result.options.some((option) => option.tenantId === item.tenantId),
              )
            : [],
        });
      return result.ok
        ? json({ authenticated: true }, 200, { 'set-cookie': result.setCookie })
        : error(result.code, result.code === 'unavailable' ? 503 : 401);
    }
    return error('not-found', 404);
  } catch {
    return error('native-auth-unavailable', 503);
  }
}
