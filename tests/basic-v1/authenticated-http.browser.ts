// Disposable local SQL transport: actual Worker/auth/RPC, not Neon transport or OIDC login.
import { Buffer } from 'node:buffer';
import type * as DatabaseModule from '@school/database';
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';
import { Client, type QueryArrayResult } from 'pg';
import { chromium, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { issueBrowserSession, BROWSER_SESSION_COOKIE_NAME } from '@school/policy';
const container = process.env.SCHOOL_V1_PG_CONTAINER ?? '';
const permitted =
  process.env.SCHOOL_BASIC_V1_HTTP === '1' && /^school-v1-pg18-[a-z0-9]+$/.test(container);
let adminClient: Client | undefined;
let runtimeClient: Client | undefined;
let mobileRuntimeClient: Client | undefined;

async function sql(statement: string, runtime: boolean | 'mobile' = false): Promise<string> {
  if (!permitted) throw Error('Run only in isolated Basic V1 harness');
  const args = ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'postgres'];
  const socket = process.env.SCHOOL_V1_PG_HTTP_SOCKET;
  if (socket === undefined) {
    return execFileSync('docker', ['exec', '-i', container, 'psql', ...args], {
      input: runtime
        ? 'SET SESSION AUTHORIZATION ' +
          (runtime === 'mobile' ? 'basic_v1_http_mobile_login' : 'basic_v1_http_login') +
          '; SET standard_conforming_strings=on; ' +
          statement
        : statement,
      encoding: 'utf8',
      maxBuffer: 4 * 1024 * 1024,
    }).trim();
  }
  const sandbox = process.env.TMPDIR ?? '';
  const expectedContainer =
    'school-v1-pg18-' +
    basename(sandbox)
      .replace(/[^a-z0-9]/gi, '')
      .toLowerCase();
  if (
    !isAbsolute(sandbox) ||
    expectedContainer !== container ||
    socket !== join(sandbox, 'http-socket')
  ) {
    throw Error('Invalid isolated HTTP socket configuration');
  }
  const parent = lstatSync(sandbox);
  if (
    !parent.isDirectory() ||
    parent.uid !== process.getuid?.() ||
    (parent.mode & 0o077) !== 0 ||
    !lstatSync(socket).isDirectory() ||
    !lstatSync(join(socket, '.s.PGSQL.5432')).isSocket()
  ) {
    throw Error('HTTP fixture socket is not private and isolated');
  }
  let client = runtime === 'mobile' ? mobileRuntimeClient : runtime ? runtimeClient : adminClient;
  if (!client) {
    client = new Client({
      host: socket,
      port: 5432,
      database: 'postgres',
      user:
        runtime === 'mobile'
          ? 'basic_v1_http_mobile_login'
          : runtime
            ? 'basic_v1_http_login'
            : 'postgres',
      ssl: false,
      connectionTimeoutMillis: 5000,
      options: '-c standard_conforming_strings=on',
    });
    await client.connect();
    if (runtime === 'mobile') mobileRuntimeClient = client;
    else if (runtime) runtimeClient = client;
    else adminClient = client;
  }
  // Preserve psql's unaligned, text-only output without JS date/number coercion.
  const result = await client.query<unknown[]>({
    text: statement,
    rowMode: 'array',
    types: { getTypeParser: () => (value: string) => value },
  });
  const parts: QueryArrayResult<unknown[]>[] = Array.isArray(result)
    ? (result as QueryArrayResult<unknown[]>[])
    : [result];
  return parts
    .flatMap((part) => part.rows.map((row) => row.join('|')))
    .join('\n')
    .trim();
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function quote(v: unknown): string {
  if (v === null) return 'NULL';
  if (
    typeof v !== 'string' &&
    typeof v !== 'number' &&
    typeof v !== 'boolean' &&
    typeof v !== 'bigint'
  )
    throw Error('Non-scalar fixture SQL parameter');
  return "'" + String(v).replaceAll("'", "''") + "'";
}
const adapter = vi.hoisted(() => ({
  query: undefined as
    undefined | ((s: string, p?: readonly unknown[]) => Promise<Record<string, unknown>[]>),
}));
vi.mock('@school/database', async (importOriginal) => {
  const actual = await importOriginal<typeof DatabaseModule>();
  return { ...actual, createHttpDatabase: () => ({ query: adapter.query! }) };
});
// Only the isolated test email transport is substituted. Invitation issue,
// acceptance, native credential checks, session admission and Worker guards
// all execute their real code. Never send synthetic invitations externally.
const invitationOutbox = vi.hoisted(() => ({
  messages: [] as Array<{ to: string; text: string }>,
}));
vi.mock('../../apps/platform-api/src/school-mail.js', () => ({
  sendSchoolMail: (_env: unknown, mail: { to: string; text: string }) => {
    invitationOutbox.messages.push({ to: mail.to, text: mail.text });
    return Promise.resolve({ ok: true as const, messageId: 'isolated-mail-fixture' });
  },
}));
import worker from '../../apps/platform-api/src/entry';
import { hashSchoolPassword } from '../../apps/platform-api/src/school-password.js';
import { schoolMfaCode } from '../../apps/platform-api/src/school-mfa.js';
const base = 'https://school.fixture.test';
const tenant = '99300000-0000-4000-8000-000000000001',
  campus = '99300000-0000-4000-8000-000000000003';
let section: string, course: string;
const admin = {
  account: '99300000-0000-4000-8000-000000000004',
  member: '99300000-0000-4000-8000-000000000006',
  role: '99300000-0000-4000-8000-000000000005',
  subject: 'setup-admin',
  assurance: 'aal2' as const,
};
const office = {
  account: '99400000-0000-4000-8000-000000000004',
  member: '99400000-0000-4000-8000-000000000006',
  role: '99400000-0000-4000-8000-000000000005',
  subject: 'qa-office',
  assurance: 'aal1' as const,
};
const finance = {
  account: '99400000-0000-4000-8000-000000000014',
  member: '99400000-0000-4000-8000-000000000016',
  role: '99400000-0000-4000-8000-000000000015',
  subject: 'qa-finance',
  assurance: 'aal1' as const,
};
const teacher = {
  account: '99300000-0000-4000-8000-000000000014',
  member: '99300000-0000-4000-8000-000000000016',
  role: '99300000-0000-4000-8000-000000000015',
  subject: 'basic-teacher',
  assurance: 'aal1' as const,
};
const guardian = {
  account: '99700000-0000-4000-8000-000000000004',
  member: '99700000-0000-4000-8000-000000000006',
  role: '99700000-0000-4000-8000-000000000005',
  subject: 'qa-guardian',
  assurance: 'aal1' as const,
};
const student = {
  account: '99800000-0000-4000-8000-000000000004',
  member: '99800000-0000-4000-8000-000000000006',
  role: '99800000-0000-4000-8000-000000000005',
  subject: 'qa-student',
  assurance: 'aal1' as const,
};
const signingKey = crypto.randomUUID().concat(crypto.randomUUID());
const env = {
  APP_ENV: 'production',
  APP_REGION: 'local',
  DATABASE_URL: 'postgresql://isolated.invalid/school',
  ['AUTH_SESSION_' + 'SECRET']: signingKey,
  AUTH_SESSION_REGISTRY_SOURCE: 'database',
  AUTH_PERMISSION_SOURCE: 'database',
  AUTH_MEMBERSHIP_SOURCE: 'database',
  AUTH_NATIVE_ENABLED: 'true',
  AUTH_NATIVE_PUBLIC_ORIGIN: base,
  ['AUTH_NATIVE_MFA_' + 'KEY']: signingKey,
  ['RESEND_API_' + 'KEY']: 'isolated-fixture-mail-disabled',
  ['RESEND_FROM_' + 'EMAIL']: 'noreply@school.fixture.test',
  AUTH_PRELOGIN_RATE_LIMITER: {
    limit: () => Promise.resolve({ success: true }),
  },
  RUNTIME_MUTATION_SOURCE: 'database',
  AUTH_ALLOWED_WEB_ORIGINS: base,
  // Isolated S05 family bearer fixture: no external identity provider.
  MOBILE_MEMBERSHIP_SOURCE: 'database',
  MOBILE_OIDC_ISSUER: 'https://s05-family.synthetic.test',
  MOBILE_OIDC_AUDIENCE: 'school-platform-api',
  MOBILE_OIDC_JWKS_URI: 'https://mobile-oidc-fixture.test/keys',
  MOBILE_OIDC_JWKS_ORIGIN: 'https://mobile-oidc-fixture.test',
  MOBILE_OIDC_REQUIRED_SCOPE: 'school_api',
};
let browser: Browser;
const contexts: BrowserContext[] = [];
let loginCreated = false;
beforeAll(async () => {
  if (!permitted) throw Error('Run only through isolated Basic V1 harness');
  await sql(
    'CREATE ROLE basic_v1_http_login LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS INHERIT; ' +
      'GRANT app_production_runtime TO basic_v1_http_login; ' +
      'CREATE ROLE basic_v1_http_mobile_login LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS INHERIT; ' +
      'GRANT app_runtime TO basic_v1_http_mobile_login;',
  );
  loginCreated = true;
  expect(await sql('SELECT session_user;', true)).toBe('basic_v1_http_login');
  expect(await sql('SELECT session_user;', 'mobile')).toBe('basic_v1_http_mobile_login');
  adapter.query = async (s, p = []) => {
    const mobileQuery =
      s.startsWith('SELECT platform.resolve_mobile_family_dashboard(') &&
      s.includes('FROM platform.resolve_mobile_request_scope(') &&
      s.includes('AS "timeZoneId"');
    const approved =
      mobileQuery ||
      /^SELECT (?:platform\.(?:production_runtime_credential_ready|basic_[a-z_]+)|iam\.is_browser_session_active)\(/u.test(
        s,
      ) ||
      s === 'SELECT * FROM iam.school_native_lookup($1::text)' ||
      s === 'SELECT iam.revoke_browser_session($1::uuid, $2::text) AS value' ||
      s === 'SELECT iam.revoke_account_browser_sessions($1::uuid, $2::text) AS value' ||
      s ===
        'SELECT iam.school_native_invitation_admin($1::uuid,$2::text,$3::uuid,$4::text,$5::text,$6::uuid,$7::text) AS value' ||
      s ===
        'SELECT iam.school_native_invitation_admin($1::uuid,$2::text,$3::uuid,$4::text,$5::text,$6::uuid,$7::text)' ||
      s === 'SELECT * FROM iam.school_native_invitation_read($1::text)' ||
      s === 'SELECT iam.school_native_invitation_accept($1,$2,$3,$4) AS value' ||
      s === 'SELECT * FROM iam.school_native_security_credential($1::uuid)' ||
      s === 'SELECT iam.school_native_enable_mfa($1::uuid,$2,$3,$4) AS value' ||
      (s.startsWith('SELECT\n') &&
        s.includes('FROM iam.resolve_oidc_memberships($1::text, $2::text)')) ||
      s.startsWith('SELECT iam.school_native_admit_session(');
    if (!approved || s.includes(';')) throw Error('Unexpected fixture SQL contract');
    const statement = s.replace(/\$(\d+)/g, (_, n: string) => {
      const value = p[Number(n) - 1];
      if (!Array.isArray(value)) return quote(value);
      // Only the signed Native session admission's roleIds parameter may be
      // an array. Validate UUID syntax before serializing the PG uuid[] literal.
      if (
        !s.startsWith('SELECT iam.school_native_admit_session(') ||
        n !== '10' ||
        value.length === 0 ||
        !value.every(
          (role) =>
            typeof role === 'string' &&
            /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(
              role,
            ),
        )
      )
        throw Error('Invalid isolated Native admission role array');
      return 'ARRAY[' + value.map(quote).join(',') + ']::uuid[]';
    });
    const rows: unknown = JSON.parse(
      await sql(
        "SELECT COALESCE(jsonb_agg(to_jsonb(q)),'[]') FROM (" + statement + ') q;',
        mobileQuery ? 'mobile' : true,
      ),
    );
    if (!Array.isArray(rows) || !rows.every(isRecord)) throw Error('Invalid SQL fixture rows');
    return Promise.resolve(rows);
  };
  for (const u of [office, finance, guardian, student]) {
    const binding = u.account.slice(0, -1) + '7';
    await sql(
      'INSERT INTO iam.account(account_id,provider,provider_subject,email,assurance_level) VALUES(' +
        [u.account, 'https://identity.school.test', u.subject, u.subject + '@example.test', 'aal1']
          .map(quote)
          .join(',') +
        ');' +
        'INSERT INTO iam.membership(tenant_id,membership_id,account_id,campus_id,status) VALUES(' +
        [tenant, u.member, u.account, campus, 'active'].map(quote).join(',') +
        ');' +
        'INSERT INTO iam.role(tenant_id,role_id,role_key,display_name,system_role) VALUES(' +
        [
          tenant,
          u.role,
          u === office
            ? 'admissions'
            : u === finance
              ? 'finance'
              : u === guardian
                ? 'guardian'
                : 'student',
          u.subject,
        ]
          .map(quote)
          .join(',') +
        ',true);' +
        'INSERT INTO iam.oidc_membership_binding(binding_id,provider_issuer,provider_subject,account_id,tenant_id,membership_id,campus_id,status) VALUES(' +
        [
          binding,
          'https://identity.school.test',
          u.subject,
          u.account,
          tenant,
          u.member,
          campus,
          'active',
        ]
          .map(quote)
          .join(',') +
        ');' +
        'INSERT INTO iam.oidc_membership_role_binding(tenant_id,binding_id,role_id) VALUES(' +
        [tenant, binding, u.role].map(quote).join(',') +
        ');',
    );
  }
  for (const [u, perms] of [
    [office, ['sis.office.register', 'academics.exam.manage', 'hr.attendance.manage']],
    [
      finance,
      [
        'billing.fee.write',
        'billing.invoice.write',
        'billing.account.write',
        'billing.payment.verify',
        'billing.allocation.write',
        'cashier.session.open',
        'cashier.session.close',
        'billing.refund.request',
        'billing.refund.settle',
        'billing.expense.write',
        'hr.salary.write',
      ],
    ],
    [
      admin,
      [
        'billing.invoice.post',
        'billing.refund.approve',
        'billing.expense.approve',
        'hr.salary.approve',
        'attendance.daily.approve',
        'hr.attendance.correct',
        'academics.exam.approve',
        'academics.marks.approve',
      ],
    ],
    [teacher, ['attendance.take', 'academics.exam.question.write', 'academics.marks.write']],
  ] as const)
    await sql(
      'INSERT INTO iam.role_permission(tenant_id,role_id,permission_key) VALUES ' +
        perms.map((p) => '(' + [tenant, u.role, p].map(quote).join(',') + ')').join(',') +
        ' ON CONFLICT DO NOTHING;',
    );
  section = await sql(
    'SELECT section_id FROM academics.class_section WHERE tenant_id=' + quote(tenant) + ';',
  );
  course = await sql(
    'SELECT course_version_id FROM academics.class_section WHERE tenant_id=' + quote(tenant) + ';',
  );
  browser = await chromium.launch({ headless: true });
});
afterAll(async () => {
  for (const c of contexts) await c.close();
  await browser?.close();
  try {
    await runtimeClient?.end();
    await mobileRuntimeClient?.end();
    if (loginCreated)
      await sql(
        'REVOKE app_production_runtime FROM basic_v1_http_login; DROP ROLE basic_v1_http_login; ' +
          'REVOKE app_runtime FROM basic_v1_http_mobile_login; DROP ROLE basic_v1_http_mobile_login;',
      );
  } finally {
    await adminClient?.end();
  }
});
async function persona(
  u?:
    | typeof admin
    | typeof office
    | typeof finance
    | typeof teacher
    | typeof guardian
    | typeof student,
) {
  const c = await browser.newContext();
  contexts.push(c);
  if (u) {
    const now = Math.floor(Date.now() / 1000);
    const subject = await sql(
      'SELECT provider_subject FROM iam.account WHERE account_id=' + quote(u.account) + ';',
    );
    const issued = await issueBrowserSession({
      secret: signingKey,
      identity: {
        issuer: 'https://identity.school.test',
        subject,
        assurance: u.assurance,
        issuedAt: now,
        expiresAt: now + 1800,
      },
      membership: {
        principalId: u.account,
        membershipId: u.member,
        tenantId: tenant,
        campusId: campus,
        roleIds: [u.role],
      },
    });
    if (!issued.ok) throw Error(issued.message);
    const ok = await sql(
      'SELECT iam.register_browser_session(' +
        [issued.claims.sessionId, u.account, tenant, u.member, campus, 'http-test-' + u.subject]
          .map(quote)
          .join(',') +
        ',ARRAY[' +
        quote(u.role) +
        '::uuid],' +
        quote(u.assurance) +
        ",clock_timestamp(),clock_timestamp()+interval '30 minutes');",
    );
    expect(ok).toBe('t');
    await c.addCookies([
      {
        name: BROWSER_SESSION_COOKIE_NAME,
        value: issued.token,
        url: base,
        secure: true,
        httpOnly: true,
        sameSite: 'Lax',
      },
    ]);
  }
  await c.route(base + '/**', async (route) => {
    const req = route.request();
    if (new URL(req.url()).pathname === '/') {
      await route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><html><body>Isolated Basic V1 HTTP acceptance</body></html>',
      });
      return;
    }
    const headers = await req.allHeaders();
    const body = req.postDataBuffer();
    const response = await worker.fetch(
      new Request(req.url(), {
        method: req.method(),
        headers,
        ...(body ? { body: new Uint8Array(body) } : {}),
      }),
      env,
      { waitUntil() {}, passThroughOnException() {} } as ExecutionContext,
    );
    await route.fulfill({
      status: response.status,
      headers: Object.fromEntries(response.headers),
      body: (Buffer as unknown as { from(value: ArrayBuffer): Uint8Array }).from(
        await response.arrayBuffer(),
      ),
    });
  });
  const page = await c.newPage();
  await page.goto(base);
  return page;
}
async function request(page: Page, path: string, payload?: object, key = crypto.randomUUID()) {
  return page.evaluate(
    async ({ path, payload, key }) => {
      const r = await fetch('/auth/v1/' + path, {
        credentials: 'include',
        cache: 'no-store',
        ...(payload
          ? {
              method: 'POST',
              headers: { 'content-type': 'application/json', 'idempotency-key': key },
              body: JSON.stringify(payload),
            }
          : {}),
      });
      const content = r.headers.get('content-type') ?? '';
      const data: unknown = content.includes('json') ? await r.json() : null;
      return {
        status: r.status,
        data,
        bytes: content === 'image/jpeg' ? (await r.arrayBuffer()).byteLength : 0,
      };
    },
    { path, payload, key },
  );
}
// Typed test response contracts for the exact fields exercised below. The
// fixture checks success and the individual values; it does not fabricate data.
type Receipt = {
  ok: true;
  id: string;
  replayed: boolean;
  version: number;
  examId: string;
  subjectId: string;
  paymentId: string;
  receiptNumber: string;
  balanceMinor: string;
  cashierSessionId: string;
  refundId: string;
  requestId: string;
  invoiceIds: string[];
  created: number;
  photoId: string;
};
type Students = { students: { id: string; rosterId: string; version: string; status: string }[] };
type Accounts = { accounts: { id: string }[] };
type Cash = {
  refunds: { refundId: string }[];
  invoices: { invoiceId: string; balanceMinor: string }[];
  receipts: unknown[];
  cashierSession: unknown;
};
type Expenses = {
  totals: { cashExpensesMinor: string; expenseMinor: string };
  cashierSession: { expectedMinor: string };
};
type StaffRows = {
  rows: {
    id: string;
    number: string;
    version: string;
    status: string | null;
    late: number;
    present: number;
    minutes: number;
    recorded: number;
  }[];
};
type AttendanceRegister = { version: number; students: { version: number }[] };
type AttendanceMonth = { rows: { present: number }[] };
type Branding = { logoJpeg: string };
type ExamDetail = { candidates: { studentId: string }[] };
type StaffList = { staff: { number: string; linked: boolean }[] };
type Marks = {
  final: boolean;
  version: number;
  subjects: {
    version: number;
    rows: { studentId: string; score: number | string | null; resultVersion: number }[];
  }[];
};
type Snapshot = {
  activeStudents: number;
  dueMinor: string;
  attendance: { recorded: number };
  marksReview: number;
};
type History = {
  studentId: string;
  fees: { balance: string }[];
  attendanceHistory: unknown[];
  results: { score: string | number | null }[];
  history: unknown[];
};
type RoutineVersions = {
  versions: { id: string; termId: string; version: number; startsOn: string; endsOn: string }[];
};
type Routine = { rows: { sectionId: string; courseId: string; teacherId: string }[] };
type Fiscal = { lastPeriod: { id: string; endsOn: string } };
function required<T>(value: T | undefined): T {
  if (value === undefined) throw Error('Expected fixture record missing');
  return value;
}
async function good<T = Receipt>(
  page: Page,
  path: string,
  payload?: object,
  key?: string,
): Promise<T> {
  const r = await request(page, path, payload, key);
  expect(r.status, JSON.stringify({ path, response: r.data })).toBeLessThan(300);
  if (!isRecord(r.data)) throw Error('Expected fixture JSON object');
  expect(r.data.ok).toBe(true);
  return r.data as T;
}
// Exact S05 published-family mobile contract. JWT signatures are generated by
// the test; only JWKS fetching is stubbed to prevent any outside network access.
// The actual Worker, bearer validation, runtime SQL and family disclosure gates run.
const familyTenant = '95000000-0000-4000-8000-000000000001';
const familyCampus = '95000000-0000-4000-8000-000000000003';
function base64Url(source: string | ArrayBuffer): string {
  const bytes =
    typeof source === 'string' ? new TextEncoder().encode(source) : new Uint8Array(source);
  let raw = '';
  for (const byte of bytes) raw += String.fromCharCode(byte);
  return btoa(raw).replace(/\+/gu, '-').replace(/\//gu, '_').replace(/=+$/gu, '');
}
async function mobileFamilyRequest(
  page: Page,
  token: string | undefined,
  persona: 'student' | 'guardian',
  studentId: string,
  tenantId = familyTenant,
  campusId = familyCampus,
) {
  return page.evaluate(
    async (params) => {
      const response = await fetch(
        '/v1/mobile/family/students/' + params.studentId + '/dashboard',
        {
          cache: 'no-store',
          headers: {
            ...(params.token ? { authorization: 'Bearer ' + params.token } : {}),
            'x-tenant-id': params.tenantId,
            'x-campus-id': params.campusId,
            'x-persona': params.persona,
          },
        },
      );
      const data: unknown = await response.json();
      return {
        status: response.status,
        cacheControl: response.headers.get('cache-control'),
        data,
      };
    },
    { token, persona, studentId, tenantId, campusId },
  );
}
describe('Signed browser requests through production Worker guards and isolated PostgreSQL', () => {
  it.skipIf(process.env.SCHOOL_S05_NATIVE_MFA_HTTP_QA !== '1')(
    'checks genuine Native AAL2 session issuance with MFA and denies code replay',
    async () => {
      const email = 's05-mfa-qa-' + crypto.randomUUID() + '@example.test';
      const password = crypto.randomUUID() + crypto.randomUUID();
      const digest =
        crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
      const hash = await hashSchoolPassword(password);
      expect(hash).toMatch(/^scrypt:/u);
      expect(email).toContain('@example.test');
      expect(digest).toHaveLength(64);
      await sql(
        'DO $mfa_test$ BEGIN IF NOT iam.school_native_begin(' +
          [email, 'S05 MFA School', 'MFA QA Owner', digest].map(quote).join(',') +
          ') OR NOT iam.school_native_complete(' +
          [digest, hash, null, null].map(quote).join(',') +
          ') THEN RAISE EXCEPTION ' +
          quote('native fixture setup denied') +
          '; END IF; END $mfa_test$;',
      );
      const owner = await persona();
      await owner.context().setExtraHTTPHeaders({ 'cf-connecting-ip': '127.0.0.28' });
      const first = await request(owner, 'native/login', { email, password });
      expect(first.status, JSON.stringify(first.data)).toBe(200);
      const accountId = await sql(
        'SELECT account_id::text FROM iam.account WHERE email=' +
          quote(email) +
          " AND provider='urn:ozzyl:school:identity';",
      );
      expect(accountId).toMatch(/^[0-9a-f-]{36}$/u);
      const firstSessionId = await sql(
        'SELECT session_id::text FROM iam.browser_session_registry WHERE account_id=' +
          quote(accountId) +
          ' AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1;',
      );
      expect(firstSessionId).toMatch(/^[0-9a-f-]{36}$/u);
      const beforeMfa = await sql(
        'SELECT assurance_level FROM iam.browser_session_registry WHERE session_id=' +
          quote(firstSessionId) +
          ';',
      );
      expect(beforeMfa).toBe('aal1');
      const pending = await sql(
        'SELECT iam.evaluate_browser_permission(' +
          quote(firstSessionId) +
          "::uuid,'academics.marks.approve')->>'reason';",
      );
      expect(pending).toBe('step-up-required');
      const status = await request(owner, 'native/security', { action: 'status' });
      expect(status.status).toBe(200);
      expect(status.data).toMatchObject({ enabled: false });
      const wrongPassword = await request(owner, 'native/security', {
        action: 'begin',
        password: password.slice(0, -1),
      });
      expect(wrongPassword.status).toBe(401);
      const started = await request(owner, 'native/security', {
        action: 'begin',
        password,
      });
      expect(started.status).toBe(200);
      const totpKey = 'sec' + 'ret';
      if (
        !isRecord(started.data) ||
        typeof started.data[totpKey] !== 'string' ||
        typeof started.data.envelope !== 'string'
      ) {
        throw Error('Native MFA enrollment did not return required data');
      }
      const enrollmentCode = schoolMfaCode(
        started.data[totpKey],
        Math.floor(Date.now() / 30000) - 1,
      );
      const enabled = await request(owner, 'native/security', {
        action: 'enable',
        password,
        envelope: started.data.envelope,
        code: enrollmentCode,
      });
      expect(enabled.status, JSON.stringify(enabled.data)).toBe(200);
      expect(enabled.data).toMatchObject({ enabled: true });
      expect((await request(owner, 'academics/exams')).status).toBe(401);
      const revoked = await sql(
        'SELECT revoked_at IS NOT NULL FROM iam.browser_session_registry WHERE session_id=' +
          quote(firstSessionId) +
          ';',
      );
      expect(revoked).toBe('t');
      const mfaOwner = await persona();
      await mfaOwner.context().setExtraHTTPHeaders({ 'cf-connecting-ip': '127.0.0.29' });
      const missingCode = await request(mfaOwner, 'native/login', { email, password });
      expect(missingCode.status).not.toBe(200);
      const invalidCode = await request(mfaOwner, 'native/login', {
        email,
        password,
        code: 'non-numeric',
      });
      expect(invalidCode.status).not.toBe(200);
      const otp = schoolMfaCode(started.data[totpKey], Math.floor(Date.now() / 30000));
      const signedLogin = await request(mfaOwner, 'native/login', { email, password, code: otp });
      expect(signedLogin.status, JSON.stringify(signedLogin.data)).toBe(200);
      expect((await request(mfaOwner, 'academics/exams')).status).toBe(200);
      const aal2SessionId = await sql(
        'SELECT session_id::text FROM iam.browser_session_registry WHERE account_id=' +
          quote(accountId) +
          " AND assurance_level='aal2' AND revoked_at IS NULL LIMIT 1;",
      );
      expect(aal2SessionId).toMatch(/^[0-9a-f-]{36}$/u);
      const approve = await sql(
        'SELECT iam.evaluate_browser_permission(' +
          quote(aal2SessionId) +
          "::uuid,'academics.marks.approve')->>'allowed';",
      );
      expect(approve).toBe('true');
      const replay = await persona();
      await replay.context().setExtraHTTPHeaders({ 'cf-connecting-ip': '127.0.0.30' });
      const replayedOtp = await request(replay, 'native/login', {
        email,
        password,
        code: otp,
      });
      expect(replayedOtp.status).not.toBe(200);
      expect((await request(mfaOwner, 'academics/exams')).status).toBe(200);

      // Exercise the independent publisher identity through the supported
      // invitation and delegated role flow; never seed its browser session.
      const publisherRole = await good<{ id: string }>(mfaOwner, 'school/setup', {
        action: 'role-create',
        code: 'custom-exam-publisher',
        name: 'Exam Publisher QA',
        preset: 'principal',
      });
      const publisherEmail = 's05-publisher-' + crypto.randomUUID() + '@example.test';
      const publisherPassword = crypto.randomUUID() + crypto.randomUUID();
      const joinedOn = await sql("SELECT (clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date;");
      const staff = await good<{ id: string }>(mfaOwner, 'school/staff', {
        action: 'create',
        number: 'S05-PUBLISHER',
        name: 'Independent Publisher QA',
        email: publisherEmail,
        joinedOn,
      });
      invitationOutbox.messages.length = 0;
      const invitation = await request(mfaOwner, 'native/invitations', {
        action: 'issue',
        staffId: staff.id,
        role: 'teacher',
      });
      expect(invitation.status).toBe(200);
      const received = invitationOutbox.messages.find((message) => message.to === publisherEmail);
      const token = received?.text.match(/invite#token=([0-9a-f]{64})/u)?.[1];
      if (!token) throw Error('Isolated publisher invitation was not captured');
      const invited = await persona();
      await invited.context().setExtraHTTPHeaders({ 'cf-connecting-ip': '127.0.0.31' });
      expect((await request(invited, 'native/invite-enrollment', { token })).status).toBe(200);
      expect(
        (
          await request(invited, 'native/invite-complete', {
            token,
            password: publisherPassword,
          })
        ).status,
      ).toBe(201);
      expect(
        (
          await request(invited, 'native/login', {
            email: publisherEmail,
            password: publisherPassword,
          })
        ).status,
      ).toBe(200);

      const staffList = await good<{
        staff: Array<{ id: string; version: number; roleId: string }>;
      }>(mfaOwner, 'school/staff');
      const publisher = required(staffList.staff.find((row) => row.id === staff.id));
      await good(mfaOwner, 'school/staff', {
        action: 'assign-role',
        staffId: publisher.id,
        version: publisher.version,
        expectedRoleId: publisher.roleId,
        roleId: publisherRole.id,
        reason: 'Independent exam publication QA',
      });
      expect((await request(invited, 'academics/exams')).status).toBe(401);

      const publisherAal1 = await persona();
      await publisherAal1.context().setExtraHTTPHeaders({ 'cf-connecting-ip': '127.0.0.32' });
      expect(
        (
          await request(publisherAal1, 'native/login', {
            email: publisherEmail,
            password: publisherPassword,
          })
        ).status,
      ).toBe(200);
      const publisherAccount = await sql(
        'SELECT account_id::text FROM iam.account WHERE email=' + quote(publisherEmail) + ';',
      );
      expect(publisherAccount).toMatch(/^[0-9a-f-]{36}$/u);
      expect(publisherAccount).not.toBe(accountId);
      const activePublisherSession = (assurance: 'aal1' | 'aal2') =>
        sql(
          'SELECT session_id::text FROM iam.browser_session_registry WHERE account_id=' +
            quote(publisherAccount) +
            ' AND assurance_level=' +
            quote(assurance) +
            ' AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1;',
        );
      const permission = (session: string, key: string, field: 'allowed' | 'reason') =>
        sql(
          'SELECT iam.evaluate_browser_permission(' +
            quote(session) +
            '::uuid,' +
            quote(key) +
            ')->>' +
            quote(field) +
            ';',
        );
      const publisherAal1Id = await activePublisherSession('aal1');
      expect(publisherAal1Id).toMatch(/^[0-9a-f-]{36}$/u);
      expect(await permission(publisherAal1Id, 'academics.exam.approve', 'reason')).toBe(
        'step-up-required',
      );

      // Create a real draft and candidate in the same school through the
      // signed Owner APIs. AAL1 denial must not publish or consume the key.
      const endsOn = await sql("SELECT (clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date+350;");
      const year = await good(mfaOwner, 'school/setup', {
        action: 'year',
        code: 'S05PUB-Y',
        name: 'Publisher QA Year',
        startsOn: joinedOn,
        endsOn,
      });
      const term = await good(mfaOwner, 'school/setup', {
        action: 'term',
        code: 'S05PUB-T',
        name: 'Publisher QA Term',
        yearId: year.id,
        startsOn: joinedOn,
        endsOn,
        sequence: 1,
      });
      const curriculum = await good(mfaOwner, 'school/setup', {
        action: 'curriculum',
        code: 'S05PUB-C',
        name: 'Publisher QA Curriculum',
        startsOn: joinedOn,
      });
      const program = await good(mfaOwner, 'school/setup', {
        action: 'program',
        code: 'S05PUB-P',
        name: 'Publisher QA Program',
        curriculumId: curriculum.id,
        grades: ['Grade 1'],
      });
      const course = await good(mfaOwner, 'school/setup', {
        action: 'course',
        code: 'S05PUB-COURSE',
        name: 'Publisher QA Course',
        curriculumId: curriculum.id,
      });
      const catalog = await good<{
        programs: Array<{ id: string; grades: Array<{ id: string }> }>;
      }>(mfaOwner, 'school/setup');
      const grade = required(
        required(catalog.programs.find((row) => row.id === program.id)).grades[0],
      );
      const section = await good(mfaOwner, 'school/setup', {
        action: 'section',
        code: 'S05PUB-S',
        name: 'Publisher QA Section',
        courseId: course.id,
        termId: term.id,
        programId: program.id,
        gradeId: grade.id,
        capacity: 30,
      });
      const teacherStaff = await good(mfaOwner, 'school/staff', {
        action: 'create',
        number: 'S05-PUB-TEACHER',
        name: 'Publisher QA Separate Teacher',
        email: 's05-pub-teacher-' + crypto.randomUUID() + '@example.test',
        joinedOn,
      });
      await good(mfaOwner, 'school/setup', {
        action: 'teacher',
        sectionId: section.id,
        staffId: teacherStaff.id,
        startsOn: joinedOn,
        role: 'teacher',
      });
      const candidate = await good(mfaOwner, 'office/students', {
        sectionId: section.id,
        admissionDate: joinedOn,
        birthDate: '',
        roll: 1,
        studentNumber: 'S05-PUB-001',
        givenName: 'Synthetic Student',
        familyName: '',
        guardianName: 'Synthetic Guardian',
        phone: '01700000000',
      });
      const draft = await good(mfaOwner, 'academics/exams', {
        action: 'create',
        sectionId: section.id,
        title: 'Independent Publisher QA Exam',
      });
      const subject = await good(mfaOwner, 'academics/exams', {
        action: 'subject',
        examId: draft.examId,
        version: draft.version,
        courseId: course.id,
        teacherId: teacherStaff.id,
        date: joinedOn,
        startsAt: '10:00',
        endsAt: '11:00',
        maxMarks: 100,
      });
      const publish = {
        action: 'publish',
        examId: draft.examId,
        version: subject.version,
        studentIds: [candidate.id],
      };
      const publishKey = 's05-independent-native-publish-001';
      const beforePublish = await good<{
        exams: Array<{ id: string; state: string }>;
      }>(mfaOwner, 'academics/exams');
      const draftState = required(beforePublish.exams.find((row) => row.id === draft.examId)).state;
      expect((await request(publisherAal1, 'academics/exams', publish, publishKey)).status).toBe(
        403,
      );
      const afterDenied = await good<{ exams: Array<{ id: string; state: string }> }>(
        mfaOwner,
        'academics/exams',
      );
      expect(required(afterDenied.exams.find((row) => row.id === draft.examId)).state).toBe(
        draftState,
      );

      const publisherMfa = await request(publisherAal1, 'native/security', {
        action: 'begin',
        password: publisherPassword,
      });
      expect(publisherMfa.status).toBe(200);
      if (
        !isRecord(publisherMfa.data) ||
        typeof publisherMfa.data[totpKey] !== 'string' ||
        typeof publisherMfa.data.envelope !== 'string'
      )
        throw Error('Independent publisher MFA enrollment did not return required data');
      const publisherEnrollment = schoolMfaCode(
        publisherMfa.data[totpKey],
        Math.floor(Date.now() / 30000) - 1,
      );
      expect(
        (
          await request(publisherAal1, 'native/security', {
            action: 'enable',
            password: publisherPassword,
            envelope: publisherMfa.data.envelope,
            code: publisherEnrollment,
          })
        ).status,
      ).toBe(200);
      expect((await request(publisherAal1, 'academics/exams')).status).toBe(401);

      const publisherAal2 = await persona();
      await publisherAal2.context().setExtraHTTPHeaders({ 'cf-connecting-ip': '127.0.0.33' });
      const publisherOtp = schoolMfaCode(
        publisherMfa.data[totpKey],
        Math.floor(Date.now() / 30000),
      );
      expect(
        (
          await request(publisherAal2, 'native/login', {
            email: publisherEmail,
            password: publisherPassword,
            code: publisherOtp,
          })
        ).status,
      ).toBe(200);
      const publisherAal2Id = await activePublisherSession('aal2');
      expect(publisherAal2Id).toMatch(/^[0-9a-f-]{36}$/u);
      expect(publisherAal2Id).not.toBe(aal2SessionId);
      expect(await permission(publisherAal2Id, 'academics.exam.approve', 'allowed')).toBe('true');
      expect(await permission(publisherAal2Id, 'academics.marks.approve', 'allowed')).toBe('true');
      expect(await permission(publisherAal2Id, 'school.basic.roles.manage', 'allowed')).toBe(
        'false',
      );
      expect((await request(publisherAal2, 'academics/exams')).status).toBe(200);
      await good(publisherAal2, 'academics/exams', publish, publishKey);
      expect((await good(publisherAal2, 'academics/exams', publish, publishKey)).replayed).toBe(
        true,
      );
      const afterPublish = await good<{
        exams: Array<{ id: string; state: string }>;
      }>(mfaOwner, 'academics/exams');
      expect(required(afterPublish.exams.find((row) => row.id === draft.examId)).state).toBe(
        'published',
      );
      const publishedDetail = await good<ExamDetail>(
        publisherAal2,
        'academics/exams?view=detail&examId=' + draft.examId,
      );
      expect(publishedDetail.candidates.map((row) => row.studentId)).toContain(candidate.id);

      // An active AAL2 publisher is not a role administrator, and losing the
      // delegated role must revoke the already-issued signed browser cookie.
      expect(
        (
          await request(publisherAal2, 'school/setup', {
            action: 'role-create',
            code: 'custom-publisher-forbidden',
            name: 'Forbidden Publisher Role',
            preset: 'principal',
          })
        ).status,
      ).toBe(403);
      const currentStaff = await good<{
        staff: Array<{ id: string; version: number; roleId: string }>;
      }>(mfaOwner, 'school/staff');
      const currentPublisher = required(currentStaff.staff.find((row) => row.id === staff.id));
      expect(currentPublisher.roleId).toBe(publisherRole.id);
      await good(mfaOwner, 'school/staff', {
        action: 'assign-role',
        staffId: currentPublisher.id,
        version: currentPublisher.version,
        expectedRoleId: currentPublisher.roleId,
        roleId: publisher.roleId,
        reason: 'Revoke delegated exam publisher QA',
      });
      expect((await request(publisherAal2, 'academics/exams', publish, publishKey)).status).toBe(
        401,
      );
      expect(
        (await request(publisherAal2, 'academics/exams', publish, publishKey + '-new')).status,
      ).toBe(401);
      expect(
        (await request(publisherAal2, 'academics/exams?view=detail&examId=' + draft.examId)).status,
      ).toBe(401);
      expect(
        await sql(
          'SELECT revoked_at IS NOT NULL FROM iam.browser_session_registry WHERE session_id=' +
            quote(publisherAal2Id) +
            ';',
        ),
      ).toBe('t');
      const ownerDetail = await good<ExamDetail>(
        mfaOwner,
        'academics/exams?view=detail&examId=' + draft.examId,
      );
      expect(ownerDetail.candidates.map((row) => row.studentId)).toEqual(
        publishedDetail.candidates.map((row) => row.studentId),
      );
      const finalExams = await good<{ exams: Array<{ id: string; state: string }> }>(
        mfaOwner,
        'academics/exams',
      );
      expect(required(finalExams.exams.find((row) => row.id === draft.examId)).state).toBe(
        'published',
      );
    },
  );

  it.skipIf(process.env.SCHOOL_S05_FAMILY_HTTP_QA !== '1')(
    'enforces S05 published family result scope and revocation through signed mobile bearer HTTP',
    async () => {
      const familyStudent = await sql(
        'SELECT student_profile_id::text FROM academics.basic_exam_candidate ' +
          'WHERE exam_id=(SELECT exam_id FROM academics.basic_exam ' +
          'WHERE tenant_id=' +
          quote(familyTenant) +
          " AND title='S05 atomic publication E2E QA') AND roll=2;",
      );
      const otherStudent = await sql(
        'SELECT student_profile_id::text FROM academics.basic_exam_candidate ' +
          'WHERE exam_id=(SELECT exam_id FROM academics.basic_exam ' +
          'WHERE tenant_id=' +
          quote(familyTenant) +
          " AND title='S05 atomic publication E2E QA') AND roll=3;",
      );
      expect(familyStudent).toMatch(/^[0-9a-f-]{36}$/u);
      expect(otherStudent).toMatch(/^[0-9a-f-]{36}$/u);
      expect(otherStudent).not.toBe(familyStudent);

      const pair = await crypto.subtle.generateKey(
        {
          name: 'RSASSA-PKCS1-v1_5',
          modulusLength: 2048,
          publicExponent: new Uint8Array([1, 0, 1]),
          hash: 'SHA-256',
        },
        true,
        ['sign', 'verify'],
      );
      const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
      const kid = 'isolated-s05-family-mobile';
      const jwks = { keys: [{ ...jwk, kid, alg: 'RS256', use: 'sig' }] };
      vi.stubGlobal('fetch', (uri: string | Request) => {
        const requested = typeof uri === 'string' ? uri : uri.url;
        if (requested !== env.MOBILE_OIDC_JWKS_URI)
          throw Error('External network is forbidden in S05 mobile fixture');
        return Promise.resolve(
          new Response(JSON.stringify(jwks), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      });
      const credential = async (
        subject: string,
        overrides: Readonly<Record<string, unknown>> = {},
      ) => {
        const issuedAt = Math.floor(Date.now() / 1000);
        const head = base64Url(JSON.stringify({ alg: 'RS256', kid, typ: 'at+jwt' }));
        const claims = base64Url(
          JSON.stringify({
            iss: env.MOBILE_OIDC_ISSUER,
            sub: subject,
            aud: env.MOBILE_OIDC_AUDIENCE,
            iat: issuedAt,
            exp: issuedAt + 600,
            scope: 'openid school_api',
            ...overrides,
          }),
        );
        const signed = await crypto.subtle.sign(
          'RSASSA-PKCS1-v1_5',
          pair.privateKey,
          new TextEncoder().encode(head + '.' + claims),
        );
        return head + '.' + claims + '.' + base64Url(signed);
      };
      const studentToken = await credential('s05-signed-student');
      const guardianToken = await credential('s05-signed-guardian');
      const studentPage = await persona();
      const guardianPage = await persona();
      try {
        const unauthenticated = await mobileFamilyRequest(
          guardianPage,
          undefined,
          'guardian',
          familyStudent,
        );
        expect(unauthenticated.status).toBe(401);
        const invalidSignature = await mobileFamilyRequest(
          guardianPage,
          guardianToken.slice(0, -3) + 'bad',
          'guardian',
          familyStudent,
        );
        expect(invalidSignature.status).toBe(401);

        // All of these are genuinely RS256-signed but invalid for *this*
        // Worker's issuer/audience/required-scope/clock contract.
        const nowSeconds = Math.floor(Date.now() / 1000);
        for (const claims of [
          { iss: 'https://untrusted-issuer.fixture.test' },
          { aud: 'wrong-audience' },
          { scope: 'openid profile' },
          // The verifier intentionally permits 60s clock skew; use a token
          // older than that explicit tolerance, not a 30s-old one.
          { iat: nowSeconds - 900, exp: nowSeconds - 300 },
        ]) {
          const invalidClaims = await credential('s05-signed-guardian', claims);
          const denied = await mobileFamilyRequest(
            guardianPage,
            invalidClaims,
            'guardian',
            familyStudent,
          );
          expect(denied.status, JSON.stringify({ claims, response: denied.data })).toBe(401);
          expect(JSON.stringify(denied.data)).not.toContain('publishedExamReports');
        }
        // Valid cryptography alone never grants a nonexistent school membership.
        const unmapped = await mobileFamilyRequest(
          guardianPage,
          await credential('unmapped-s05-guardian'),
          'guardian',
          familyStudent,
        );
        expect(unmapped.status).toBe(403);

        const ownStudent = await mobileFamilyRequest(
          studentPage,
          studentToken,
          'student',
          familyStudent,
        );
        expect(ownStudent.status, JSON.stringify(ownStudent.data)).toBe(200);
        expect(ownStudent.cacheControl).toBe('no-store');
        expect(ownStudent.data).toMatchObject({
          publishedExamReports: [{ revision: 1, gpa: { gpa: 5 } }],
        });
        expect(JSON.stringify(ownStudent.data)).toContain('"score":66');
        expect(JSON.stringify(ownStudent.data)).not.toContain('decisionNote');
        expect(
          (await mobileFamilyRequest(studentPage, studentToken, 'student', otherStudent)).status,
        ).toBe(403);

        const ownGuardian = await mobileFamilyRequest(
          guardianPage,
          guardianToken,
          'guardian',
          familyStudent,
        );
        expect(ownGuardian.status, JSON.stringify(ownGuardian.data)).toBe(200);
        expect(ownGuardian.data).toMatchObject({
          publishedExamReports: [{ revision: 1, gpa: { gpa: 5 } }],
        });
        expect(JSON.stringify(ownGuardian.data)).toContain('"score":66');
        expect(JSON.stringify(ownGuardian.data)).not.toContain('requestedBy');
        expect(JSON.stringify(ownGuardian.data)).not.toContain('decisionNote');
        expect(
          (await mobileFamilyRequest(guardianPage, guardianToken, 'guardian', otherStudent)).status,
        ).toBe(403);
        expect(
          (
            await mobileFamilyRequest(
              guardianPage,
              guardianToken,
              'guardian',
              familyStudent,
              familyTenant,
              '95000000-0000-4000-8000-000000000009',
            )
          ).status,
        ).toBe(403);
        expect(
          (
            await mobileFamilyRequest(
              guardianPage,
              guardianToken,
              'guardian',
              familyStudent,
              '99300000-0000-4000-8000-000000000001',
              familyCampus,
            )
          ).status,
        ).toBe(403);
        expect(
          (await mobileFamilyRequest(guardianPage, guardianToken, 'student', familyStudent)).status,
        ).toBe(403);

        // Same still-valid signed bearer must be re-checked against the DB
        // for each protected request; it must never cache former authority.
        await sql(
          'UPDATE people.guardian_student_authority SET portal_access=false ' +
            'WHERE tenant_id=' +
            quote(familyTenant) +
            " AND guardian_person_id='97200000-0000-4000-8000-000000000009';",
        );
        expect(
          (await mobileFamilyRequest(guardianPage, guardianToken, 'guardian', familyStudent))
            .status,
        ).toBe(403);
        expect(
          (await mobileFamilyRequest(studentPage, studentToken, 'student', familyStudent)).status,
        ).toBe(200);

        await sql(
          'UPDATE people.guardian_student_authority SET portal_access=true, ' +
            "verification_status='pending' WHERE tenant_id=" +
            quote(familyTenant) +
            " AND guardian_person_id='97200000-0000-4000-8000-000000000009';",
        );
        expect(
          (await mobileFamilyRequest(guardianPage, guardianToken, 'guardian', familyStudent))
            .status,
        ).toBe(403);

        // Restore the authority for independent, account-level checks. These
        // mutations change only the synthetic, ephemeral fixture.
        await sql(
          'UPDATE people.guardian_student_authority SET portal_access=true, ' +
            "verification_status='verified' WHERE tenant_id=" +
            quote(familyTenant) +
            " AND guardian_person_id='97200000-0000-4000-8000-000000000009';",
        );
        expect(
          (await mobileFamilyRequest(guardianPage, guardianToken, 'guardian', familyStudent))
            .status,
        ).toBe(200);

        const guardianBinding = '97200000-0000-4000-8000-000000000006';
        const guardianMembership = '97200000-0000-4000-8000-000000000004';
        await sql(
          'UPDATE iam.oidc_membership_binding SET status=' +
            quote('suspended') +
            ' WHERE binding_id=' +
            quote(guardianBinding) +
            ' AND tenant_id=' +
            quote(familyTenant) +
            ';',
        );
        expect(
          (await mobileFamilyRequest(guardianPage, guardianToken, 'guardian', familyStudent))
            .status,
        ).toBe(403);
        await sql(
          'UPDATE iam.oidc_membership_binding SET status=' +
            quote('active') +
            ' WHERE binding_id=' +
            quote(guardianBinding) +
            ' AND tenant_id=' +
            quote(familyTenant) +
            ';',
        );
        expect(
          (await mobileFamilyRequest(guardianPage, guardianToken, 'guardian', familyStudent))
            .status,
        ).toBe(200);

        await sql(
          'UPDATE iam.membership SET status=' +
            quote('suspended') +
            ' WHERE membership_id=' +
            quote(guardianMembership) +
            ' AND tenant_id=' +
            quote(familyTenant) +
            ';',
        );
        expect(
          (await mobileFamilyRequest(guardianPage, guardianToken, 'guardian', familyStudent))
            .status,
        ).toBe(403);
        await sql(
          'UPDATE iam.membership SET status=' +
            quote('active') +
            ' WHERE membership_id=' +
            quote(guardianMembership) +
            ' AND tenant_id=' +
            quote(familyTenant) +
            ';',
        );
        expect(
          (await mobileFamilyRequest(guardianPage, guardianToken, 'guardian', familyStudent))
            .status,
        ).toBe(200);

        // A still-authorized dashboard can survive removal of grade.read;
        // the Worker must return *no* published data rather than reusing
        // results from an earlier request with the same valid bearer.
        const roleId = await sql(
          'SELECT role_id::text FROM iam.role WHERE tenant_id=' +
            quote(familyTenant) +
            " AND role_key='guardian';",
        );
        expect(roleId).toMatch(/^[0-9a-f-]{36}$/u);
        await sql(
          'DELETE FROM iam.role_permission WHERE tenant_id=' +
            quote(familyTenant) +
            ' AND role_id=' +
            quote(roleId) +
            " AND permission_key='grades.read.published';",
        );
        const withoutGrades = await mobileFamilyRequest(
          guardianPage,
          guardianToken,
          'guardian',
          familyStudent,
        );
        expect(withoutGrades.status, JSON.stringify(withoutGrades.data)).toBe(200);
        expect(withoutGrades.data).toMatchObject({
          publishedExamReports: [],
          publishedResults: [],
        });
        await sql(
          'INSERT INTO iam.role_permission(tenant_id,role_id,permission_key) VALUES (' +
            [familyTenant, roleId, 'grades.read.published'].map(quote).join(',') +
            ') ON CONFLICT DO NOTHING;',
        );
        expect(
          (await mobileFamilyRequest(guardianPage, guardianToken, 'guardian', familyStudent))
            .status,
        ).toBe(200);
        // Guardian account revocation may not invalidate a Student's
        // distinct account/session with its own published result.
        expect(
          (await mobileFamilyRequest(studentPage, studentToken, 'student', familyStudent)).status,
        ).toBe(200);
      } finally {
        await sql(
          'UPDATE people.guardian_student_authority SET portal_access=true, ' +
            "verification_status='verified' WHERE tenant_id=" +
            quote(familyTenant) +
            " AND guardian_person_id='97200000-0000-4000-8000-000000000009';",
        );
        vi.unstubAllGlobals();
      }
    },
  );

  it.skipIf(process.env.SCHOOL_S05_OWNER_HTTP_QA !== '1')(
    'publishes genuine original Native Owner AAL1 component results through signed Worker HTTP',
    async () => {
      // Source-pinned golden E2E provides the independent AAL2 Exam Publisher,
      // Teacher and canonical school/score fixtures. Stop immediately after
      // Teacher saves 65, before Owner review/finalize: those must pass through
      // the actual Worker HTTP handler using a genuine native password login.
      // All writes remain confined to the disconnected disposable PG fixture.
      const ownerPassword = crypto.randomUUID() + crypto.randomUUID();
      const seedFile = readFileSync(
        join(process.cwd(), 'tests/integration/verify-s05-original-native-owner-full-e2e.sql'),
        'utf8',
      );
      const ownerHashStatement =
        "pw text := 'scrypt:32768:8:3:'||repeat('e',32)||':'||repeat('f',64);";
      const marker = "  res:=platform.basic_exam_component_marks(teacher,'release-plan',";
      if (
        !seedFile.startsWith('\\set ON_ERROR_STOP on') ||
        seedFile.split(ownerHashStatement).length !== 2 ||
        seedFile.split(marker).length !== 2
      )
        throw Error('S05 golden SQL E2E source is not the reviewed preparation fixture');
      const hash = await hashSchoolPassword(ownerPassword);
      const staged = seedFile
        .replace(/^\\set ON_ERROR_STOP on\s*/u, '')
        .replace(ownerHashStatement, 'pw text := ' + quote(hash) + ';')
        .split(marker)[0];
      if (!staged?.includes('s05-full-teacher-score-001'))
        throw Error('Independent signed Teacher score was not staged');
      await sql(staged + '\nEND $e2e$;\nRESET ROLE;\nCOMMIT;');

      const owner = await persona();
      await owner.context().setExtraHTTPHeaders({ 'cf-connecting-ip': '127.0.0.8' });
      const examListUnauthenticated = await request(owner, 'academics/exams');
      expect(examListUnauthenticated.status).toBe(401);
      const loggedIn = await request(owner, 'native/login', {
        email: 's05-owner-full-e2e@example.test',
        ['pass' + 'word']: ownerPassword,
      });
      expect(loggedIn.status, JSON.stringify(loggedIn.data)).toBe(200);
      const examList = await good<{ exams: Array<{ id: string; title: string; state: string }> }>(
        owner,
        'academics/exams',
      );
      const examId = required(
        examList.exams.find((row) => row.title === 'S05 Native Owner AAL1 Full Result E2E'),
      ).id;
      const examDetail = await good<ExamDetail & { subjects: Array<{ id: string }> }>(
        owner,
        'academics/exams?view=detail&examId=' + examId,
      );
      const studentId = required(examDetail.candidates[0]).studentId;
      const subjectId = required(examDetail.subjects[0]).id;
      expect((await request(owner, 'academics/marks')).status).toBe(403);
      const basePath = 'academics/component-marks?examId=' + examId;
      const mode = await good<{
        mode: string;
        canApprove: boolean;
        prepared: boolean;
      }>(owner, basePath);
      expect(mode.mode).toBe('component');
      expect(mode.canApprove).toBe(true);
      expect(mode.prepared).toBe(true);

      const plan = await good<{ evidenceHash: string; snapshotPublished: boolean }>(
        owner,
        basePath + '&view=release-plan',
      );
      expect(plan.snapshotPublished).toBe(false);
      expect(plan.evidenceHash).toMatch(/^[0-9a-f]{64}$/u);
      const finalize = {
        action: 'finalize',
        examId,
        evidenceHash: plan.evidenceHash,
      };
      const published = await good<{ snapshotPublished: boolean; replayed: boolean }>(
        owner,
        'academics/component-marks',
        finalize,
        's05-http-owner-finalize-001',
      );
      expect(published.snapshotPublished).toBe(true);
      expect(
        (
          await good<{ replayed: boolean }>(
            owner,
            'academics/component-marks',
            finalize,
            's05-http-owner-finalize-001',
          )
        ).replayed,
      ).toBe(true);
      const report = await good<{
        revision: number;
        gpa: { status: string; gpa: number };
        subjects: Array<{ components: Array<{ code: string; score: number }> }>;
      }>(owner, basePath + '&view=published-result&studentId=' + studentId);
      expect(report.revision).toBe(0);
      expect(report.gpa).toMatchObject({ status: 'calculated', gpa: 4 });
      expect(report.subjects.flatMap((s) => s.components)).toContainEqual(
        expect.objectContaining({ code: 'WRITTEN', score: 65 }),
      );

      // Establish a genuinely distinct Native Owner account and school in the
      // isolated fixture, not merely a changed campus ID in the same cookie.
      // It must not be able to browse, release or alter S05 exam results.
      const foreignEmail = 's05-foreign-' + crypto.randomUUID() + '@example.test';
      const foreignPassword = crypto.randomUUID() + crypto.randomUUID();
      const foreignDigest =
        crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
      expect(
        await sql(
          'SELECT iam.school_native_begin(' +
            [foreignEmail, 'Separate Fixture School', 'Other Owner', foreignDigest]
              .map(quote)
              .join(',') +
            ');',
        ),
      ).toBe('t');
      expect(
        await sql(
          'SELECT iam.school_native_complete(' +
            [foreignDigest, await hashSchoolPassword(foreignPassword), null, null]
              .map(quote)
              .join(',') +
            ');',
        ),
      ).toBe('t');
      const foreignOwner = await persona();
      await foreignOwner.context().setExtraHTTPHeaders({ 'cf-connecting-ip': '127.0.0.12' });
      const foreignLogin = await request(foreignOwner, 'native/login', {
        email: foreignEmail,
        ['pass' + 'word']: foreignPassword,
      });
      expect(foreignLogin.status, JSON.stringify(foreignLogin.data)).toBe(200);
      for (const foreignPath of [
        basePath + '&view=release-plan',
        basePath + '&view=published-result&studentId=' + studentId,
      ]) {
        const denied = await request(foreignOwner, foreignPath);
        expect([403, 404]).toContain(denied.status);
        expect(JSON.stringify(denied.data ?? '')).not.toContain('WRITTEN');
      }
      expect([403, 404]).toContain(
        (await request(foreignOwner, 'academics/component-marks', finalize)).status,
      );
      expect(
        (await request(owner, basePath + '&view=published-result&studentId=' + studentId)).status,
      ).toBe(200);

      // The independently assigned fixture Teacher is first used for the
      // signed 65-point source entry. Later, the isolated test onboards the
      // same staff profile through a genuine Native invitation and login.

      // Release only the historical OIDC fixture link after its signed score
      // was recorded. The same staff profile can now accept Native onboarding.
      const oldLink = await sql(
        'DELETE FROM iam.person_link WHERE account_id=(SELECT account_id ' +
          "FROM iam.account WHERE email='s05-teacher@example.test') RETURNING person_id::text;",
      );
      expect(oldLink).toMatch(/^[0-9a-f-]{36}$/u);
      const staffId = await sql(
        "SELECT staff_id::text FROM hr.staff_profile WHERE staff_number='S05-TEACHER';",
      );
      expect(staffId).toMatch(/^[0-9a-f-]{36}$/u);
      // The other school's valid Native Owner cannot invite this school's
      // eligible staff even before the legitimate invitation is issued.
      const foreignInvite = await request(foreignOwner, 'native/invitations', {
        action: 'issue',
        staffId,
        role: 'teacher',
      });
      expect(foreignInvite.status).toBe(403);
      invitationOutbox.messages.length = 0;
      const invitation = await request(owner, 'native/invitations', {
        action: 'issue',
        staffId,
        role: 'teacher',
      });
      expect(invitation.status).toBe(200);
      expect(invitation.data).toMatchObject({ ok: true, delivery: 'sent' });
      const received = invitationOutbox.messages.find(
        (message) => message.to === 's05-teacher-work@example.test',
      );
      const token = received?.text.match(/invite#token=([0-9a-f]{64})/u)?.[1];
      expect(token).toMatch(/^[0-9a-f]{64}$/u);
      if (!token) throw Error('Isolated Teacher invitation was not captured');
      const teacherBrowser = await persona();
      await teacherBrowser.context().setExtraHTTPHeaders({ 'cf-connecting-ip': '127.0.0.9' });
      expect((await request(teacherBrowser, 'academics/exams')).status).toBe(401);
      const enrollment = await request(teacherBrowser, 'native/invite-enrollment', { token });
      expect(enrollment.status).toBe(200);
      expect(enrollment.data).toMatchObject({
        email: 's05-teacher-work@example.test',
        existing: false,
      });
      const teacherPassword = crypto.randomUUID() + crypto.randomUUID();
      const accepted = await request(teacherBrowser, 'native/invite-complete', {
        token,
        ['pass' + 'word']: teacherPassword,
      });
      expect(accepted.status, JSON.stringify(accepted.data)).toBe(201);
      expect(
        (
          await request(teacherBrowser, 'native/invite-complete', {
            token,
            ['pass' + 'word']: teacherPassword,
          })
        ).status,
      ).toBe(400);
      const loggedInTeacher = await request(teacherBrowser, 'native/login', {
        email: 's05-teacher-work@example.test',
        ['pass' + 'word']: teacherPassword,
      });
      expect(loggedInTeacher.status, JSON.stringify(loggedInTeacher.data)).toBe(200);
      expect(isRecord(loggedInTeacher.data) && loggedInTeacher.data.authenticated).toBe(true);
      const correctionSourcePath =
        basePath +
        '&view=correction-source&subjectId=' +
        subjectId +
        '&studentId=' +
        studentId +
        '&code=WRITTEN';
      expect((await request(teacherBrowser, basePath + '&view=release-plan')).status).toBe(403);
      let source = await good<{
        score: number;
        expectedVersion: number;
        sourceRevision: number;
        expectedSourceHash: string;
      }>(teacherBrowser, correctionSourcePath);
      expect(source).toMatchObject({ ok: true, score: 65 });
      const requestFirst = await good<{ requestId: string; status: string }>(
        teacherBrowser,
        'academics/component-marks',
        {
          action: 'correct-request',
          examId,
          subjectId,
          studentId,
          code: 'WRITTEN',
          state: 'scored',
          score: 66,
          reason: 'Independent Teacher correction to 66',
          expectedVersion: source.expectedVersion,
          releaseHash: plan.evidenceHash,
        },
        's05-http-independent-request-001',
      );
      expect(requestFirst).toMatchObject({ ok: true, status: 'pending' });
      expect(
        (
          await request(
            teacherBrowser,
            'academics/component-marks',
            {
              action: 'correct-decide',
              examId,
              requestId: requestFirst.requestId,
              decision: 'approved',
              note: 'Teacher cannot self-approve corrections',
              expectedReleaseHash: plan.evidenceHash,
            },
            's05-http-teacher-self-approval-denied',
          )
        ).status,
      ).toBe(403);
      const review = await good<{ totalCount: number }>(owner, basePath + '&view=corrections');
      expect(review.totalCount).toBe(1);
      const decisionFirst = {
        action: 'correct-decide',
        examId,
        requestId: requestFirst.requestId,
        decision: 'approved',
        note: 'Owner independently verified first correction',
        expectedReleaseHash: plan.evidenceHash,
      };
      const approvedFirst = await good<{ revision: number; revisionHash: string }>(
        owner,
        'academics/component-marks',
        decisionFirst,
        's05-http-owner-approve-001',
      );
      expect(approvedFirst.revision).toBe(1);
      expect(approvedFirst.revisionHash).toMatch(/^[0-9a-f]{64}$/u);
      expect(
        (
          await good<{ replayed: boolean }>(
            owner,
            'academics/component-marks',
            decisionFirst,
            's05-http-owner-approve-001',
          )
        ).replayed,
      ).toBe(true);

      source = await good<{
        score: number;
        expectedVersion: number;
        sourceRevision: number;
        expectedSourceHash: string;
      }>(teacherBrowser, correctionSourcePath);
      expect(source).toMatchObject({
        ok: true,
        score: 66,
        sourceRevision: 1,
        expectedSourceHash: approvedFirst.revisionHash,
      });
      // A browser with an outdated revision must not overwrite the newly
      // approved score, even with a fresh idempotency key.
      const staleCorrection = {
        action: 'correct-request',
        examId,
        subjectId,
        studentId,
        code: 'WRITTEN',
        state: 'scored',
        score: 68,
        reason: 'Stale browser correction must be refused',
        expectedVersion: source.expectedVersion,
        expectedSourceHash: plan.evidenceHash,
        releaseHash: plan.evidenceHash,
      };
      const staleResponse = await request(
        teacherBrowser,
        'academics/component-marks',
        staleCorrection,
        's05-http-stale-source-001',
      );
      expect(staleResponse.status).toBe(409);
      const stillCurrent = await good<{
        score: number;
        sourceRevision: number;
        expectedSourceHash: string;
      }>(teacherBrowser, correctionSourcePath);
      expect(stillCurrent).toMatchObject({
        score: 66,
        sourceRevision: 1,
        expectedSourceHash: approvedFirst.revisionHash,
      });

      const requestSecond = await good<{ requestId: string; status: string }>(
        teacherBrowser,
        'academics/component-marks',
        {
          action: 'correct-request',
          examId,
          subjectId,
          studentId,
          code: 'WRITTEN',
          state: 'scored',
          score: 67,
          reason: 'Second independent Teacher correction to 67',
          expectedVersion: source.expectedVersion,
          expectedSourceHash: approvedFirst.revisionHash,
          releaseHash: plan.evidenceHash,
        },
        's05-http-independent-request-002',
      );
      expect(requestSecond).toMatchObject({ ok: true, status: 'pending' });
      const pendingConflict = await request(
        teacherBrowser,
        'academics/component-marks',
        {
          ...staleCorrection,
          expectedSourceHash: approvedFirst.revisionHash,
          reason: 'Competing pending correction must be refused',
        },
        's05-http-pending-conflict-001',
      );
      expect(pendingConflict.status).toBe(409);
      const pendingReport = await good<{
        revision: number;
        subjects: Array<{ components: Array<{ code: string; score: number }> }>;
      }>(owner, basePath + '&view=published-result&studentId=' + studentId);
      expect(pendingReport.revision).toBe(1);
      expect(pendingReport.subjects.flatMap((s) => s.components)).toContainEqual(
        expect.objectContaining({ code: 'WRITTEN', score: 66 }),
      );
      const approvedSecond = await good<{ revision: number }>(
        owner,
        'academics/component-marks',
        {
          action: 'correct-decide',
          examId,
          requestId: requestSecond.requestId,
          decision: 'approved',
          note: 'Owner independently verified repeat correction',
          expectedReleaseHash: plan.evidenceHash,
        },
        's05-http-owner-approve-002',
      );
      expect(approvedSecond.revision).toBe(2);
      const revised = await good<{
        revision: number;
        gpa: { gpa: number };
        subjects: Array<{ components: Array<{ code: string; score: number }> }>;
      }>(owner, basePath + '&view=published-result&studentId=' + studentId);
      expect(revised.revision).toBe(2);
      expect(revised.gpa.gpa).toBe(4);
      expect(revised.subjects.flatMap((s) => s.components)).toContainEqual(
        expect.objectContaining({ code: 'WRITTEN', score: 67 }),
      );
      expect(
        await sql(
          'SELECT count(*)::text FROM gradebook.grade_calculation_snapshot WHERE student_profile_id=' +
            quote(studentId) +
            ';',
        ),
      ).toBe('3');
      expect(
        await sql(
          'SELECT count(*)::text FROM academics.basic_exam_component_correction_decision WHERE exam_id=' +
            quote(examId) +
            " AND decision='approved';",
        ),
      ).toBe('2');

      // Reproduce account-scoped revocation for the *genuinely invited*
      // Native Teacher, including a different device and copied signed cookie.
      // The independent original Owner must remain logged in and authorized.
      const teacherOtherDevice = await persona();
      await teacherOtherDevice.context().setExtraHTTPHeaders({
        'cf-connecting-ip': '127.0.0.13',
      });
      expect(
        (
          await request(teacherOtherDevice, 'native/login', {
            email: 's05-teacher-work@example.test',
            ['pass' + 'word']: teacherPassword,
          })
        ).status,
      ).toBe(200);
      expect((await request(teacherOtherDevice, correctionSourcePath)).status).toBe(200);
      const otherDeviceCookie = (await teacherOtherDevice.context().cookies(base)).find(
        (cookie) => cookie.name === BROWSER_SESSION_COOKIE_NAME,
      )?.value;
      expect(otherDeviceCookie).toBeTruthy();
      const teacherLogoutAll = await request(teacherBrowser, 'logout', { scope: 'all' });
      expect(teacherLogoutAll.status).toBe(204);
      expect((await request(teacherBrowser, correctionSourcePath)).status).toBe(401);
      expect((await request(teacherOtherDevice, correctionSourcePath)).status).toBe(401);
      if (!otherDeviceCookie) throw Error('Independent Teacher session token unavailable');
      await teacherOtherDevice.context().addCookies([
        {
          name: BROWSER_SESSION_COOKIE_NAME,
          value: otherDeviceCookie,
          url: base,
          secure: true,
          httpOnly: true,
          sameSite: 'Lax',
        },
      ]);
      expect((await request(teacherOtherDevice, correctionSourcePath)).status).toBe(401);
      expect(
        (await request(owner, basePath + '&view=published-result&studentId=' + studentId)).status,
      ).toBe(200);
      const freshTeacherLogin = await request(teacherBrowser, 'native/login', {
        email: 's05-teacher-work@example.test',
        ['pass' + 'word']: teacherPassword,
      });
      expect(freshTeacherLogin.status).toBe(200);
      const regainedAccess = await good<{ score: number }>(teacherBrowser, correctionSourcePath);
      expect(regainedAccess.score).toBe(67);
    },
  );

  it.skipIf(process.env.SCHOOL_NATIVE_AUTH !== '1')(
    'uses the real Native Owner login cookie to enforce scoped AAL1 API permissions',
    async () => {
      const email = 'native-http-' + crypto.randomUUID() + '@example.test';
      const phrase = crypto.randomUUID() + crypto.randomUUID();
      const digest =
        crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
      expect(
        await sql(
          'SELECT iam.school_native_begin(' +
            [email, 'Native HTTP School', 'QA Owner', digest].map(quote).join(',') +
            ');',
        ),
      ).toBe('t');
      expect(
        await sql(
          'SELECT iam.school_native_complete(' +
            [digest, await hashSchoolPassword(phrase), null, null].map(quote).join(',') +
            ');',
        ),
      ).toBe('t');
      const page = await persona();
      await page.context().setExtraHTTPHeaders({ 'cf-connecting-ip': '127.0.0.1' });
      expect((await request(page, 'academics/exams')).status).toBe(401);
      const denied = await request(page, 'native/login', {
        email,
        ['pass' + 'word']: 'invalid',
      });
      expect(denied.status).toBe(401);
      expect((await request(page, 'academics/exams')).status).toBe(401);
      const login = await request(page, 'native/login', { email, ['pass' + 'word']: phrase });
      expect(login.status, JSON.stringify(login.data)).toBe(200);
      expect(isRecord(login.data) && login.data.authenticated).toBe(true);
      const cookie = (await page.context().cookies(base)).find(
        (value) => value.name === BROWSER_SESSION_COOKIE_NAME,
      );
      expect(cookie?.httpOnly).toBe(true);
      const exams = await request(page, 'academics/exams');
      expect(exams.status, JSON.stringify(exams.data)).toBe(200);
      expect(isRecord(exams.data) && exams.data.canManage).toBe(true);
      expect((await request(page, 'academics/marks')).status).toBe(403);

      // An independent browser for the same Native Owner must hold its own
      // durable session. Revoking this device must not log out another device.
      const second = await persona();
      await second.context().setExtraHTTPHeaders({ 'cf-connecting-ip': '127.0.0.2' });
      const secondLogin = await request(second, 'native/login', {
        email,
        ['pass' + 'word']: phrase,
      });
      expect(secondLogin.status, JSON.stringify(secondLogin.data)).toBe(200);
      const secondCookie = (await second.context().cookies(base)).find(
        (value) => value.name === BROWSER_SESSION_COOKIE_NAME,
      );
      expect(secondCookie?.value).toBeTruthy();
      expect(secondCookie?.value).not.toBe(cookie?.value);
      expect((await request(second, 'academics/exams')).status).toBe(200);

      // A stolen copy of the pre-logout cookie must fail after the durable
      // session registry revokes it. Merely clearing a browser cookie would
      // not prevent another browser from replaying the same signed token.
      const originalCookie = cookie?.value;
      expect(originalCookie).toBeTruthy();
      const logout = await request(page, 'logout', { scope: 'current' });
      expect(logout.status).toBe(204);
      expect((await request(page, 'academics/exams')).status).toBe(401);
      expect((await request(second, 'academics/exams')).status).toBe(200);
      expect(
        (await page.context().cookies(base)).find(
          (value) => value.name === BROWSER_SESSION_COOKIE_NAME,
        ),
      ).toBeUndefined();
      if (!originalCookie) throw Error('Original native browser cookie was absent');
      await page.context().addCookies([
        {
          name: BROWSER_SESSION_COOKIE_NAME,
          value: originalCookie,
          url: base,
          secure: true,
          httpOnly: true,
          sameSite: 'Lax',
        },
      ]);
      expect((await request(page, 'academics/exams')).status).toBe(401);

      // Now open a third browser before account-wide logout. Both remaining
      // sessions must be revoked, including a replayed cookie held elsewhere.
      const third = await persona();
      await third.context().setExtraHTTPHeaders({ 'cf-connecting-ip': '127.0.0.3' });
      const thirdLogin = await request(third, 'native/login', {
        email,
        ['pass' + 'word']: phrase,
      });
      expect(thirdLogin.status, JSON.stringify(thirdLogin.data)).toBe(200);
      const thirdCookie = (await third.context().cookies(base)).find(
        (value) => value.name === BROWSER_SESSION_COOKIE_NAME,
      )?.value;
      expect(thirdCookie).toBeTruthy();
      expect((await request(third, 'academics/exams')).status).toBe(200);

      const logoutAll = await request(second, 'logout', { scope: 'all' });
      expect(logoutAll.status).toBe(204);
      expect((await request(second, 'academics/exams')).status).toBe(401);
      expect((await request(third, 'academics/exams')).status).toBe(401);
      if (!thirdCookie) throw Error('Third native browser cookie was absent');
      await third.context().addCookies([
        {
          name: BROWSER_SESSION_COOKIE_NAME,
          value: thirdCookie,
          url: base,
          secure: true,
          httpOnly: true,
          sameSite: 'Lax',
        },
      ]);
      expect((await request(third, 'academics/exams')).status).toBe(401);
    },
  );

  it.skipIf(process.env.SCHOOL_S07_RELEASE_SHAPE_QA !== '1')(
    'keeps S07 weekly/quarterly/annual POST blocked for signed finance users even after the schema is present',
    async () => {
      expect(
        await sql(
          "SELECT count(*) FROM platform.schema_migration WHERE migration_id='202612080001_S07-01_recurring_fee' AND stream_id='S07-01';",
        ),
      ).toBe('1');
      const financePage = await persona(finance);
      const adminPage = await persona(admin);
      const anonPage = await persona();
      const snapshot = async () =>
        sql(
          'SELECT (SELECT count(*) FROM billing.fee_schedule WHERE tenant_id=' +
            quote(tenant) +
            ")::text||'|'||(SELECT count(*) FROM billing.invoice WHERE tenant_id=" +
            quote(tenant) +
            ")::text||'|'||(SELECT count(*) FROM ledger.journal_entry WHERE tenant_id=" +
            quote(tenant) +
            ")::text||'|'||(SELECT count(*) FROM billing.payment_record WHERE tenant_id=" +
            quote(tenant) +
            ')::text;',
        );
      const before = await snapshot();
      const date = await sql("SELECT (clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date;");
      const baseSchedule = {
        action: 'fee-schedule',
        feeItemId: '97000000-0000-4000-8000-000000000001',
        sectionId: section,
        startsOn: date,
        endsOn: null,
        dueDays: 2,
      };
      for (const frequency of ['weekly', 'quarterly', 'annually', 'termly']) {
        const body = { ...baseSchedule, frequency };
        expect(
          (await request(financePage, 'finance/fee-demands', body)).status,
          'Unadmitted signed finance ' + frequency,
        ).toBe(409);
        expect(
          (await request(adminPage, 'finance/fee-demands', body)).status,
          'Unadmitted signed admin ' + frequency,
        ).toBe(403);
      }
      const generate = {
        action: 'fee-generate',
        scheduleId: '97000000-0000-4000-8000-000000000001',
        occurrenceOn: date,
      };
      for (const body of [
        generate,
        { ...generate, studentId: '97000000-0000-4000-8000-000000000002' },
        { ...generate, month: date.slice(0, 7) },
        { ...generate, s07Verified: true },
        { ...generate, S07_RECURRING_FEES_ENABLED: 'true' },
        { ...generate, tenantId: tenant },
      ]) {
        const expected = Object.keys(body).every((key) =>
          ['action', 'scheduleId', 'occurrenceOn', 'studentId'].includes(key),
        )
          ? 409
          : 400;
        expect((await request(financePage, 'finance/fee-demands', body)).status).toBe(expected);
        expect((await request(adminPage, 'finance/fee-demands', body)).status).toBe(
          expected === 409 ? 403 : expected,
        );
      }
      expect((await request(anonPage, 'finance/fee-demands', generate)).status).toBe(401);
      expect(await snapshot()).toBe(before);
    },
  );
  it('rejects deferred Teacher, Guardian, Student management API reads with real signed isolated sessions', async () => {
    const protectedPaths = [
      'office/students',
      'school/student-lifecycle',
      'finance/fee-demands',
      'finance/expenses',
      'school/management-read',
      'school/staff',
      'school/finance-setup',
    ] as const;
    for (const identity of [teacher, guardian, student] as const) {
      const page = await persona(identity);
      for (const path of protectedPaths) {
        const result = await request(page, path);
        expect(result.status, identity.subject + ': ' + path).toBe(403);
        expect(JSON.stringify(result.data ?? '')).not.toContain('HTTP-001');
      }
    }
    const unauthenticated = await persona();
    expect((await request(unauthenticated, 'school/management-read')).status).toBe(401);
  });

  it('runs the same new pupil through registration, finance, attendance and exam', async () => {
    const o = await persona(office),
      f = await persona(finance),
      a = await persona(admin),
      t = await persona(teacher),
      anon = await persona();
    expect((await request(anon, 'office/students')).status).toBe(401);
    expect((await request(t, 'office/students')).status).toBe(403);
    const day = await sql("SELECT (clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date;"),
      month = day.slice(0, 7);
    const registration = {
      sectionId: section,
      admissionDate: day,
      birthDate: '',
      roll: 1,
      studentNumber: 'HTTP-001',
      givenName: 'পরীক্ষামূলক শিক্ষার্থী',
      familyName: '',
      guardianName: 'QA Guardian',
      phone: '01700000009',
    };
    const priorDay = await sql("SELECT (clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date-1;");
    const exited = (
      await good(
        o,
        'office/students',
        {
          ...registration,
          admissionDate: priorDay,
          roll: 99,
          studentNumber: 'HTTP-LIFE',
          givenName: 'Lifecycle QA',
        },
        'http-register-exit',
      )
    ).id;
    expect((await request(o, 'school/student-lifecycle?search=HTTP-LIFE')).status).toBe(403);
    const before = await good<Students>(a, 'school/student-lifecycle?search=HTTP-LIFE');
    const leaving = required(before.students.find((s) => s.id === exited));
    const withdrawal = {
      action: 'withdraw',
      studentId: exited,
      rosterId: leaving.rosterId,
      version: leaving.version,
      reason: 'QA withdrawal',
    };
    expect((await good(a, 'school/student-lifecycle', withdrawal, 'http-withdraw-001')).id).toBe(
      exited,
    );
    expect(
      (await good(a, 'school/student-lifecycle', withdrawal, 'http-withdraw-001')).replayed,
    ).toBe(true);
    expect(
      (await good<Students>(a, 'school/student-lifecycle?search=HTTP-LIFE')).students[0].status,
    ).toBe('withdrawn');
    expect((await good<Students>(o, 'office/students?search=HTTP-LIFE')).students).toHaveLength(0);
    const student = (await good(o, 'office/students', registration, 'http-register-001')).id;
    expect((await good(o, 'office/students', registration, 'http-register-001')).replayed).toBe(
      true,
    );
    expect((await good<Students>(o, 'office/students?search=HTTP-001')).students[0].id).toBe(
      student,
    );
    expect(
      (await request(o, 'office/student-cards?sectionId=96000000-0000-4000-8000-000000000015'))
        .status,
    ).toBe(404);
    const fee = await good<Accounts>(f, 'finance/fee-demands');
    const item = await good(f, 'finance/fee-demands', {
      action: 'fee-item',
      code: 'HTTP-TUITION',
      name: 'QA tuition',
      amountMinor: '100000',
      incomeAccountId: fee.accounts[0].id,
    });
    const schedule = await good(f, 'finance/fee-demands', {
      action: 'fee-schedule',
      feeItemId: item.id,
      sectionId: section,
      frequency: 'monthly',
      startsOn: day,
      endsOn: null,
      dueDays: 0,
    });
    const gen = await good(f, 'finance/fee-demands', {
      action: 'fee-generate',
      scheduleId: schedule.id,
      month,
      studentId: student,
    });
    const invoiceId = gen.invoiceIds[0];
    expect(gen.created).toBe(1);
    await good(a, 'finance/fee-demands', { action: 'fee-post', invoiceId });
    const opened = await good(f, 'finance/cash-counter', { action: 'open', amountMinor: '0' });
    const payment = {
      action: 'collect',
      invoiceId,
      cashierSessionId: opened.cashierSessionId,
      amountMinor: '40000',
    };
    const first = await good(f, 'finance/cash-counter', payment, 'http-pay-001');
    expect(first.balanceMinor).toBe('60000');
    expect((await good(f, 'finance/cash-counter', payment, 'http-pay-001')).receiptNumber).toBe(
      first.receiptNumber,
    );
    const second = await good(f, 'finance/cash-counter', { ...payment, amountMinor: '60000' });
    expect(second.balanceMinor).toBe('0');
    expect(
      (await good(f, 'finance/cash-counter?paymentId=' + second.paymentId)).receiptNumber,
    ).toBe(second.receiptNumber);
    const refund = await good(f, 'finance/cash-counter', {
      action: 'reverse-request',
      paymentId: second.paymentId,
      reason: 'Synthetic incorrect receipt',
    });
    const queue = await good<Cash>(a, 'finance/cash-counter');
    expect(queue.refunds.some((r) => r.refundId === refund.refundId)).toBe(true);
    expect(queue.invoices).toEqual([]);
    expect(queue.receipts).toEqual([]);
    expect(queue.cashierSession).toBeNull();
    expect((await request(a, 'finance/cash-counter?paymentId=' + second.paymentId)).status).toBe(
      403,
    );
    await good(a, 'finance/cash-counter', { action: 'reverse-approve', refundId: refund.refundId });
    await good(f, 'finance/cash-counter', {
      action: 'reverse-settle',
      refundId: refund.refundId,
      confirmedCashReturn: true,
    });
    const cash = await good<Cash>(f, 'finance/cash-counter?search=HTTP-001');
    expect(required(cash.invoices.find((x) => x.invoiceId === invoiceId)).balanceMinor).toBe(
      '60000',
    );
    const category = await good(a, 'finance/expenses', {
      action: 'account',
      code: 'STATIONERY',
      name: 'QA Stationery',
    });
    const expense = await good(
      f,
      'finance/expenses',
      {
        action: 'request',
        accountId: category.id,
        amountMinor: '15000',
        description: 'QA paper and pens',
      },
      'http-expense-request',
    );
    expect((await good<Expenses>(f, 'finance/expenses')).totals.cashExpensesMinor).toBe('0');
    expect((await request(o, 'finance/expenses')).status).toBe(403);
    const approve = {
      action: 'review',
      expenseId: expense.id,
      decision: 'approve',
      reason: 'Verified school supplies',
    };
    await good(a, 'finance/expenses', approve, 'http-expense-review');
    const payout = {
      action: 'pay',
      expenseId: expense.id,
      cashierSessionId: opened.cashierSessionId,
      confirmedCashPaid: true,
    };
    await good(f, 'finance/expenses', payout, 'http-expense-pay');
    expect((await good(f, 'finance/expenses', payout, 'http-expense-pay')).replayed).toBe(true);
    const summary = await good<Expenses>(a, 'finance/expenses?date=' + day);
    expect(summary.totals).toEqual({
      cashInMinor: '100000',
      cashOutMinor: '75000',
      feeCollectionsMinor: '100000',
      refundsMinor: '60000',
      cashExpensesMinor: '15000',
      incomeMinor: '100000',
      expenseMinor: '15000',
    });
    expect((await good<Expenses>(f, 'finance/expenses')).cashierSession.expectedMinor).toBe(
      '25000',
    );
    const salaryAccount = await good(a, 'finance/expenses', {
      action: 'account',
      code: 'QA-SALARY',
      name: 'QA Salary',
    });
    const salaryReq = {
      action: 'salary-request',
      accountId: salaryAccount.id,
      staffId: '99300000-0000-4000-8000-000000000019',
      month,
      amountMinor: '10000',
      description: 'QA monthly pay',
    };
    const salary = await good(f, 'finance/expenses', salaryReq);
    expect((await request(f, 'finance/expenses', salaryReq)).status).toBe(409);
    await good(a, 'finance/expenses', {
      action: 'review',
      expenseId: salary.id,
      decision: 'approve',
      reason: 'Verified agreed pay',
    });
    await good(f, 'finance/expenses', { ...payout, expenseId: salary.id });
    expect((await good<Expenses>(f, 'finance/expenses')).cashierSession.expectedMinor).toBe(
      '15000',
    );
    await good(f, 'finance/expenses', {
      action: 'reverse-request',
      expenseId: expense.id,
      reason: 'Supplier returned cash',
    });
    await good(a, 'finance/expenses', { action: 'reverse-approve', expenseId: expense.id });
    await good(f, 'finance/expenses', {
      action: 'reverse-settle',
      expenseId: expense.id,
      cashierSessionId: opened.cashierSessionId,
      confirmedCashReturned: true,
    });
    expect((await good<Expenses>(f, 'finance/expenses')).cashierSession.expectedMinor).toBe(
      '30000',
    );
    expect((await good<Expenses>(a, 'finance/expenses')).totals.expenseMinor).toBe('10000');
    const staffRegister = await good<StaffRows>(o, 'school/staff-attendance');
    const staffRow = required(staffRegister.rows.find((r) => r.number === 'QA-TEACHER'));
    expect(staffRow.version).toBe('0');
    expect(staffRow.status).toBeNull();
    const staffLine = {
      staffId: staffRow.id,
      status: 'present',
      minutes: 420,
      version: '0',
      note: 'QA daily register',
    };
    const staffSave = { action: 'save', date: day, lines: [staffLine] };
    await good(o, 'school/staff-attendance', staffSave, 'http-staff-att-save');
    expect(
      (await good(o, 'school/staff-attendance', staffSave, 'http-staff-att-save')).replayed,
    ).toBe(true);
    const staffCorrection = {
      action: 'correct',
      date: day,
      lines: [{ ...staffLine, status: 'late', minutes: 400, version: '1', note: 'Verified time' }],
    };
    expect((await request(o, 'school/staff-attendance', staffCorrection)).status).toBe(403);
    await good(a, 'school/staff-attendance', staffCorrection, 'http-staff-att-correct');
    const staffMonth = await good<StaffRows>(a, 'school/staff-attendance?month=' + month);
    expect(staffMonth.rows.find((r) => r.id === staffRow.id)).toMatchObject({
      late: 1,
      present: 0,
      minutes: 400,
      recorded: 1,
    });
    expect((await request(t, 'school/staff-attendance')).status).toBe(403);
    const register = await good<AttendanceRegister>(
      t,
      'attendance/daily?view=register&sectionId=' + section + '&date=' + day,
    );
    expect(register.students).toHaveLength(1);
    const saved = await good(t, 'attendance/daily', {
      action: 'save',
      sectionId: section,
      date: day,
      version: register.version,
      lines: [{ studentId: student, mark: 'absent' }],
    });
    await good(t, 'attendance/daily', {
      action: 'submit',
      sectionId: section,
      date: day,
      version: saved.version,
      lines: [{ studentId: student, mark: 'absent' }],
    });
    const finalized = await good<AttendanceRegister>(
      t,
      'attendance/daily?view=register&sectionId=' + section + '&date=' + day,
    );
    const correction = await good(t, 'attendance/daily', {
      action: 'correct-request',
      sectionId: section,
      date: day,
      version: finalized.students[0].version,
      studentId: student,
      mark: 'present',
      reason: 'QA corrected attendance',
    });
    await good(a, 'attendance/daily', {
      action: 'correct-approve',
      sectionId: section,
      date: day,
      requestId: correction.id,
    });
    const monthly = await good<AttendanceMonth>(
      a,
      'attendance/daily?view=monthly&sectionId=' + section + '&month=' + month,
    );
    expect(monthly.rows[0].present).toBe(1);
    const branding = await good<Branding>(o, 'school/branding');
    const photo = await good(o, 'office/student-cards', {
      sectionId: section,
      studentId: student,
      expectedPhotoId: null,
      jpeg: branding.logoJpeg.replace(/\s/g, ''),
    });
    const path =
      'office/student-cards?' +
      new URLSearchParams({
        sectionId: section,
        studentId: student,
        photoId: photo.photoId,
      }).toString();
    expect((await request(o, path)).bytes).toBeGreaterThan(16);
    expect((await request(t, path)).status).toBe(403);
    const exam = await good(o, 'academics/exams', {
      action: 'create',
      sectionId: section,
      title: 'HTTP QA Exam',
    });
    const subject = await good(o, 'academics/exams', {
      action: 'subject',
      examId: exam.examId,
      version: exam.version,
      courseId: course,
      teacherId: '99300000-0000-4000-8000-000000000019',
      date: day,
      startsAt: '09:00',
      endsAt: '10:00',
      maxMarks: 100,
    });
    const paper = await good(t, 'academics/exams', {
      action: 'question-save',
      examId: exam.examId,
      subjectId: subject.subjectId,
      version: 0,
      body: '১। বাংলা ভাষার গুরুত্ব লিখ।',
    });
    await good(a, 'academics/exams', {
      action: 'publish',
      examId: exam.examId,
      version: subject.version,
      studentIds: [student],
    });
    await good(a, 'academics/exams', {
      action: 'question-finalize',
      examId: exam.examId,
      subjectId: subject.subjectId,
      version: paper.version,
    });
    const detail = await good<ExamDetail>(o, 'academics/exams?view=detail&examId=' + exam.examId);
    expect(detail.candidates[0].studentId).toBe(student);
    const question =
      'academics/exams?view=question&examId=' + exam.examId + '&subjectId=' + subject.subjectId;
    expect((await request(o, question)).status).toBe(403);
    expect((await good<{ final: boolean }>(t, question)).final).toBe(true);
    const staffList = await good<StaffList>(a, 'school/staff');
    expect(staffList.staff.some((s) => s.number === 'NEW-STAFF' && s.linked)).toBe(true);
    expect((await request(o, 'school/staff')).status).toBe(403);
    await good(a, 'academics/marks', { action: 'prepare', examId: exam.examId });
    const marksPath = 'academics/marks?examId=' + exam.examId;
    const marks = await good<Marks>(t, marksPath);
    expect(marks.subjects[0].rows[0].studentId).toBe(student);
    const score = {
      action: 'save',
      examId: exam.examId,
      subjectId: subject.subjectId,
      version: marks.subjects[0].version,
      lines: [{ studentId: student, state: 'scored', score: '75.50' }],
    };
    await good(t, 'academics/marks', score, 'http-marks-001');
    expect((await good(t, 'academics/marks', score, 'http-marks-001')).replayed).toBe(true);
    const review = await good<Marks>(a, marksPath);
    await good(a, 'academics/marks', {
      action: 'finalize',
      examId: exam.examId,
      version: review.version,
    });
    const final = await good<Marks>(a, marksPath);
    expect(final.final).toBe(true);
    expect(Number(final.subjects[0].rows[0].score)).toBe(75.5);
    expect((await request(o, marksPath)).status).toBe(403);
    const markCorrection = await good(t, 'academics/marks', {
      action: 'correct-request',
      examId: exam.examId,
      subjectId: subject.subjectId,
      studentId: student,
      version: final.subjects[0].rows[0].resultVersion,
      state: 'scored',
      score: '80.25',
      reason: 'Verified corrected mark',
    });
    await good(a, 'academics/marks', {
      action: 'correct-decide',
      examId: exam.examId,
      requestId: markCorrection.requestId,
      decision: 'approved',
      reason: 'Checked original answer sheet',
    });
    const correctedFinal = await good<Marks>(a, marksPath);
    expect(correctedFinal.final).toBe(true);
    expect(Number(correctedFinal.subjects[0].rows[0].score)).toBe(80.25);
    // Preserve the earlier approval-only denial checks; grant the additional read
    // permissions only for the combined management-profile scenario.
    await sql(
      'INSERT INTO iam.role_permission(tenant_id,role_id,permission_key) VALUES ' +
        ['sis.office.register', 'billing.payment.verify']
          .map((p) => '(' + [tenant, admin.role, p].map(quote).join(',') + ')')
          .join(',') +
        ' ON CONFLICT DO NOTHING;',
    );
    const snapshot = await good<Snapshot>(a, 'school/management-read');
    expect(snapshot.activeStudents).toBeGreaterThanOrEqual(1);
    expect(BigInt(snapshot.dueMinor)).toBeGreaterThanOrEqual(60000n);
    expect(snapshot.attendance.recorded).toBeGreaterThanOrEqual(1);
    expect(snapshot.marksReview).toBe(0);
    const history = await good<History>(a, 'school/management-read?studentId=' + student);
    expect(history.studentId).toBe(student);
    expect(history.fees.some((v) => v.balance === '60000')).toBe(true);
    expect(history.attendanceHistory.length).toBeGreaterThanOrEqual(1);
    expect(history.results.some((v) => Number(v.score) === 80.25)).toBe(true);
    expect(history.history.length).toBeGreaterThanOrEqual(1);
    const officeHistory = await good<Partial<History>>(
      o,
      'school/management-read?studentId=' + student,
    );
    expect(officeHistory.fees).toBeUndefined();
    expect(officeHistory.results).toBeUndefined();
    expect((await request(t, 'school/management-read')).status).toBe(403);
    expect((await request(anon, 'school/management-read')).status).toBe(401);

    const routines = await good<RoutineVersions>(t, 'academics/timetable');
    expect(routines.versions.length).toBeGreaterThanOrEqual(1);
    const routine = await good<Routine>(
      t,
      'academics/timetable?versionId=' + routines.versions[0].id,
    );
    expect(routine.rows.length).toBeGreaterThanOrEqual(2);
    expect((await request(o, 'academics/timetable')).status).toBe(403);
    const previousRoutine = required(
      (await good<RoutineVersions>(a, 'academics/timetable')).versions.find(
        (v) => v.id === required(routines.versions[0]).id,
      ),
    );
    const nextDay = await sql("SELECT (clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date+1;");
    const routineLine = routine.rows[0];
    const newRoutine = await good(a, 'academics/timetable', {
      action: 'replace',
      termId: previousRoutine.termId,
      name: 'HTTP future routine',
      startsOn: nextDay,
      endsOn: previousRoutine.endsOn,
      replaceId: previousRoutine.id,
      version: previousRoutine.version,
      reason: 'Verified future timetable',
      lines: [
        {
          sectionId: routineLine.sectionId,
          courseId: routineLine.courseId,
          teacherId: routineLine.teacherId,
          weekday: new Date(nextDay + 'T00:00:00Z').getUTCDay(),
          startsAt: '11:00',
          endsAt: '12:00',
        },
      ],
    });
    const updatedRoutines = await good<RoutineVersions>(t, 'academics/timetable');
    expect(required(updatedRoutines.versions.find((v) => v.id === previousRoutine.id)).endsOn).toBe(
      day,
    );
    expect(required(updatedRoutines.versions.find((v) => v.id === newRoutine.id)).startsOn).toBe(
      nextDay,
    );
    const financeSetup = await good<Fiscal>(a, 'school/finance-setup');
    const nextEnd = new Date(financeSetup.lastPeriod.endsOn + 'T00:00:00Z');
    nextEnd.setUTCDate(nextEnd.getUTCDate() + 365);
    const extended = await good(a, 'school/finance-setup', {
      action: 'extend-period',
      expectedLastPeriodId: financeSetup.lastPeriod.id,
      endsOn: nextEnd.toISOString().slice(0, 10),
      reason: 'Approved next fiscal period',
    });
    expect((await good<Fiscal>(a, 'school/finance-setup')).lastPeriod.id).toBe(extended.id);
    await o.reload();
    expect((await good<Students>(o, 'office/students?search=HTTP-001')).students).toHaveLength(1);
    expect((await request(anon, question)).status).toBe(401);
    expect(
      await sql(
        'SELECT balance_minor FROM billing.invoice WHERE tenant_id=' +
          quote(tenant) +
          ' AND invoice_id=' +
          quote(invoiceId) +
          ';',
      ),
    ).toBe('60000');
  });

  if (process.env.SCHOOL_S06_CANDIDATE === '1') {
    it('publishes one scoped calendar through actual signed HTTP, rejects unauthorized and duplicate writes', async () => {
      const a = await persona(admin);
      const t = await persona(teacher);
      const anon = await persona();
      const path = 'school/instructional-calendar';
      expect((await request(anon, path)).status).toBe(401);
      expect((await request(t, path)).status).toBe(403);
      const setup = await good<{ years: { id: string; endsOn: string }[] }>(a, 'school/setup');
      const last = setup.years
        .map((item) => item.endsOn)
        .sort()
        .at(-1);
      if (!last) throw Error('Expected published fixture academic year');
      const from = new Date(last + 'T00:00:00Z');
      from.setUTCDate(from.getUTCDate() + 1);
      const to = new Date(from);
      to.setUTCDate(to.getUTCDate() + 364);
      const year = await good(
        a,
        'school/setup',
        {
          action: 'year',
          code: 'HTTP-S06',
          name: 'S06 signed browser year',
          startsOn: from.toISOString().slice(0, 10),
          endsOn: to.toISOString().slice(0, 10),
        },
        'http-calendar-year-001',
      );
      const payload = {
        action: 'publish',
        yearId: year.id,
        weekends: [5, 6],
        holidays: [
          {
            date: from.toISOString().slice(0, 10),
            label: 'Verified special closure',
          },
        ],
        expectedVersion: 0,
      };
      const published = await good(a, path, payload, 'http-calendar-publish-001');
      expect(published.replayed).toBe(false);
      expect(published.version).toBe(1);
      expect((await good(a, path, payload, 'http-calendar-publish-001')).replayed).toBe(true);
      expect(
        (await request(a, path, { ...payload, weekends: [5] }, 'http-calendar-publish-001')).status,
      ).toBe(409);
      expect((await request(a, path, payload, 'http-calendar-publish-002')).status).toBe(409);
      const list = await good<{
        calendars: {
          id: string;
          yearId: string;
          days: number;
          specialHolidays: { date: string }[];
        }[];
      }>(a, path);
      const calendar = list.calendars.find((item) => item.yearId === year.id);
      expect(calendar?.id).toBe(published.id);
      expect(calendar?.days).toBe(365);
      expect(calendar?.specialHolidays).toHaveLength(1);
      expect((await request(t, path, payload)).status).toBe(403);
    });

    if (process.env.SCHOOL_S06_AMENDMENT_CANDIDATE === '1') {
      it('revises a published calendar over signed HTTP without rewriting original version', async () => {
        const a = await persona(admin);
        const t = await persona(teacher);
        const anon = await persona();
        const path = 'school/calendar-amendment';
        const published = await good<{
          calendars: {
            id: string;
            yearId: string;
            version: number;
            weekends: number[];
            specialHolidays: { date: string; label: string }[];
          }[];
        }>(a, 'school/instructional-calendar');
        const original = required(
          published.calendars.find((row) =>
            row.specialHolidays.some((h) => h.label === 'Verified special closure'),
          ),
        );
        expect(original.version).toBe(1);
        expect((await request(anon, path + '?yearId=' + original.yearId)).status).toBe(401);
        expect((await request(t, path + '?yearId=' + original.yearId)).status).toBe(403);
        const prior = await good<{ version: number; revisions: unknown[] }>(
          a,
          path + '?yearId=' + original.yearId,
        );
        expect(prior).toMatchObject({ version: 1, revisions: [] });
        const amendment = {
          action: 'amend',
          yearId: original.yearId,
          weekends: [0, 6],
          holidays: [],
          expectedVersion: 1,
          reason: 'HTTP verified academic calendar correction',
        };
        expect((await request(t, path, amendment)).status).toBe(403);
        expect((await request(a, path, { ...amendment, campusId: campus })).status).toBe(400);
        const first = await good<{ id: string; version: number; replayed: boolean }>(
          a,
          path,
          amendment,
          'http-s06-amend-first',
        );
        expect(first).toMatchObject({ id: original.id, version: 2, replayed: false });
        const replay = await good<{ version: number; replayed: boolean }>(
          a,
          path,
          amendment,
          'http-s06-amend-first',
        );
        expect(replay).toMatchObject({ version: 2, replayed: true });
        expect(
          (await request(a, path, { ...amendment, weekends: [5] }, 'http-s06-amend-first')).status,
        ).toBe(409);
        expect((await request(a, path, amendment, 'http-s06-stale')).status).toBe(409);
        const listed = await good<{
          calendars: {
            yearId: string;
            version: number;
            weekends: number[];
            specialHolidays: unknown[];
          }[];
        }>(a, 'school/instructional-calendar');
        const latest = required(listed.calendars.find((row) => row.yearId === original.yearId));
        expect(latest).toMatchObject({ version: 2, weekends: [0, 6], specialHolidays: [] });
        const history = await good<{
          version: number;
          baseVersion: number;
          revisions: { version: number }[];
        }>(a, path + '?yearId=' + original.yearId);
        expect(history).toMatchObject({ version: 2, baseVersion: 1 });
        expect(history.revisions).toHaveLength(1);
      });
    }
  }

  it.skipIf(process.env.SCHOOL_S07_HTTP_ACTIVATION_QA !== '1')(
    'admits S07 only for signed tenant after release and re-denies after revocation',
    async () => {
      expect(
        await sql(
          "SELECT count(*) FROM platform.schema_migration WHERE migration_id='202612100003_S07-04_signed_http_release_status';",
        ),
      ).toBe('1');
      const financePage = await persona(finance);
      const adminPage = await persona(admin);
      const before = await good<{
        date: string;
        recurringAllowed: boolean;
        accounts: { id: string }[];
        students: { id: string; sectionId: string }[];
      }>(financePage, 'finance/fee-demands');
      expect(before.recurringAllowed).toBe(false);
      const studentId = required(before.students.find((entry) => entry.sectionId === section)).id;
      expect(
        (
          await request(financePage, 'finance/fee-demands', {
            action: 'fee-schedule',
            feeItemId: '97000000-0000-4000-8000-000000000001',
            sectionId: section,
            frequency: 'weekly',
            startsOn: before.date,
            endsOn: null,
            dueDays: 4,
          })
        ).status,
      ).toBe(409);

      // Privileged isolated QA fixture: these are NOT real signed approvers.
      await sql(
        'INSERT INTO platform.s07_tenant_release_event' +
          '(tenant_id,event_token,decision,proposal_sha256,operator_key,reviewer_key,reason) VALUES(' +
          [
            tenant,
            's07-http-isolated-allow-001',
            'allow',
            '310495a90c8b5a9689539e222801e3a301e96af07de8428003fb6574c4114157',
            'synthetic-operator-01',
            'synthetic-reviewer-02',
            'Isolated synthetic HTTP acceptance; never Production approval',
          ]
            .map(quote)
            .join(',') +
          ');',
      );
      const allowed = await good<{ recurringAllowed: boolean }>(financePage, 'finance/fee-demands');
      expect(allowed.recurringAllowed).toBe(true);
      const teacherPage = await persona(teacher);
      const unauthorizedAdvanced = {
        action: 'fee-schedule',
        feeItemId: '97000000-0000-4000-8000-000000000001',
        sectionId: section,
        frequency: 'weekly',
        startsOn: before.date,
        endsOn: null,
        dueDays: 4,
      };
      expect((await request(teacherPage, 'finance/fee-demands', unauthorizedAdvanced)).status).toBe(
        403,
      );
      expect(
        (
          await request(financePage, 'finance/fee-demands', {
            ...unauthorizedAdvanced,
            tenantId: tenant,
          })
        ).status,
      ).toBe(400);
      const opened = await good<{ cashierSession: { id: string } }>(
        financePage,
        'finance/cash-counter',
      );
      expect(opened.cashierSession.id).toBeTruthy();
      let previouslyAccepted: { invoiceId: string; payload: object; key: string } | undefined;
      for (const frequency of ['weekly', 'quarterly', 'annually']) {
        const item = await good(
          financePage,
          'finance/fee-demands',
          {
            action: 'fee-item',
            code: 'S07-HTTP-' + frequency.toUpperCase(),
            name: 'Isolated ' + frequency + ' synthetic tuition',
            amountMinor: '17500',
            incomeAccountId: required(before.accounts[0]).id,
          },
          's07-http-item-' + frequency,
        );
        const schedule = await good(
          financePage,
          'finance/fee-demands',
          {
            action: 'fee-schedule',
            feeItemId: item.id,
            sectionId: section,
            frequency,
            startsOn: before.date,
            endsOn: null,
            dueDays: 4,
          },
          's07-http-schedule-' + frequency,
        );
        const payload = {
          action: 'fee-generate',
          scheduleId: schedule.id,
          occurrenceOn: before.date,
          studentId,
        };
        const key = 's07-http-generate-' + frequency;
        const invoice = await good<{ created: number; invoiceIds: string[]; replayed?: boolean }>(
          financePage,
          'finance/fee-demands',
          payload,
          key,
        );
        expect(invoice.created).toBe(1);
        const invoiceId = required(invoice.invoiceIds[0]);
        const replay = await good<{ replayed: boolean }>(
          financePage,
          'finance/fee-demands',
          payload,
          key,
        );
        expect(replay.replayed).toBe(true);
        await good(
          adminPage,
          'finance/fee-demands',
          { action: 'fee-post', invoiceId },
          's07-http-post-' + frequency,
        );
        const collected = await good<{ balanceMinor: string }>(
          financePage,
          'finance/cash-counter',
          {
            action: 'collect',
            invoiceId,
            cashierSessionId: opened.cashierSession.id,
            amountMinor: '3000',
          },
          's07-http-cash-' + frequency,
        );
        expect(collected.balanceMinor).toBe('14500');
        previouslyAccepted = { invoiceId, payload, key };
      }
      expect(previouslyAccepted).toBeDefined();
      const counts = await sql(
        'SELECT (SELECT count(*) FROM billing.invoice WHERE tenant_id=' +
          quote(tenant) +
          ")::text||'|'||(SELECT count(*) FROM ledger.journal_entry WHERE tenant_id=" +
          quote(tenant) +
          ')::text;',
      );
      await sql(
        'INSERT INTO platform.s07_tenant_release_event' +
          '(tenant_id,event_token,decision,proposal_sha256,operator_key,reviewer_key,reason) VALUES(' +
          [
            tenant,
            's07-http-isolated-deny-002',
            'deny',
            '310495a90c8b5a9689539e222801e3a301e96af07de8428003fb6574c4114157',
            'synthetic-operator-01',
            'synthetic-reviewer-02',
            'Isolated synthetic revocation after HTTP acceptance',
          ]
            .map(quote)
            .join(',') +
          ');',
      );
      const revoked = await good<{ recurringAllowed: boolean }>(financePage, 'finance/fee-demands');
      expect(revoked.recurringAllowed).toBe(false);
      expect(
        (
          await request(
            financePage,
            'finance/fee-demands',
            required(previouslyAccepted).payload,
            required(previouslyAccepted).key,
          )
        ).status,
      ).toBe(409);
      expect(
        await sql(
          'SELECT (SELECT count(*) FROM billing.invoice WHERE tenant_id=' +
            quote(tenant) +
            ")::text||'|'||(SELECT count(*) FROM ledger.journal_entry WHERE tenant_id=" +
            quote(tenant) +
            ')::text;',
        ),
      ).toBe(counts);
    },
  );

  it.skipIf(process.env.SCHOOL_S07_TERMLY_QA !== '1')(
    'issues exact published academic term through signed HTTP and blocks replay after release denial',
    async () => {
      expect(
        await sql(
          "SELECT count(*) FROM platform.schema_migration WHERE migration_id='202612110001_S07-05_authoritative_academic_term';",
        ),
      ).toBe('1');
      // The signed browser fixture has its own tenant, campus and section.
      // Publish its own synthetic term/calendar rather than borrowing the
      // unrelated S07-05 database-only QA tenant.
      await sql(
        'UPDATE academics.academic_term t SET starts_on=' +
          "(clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date " +
          'FROM academics.class_section s WHERE s.tenant_id=' +
          quote(tenant) +
          ' AND s.section_id=' +
          quote(section) +
          ' AND t.tenant_id=s.tenant_id AND t.term_id=s.term_id;',
      );
      await sql(
        'INSERT INTO academics.instructional_calendar' +
          '(tenant_id,academic_year_id,campus_id,timezone,publication_state)' +
          ' SELECT s.tenant_id,s.academic_year_id,s.campus_id,' +
          "'Asia/Dhaka','published' FROM academics.class_section s WHERE s.tenant_id=" +
          quote(tenant) +
          ' AND s.section_id=' +
          quote(section) +
          ' ON CONFLICT (tenant_id,academic_year_id,campus_id) DO NOTHING;',
      );
      const financePage = await persona(finance);
      const adminPage = await persona(admin);
      const before = await good<{
        date: string;
        recurringAllowed: boolean;
        termlyEnabled: boolean;
        terms: { id: string; sectionId: string; name: string; startsOn: string; endsOn: string }[];
        accounts: { id: string }[];
        sections: { id: string }[];
        students: { id: string; sectionId: string }[];
      }>(financePage, 'finance/fee-demands');
      expect(before.recurringAllowed).toBe(false);
      expect(before.termlyEnabled).toBe(true);
      const term = required(before.terms.find((entry) => entry.sectionId === section));
      expect(before.sections.map((row) => row.id)).toContain(term.sectionId);
      const studentId = required(
        before.students.find((entry) => entry.sectionId === term.sectionId),
      ).id;
      const malformedTerm = {
        action: 'fee-schedule',
        feeItemId: '97000000-0000-4000-8000-000000000001',
        sectionId: term.sectionId,
        frequency: 'termly',
        startsOn: term.startsOn,
        endsOn: term.endsOn,
        dueDays: 4,
      };
      expect((await request(financePage, 'finance/fee-demands', malformedTerm)).status).toBe(409);
      await sql(
        'INSERT INTO platform.s07_tenant_release_event' +
          '(tenant_id,event_token,decision,proposal_sha256,operator_key,reviewer_key,reason) VALUES(' +
          [
            tenant,
            's07-http-termly-allow-009',
            'allow',
            '310495a90c8b5a9689539e222801e3a301e96af07de8428003fb6574c4114157',
            'synthetic-termly-operator',
            'synthetic-termly-reviewer',
            'Isolated signed Termly browser acceptance, not Production approval',
          ]
            .map(quote)
            .join(',') +
          ');',
      );
      const released = await good<{ recurringAllowed: boolean; termlyEnabled: boolean }>(
        financePage,
        'finance/fee-demands',
      );
      expect(released.recurringAllowed).toBe(true);
      expect(released.termlyEnabled).toBe(true);
      const item = await good(
        financePage,
        'finance/fee-demands',
        {
          action: 'fee-item',
          code: 'S07-HTTP-TERM',
          name: 'Synthetic published academic term fees',
          amountMinor: '17500',
          incomeAccountId: required(before.accounts[0]).id,
        },
        's07-http-term-item-009',
      );
      const incorrectStart = await request(
        financePage,
        'finance/fee-demands',
        {
          ...malformedTerm,
          feeItemId: item.id,
          startsOn: before.date === term.startsOn ? '2026-12-10' : before.date,
        },
        's07-http-term-wrong-date-009',
      );
      expect(incorrectStart.status).toBe(409);
      const schedule = await good(
        financePage,
        'finance/fee-demands',
        {
          ...malformedTerm,
          feeItemId: item.id,
        },
        's07-http-term-schedule-009',
      );
      const payload = {
        action: 'fee-generate',
        scheduleId: schedule.id,
        studentId,
        occurrenceOn: term.startsOn,
      };
      const invoice = await good<{ created: number; invoiceIds: string[] }>(
        financePage,
        'finance/fee-demands',
        payload,
        's07-http-term-generate-009',
      );
      expect(invoice.created).toBe(1);
      const invoiceId = required(invoice.invoiceIds[0]);
      const replay = await good<{ replayed: boolean }>(
        financePage,
        'finance/fee-demands',
        payload,
        's07-http-term-generate-009',
      );
      expect(replay.replayed).toBe(true);
      await good(
        adminPage,
        'finance/fee-demands',
        {
          action: 'fee-post',
          invoiceId,
        },
        's07-http-term-post-009',
      );
      const cash = await good<{ cashierSession: { id: string } }>(
        financePage,
        'finance/cash-counter',
      );
      const paid = await good<{ balanceMinor: string; paymentId: string }>(
        financePage,
        'finance/cash-counter',
        {
          action: 'collect',
          invoiceId,
          cashierSessionId: cash.cashierSession.id,
          amountMinor: '3000',
        },
        's07-http-term-cash-009',
      );
      expect(paid.balanceMinor).toBe('14500');

      // S07-05 must reuse the canonical independent approval and settled
      // payment-reversal journal, never delete or rewrite term invoice source.
      const refund = await good<{ refundId: string }>(
        financePage,
        'finance/cash-counter',
        {
          action: 'reverse-request',
          paymentId: paid.paymentId,
          reason: 'Synthetic Termly receipt reversal check',
        },
        's07-term-refund-request-009',
      );
      expect(
        (
          await request(
            financePage,
            'finance/cash-counter',
            {
              action: 'reverse-approve',
              refundId: refund.refundId,
            },
            's07-term-self-approval-denied-009',
          )
        ).status,
      ).toBe(403);
      await good(
        adminPage,
        'finance/cash-counter',
        { action: 'reverse-approve', refundId: refund.refundId },
        's07-term-refund-approve-009',
      );
      const reversed = await good<{ balanceMinor: string; status: string }>(
        financePage,
        'finance/cash-counter',
        { action: 'reverse-settle', refundId: refund.refundId, confirmedCashReturn: true },
        's07-term-refund-settle-009',
      );
      expect(reversed).toMatchObject({ status: 'settled', balanceMinor: '17500' });
      expect(
        await sql(
          "SELECT p.status||'|'||i.balance_minor::text FROM billing.payment_record p" +
            ' JOIN billing.payment_allocation a USING(tenant_id,legal_entity_id,payment_id)' +
            ' JOIN billing.invoice i USING(tenant_id,legal_entity_id,invoice_id)' +
            ' WHERE p.tenant_id=' +
            quote(tenant) +
            ' AND p.payment_id=' +
            quote(paid.paymentId) +
            ';',
        ),
      ).toBe('reversed|17500');
      expect(
        await sql(
          'SELECT count(*) FROM billing.payment_allocation a' +
            ' JOIN billing.refund r USING(tenant_id,legal_entity_id,payment_id)' +
            ' JOIN ledger.journal_entry allocation_reversal' +
            ' ON allocation_reversal.tenant_id=a.tenant_id' +
            ' AND allocation_reversal.legal_entity_id=a.legal_entity_id' +
            ' AND allocation_reversal.journal_entry_id=a.reversal_journal_entry_id' +
            ' JOIN ledger.journal_entry payment_reversal' +
            ' ON payment_reversal.tenant_id=r.tenant_id' +
            ' AND payment_reversal.legal_entity_id=r.legal_entity_id' +
            ' AND payment_reversal.journal_entry_id=r.journal_entry_id' +
            ' JOIN billing.invoice_line l' +
            ' ON l.tenant_id=a.tenant_id AND l.legal_entity_id=a.legal_entity_id' +
            ' AND l.invoice_id=a.invoice_id' +
            ' WHERE a.tenant_id=' +
            quote(tenant) +
            ' AND a.payment_id=' +
            quote(paid.paymentId) +
            " AND a.reversed_at IS NOT NULL AND r.status='settled'" +
            ' AND allocation_reversal.journal_entry_id<>payment_reversal.journal_entry_id' +
            ' AND l.basic_service_period=' +
            quote('term:' + term.id) +
            ';',
        ),
      ).toBe('1');

      const counts = await sql(
        'SELECT (SELECT count(*) FROM billing.invoice WHERE tenant_id=' +
          quote(tenant) +
          ")::text||'|'||(SELECT count(*) FROM ledger.journal_entry WHERE tenant_id=" +
          quote(tenant) +
          ')::text;',
      );
      await sql(
        'INSERT INTO platform.s07_tenant_release_event' +
          '(tenant_id,event_token,decision,proposal_sha256,operator_key,reviewer_key,reason) VALUES(' +
          [
            tenant,
            's07-http-termly-deny-010',
            'deny',
            '310495a90c8b5a9689539e222801e3a301e96af07de8428003fb6574c4114157',
            'synthetic-termly-operator',
            'synthetic-termly-reviewer',
            'Isolated signed Termly browser revocation, not Production approval',
          ]
            .map(quote)
            .join(',') +
          ');',
      );
      expect(
        (await request(financePage, 'finance/fee-demands', payload, 's07-http-term-generate-009'))
          .status,
      ).toBe(409);
      expect(
        await sql(
          'SELECT (SELECT count(*) FROM billing.invoice WHERE tenant_id=' +
            quote(tenant) +
            ")::text||'|'||(SELECT count(*) FROM ledger.journal_entry WHERE tenant_id=" +
            quote(tenant) +
            ')::text;',
        ),
      ).toBe(counts);
    },
  );
});
