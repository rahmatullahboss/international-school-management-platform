import { describe, expect, it } from 'vitest';
import { handleBasicOfficeStudents, validOfficeRegistration } from './basic-office-students-api.js';
const payload = {
  sectionId: '96000000-0000-4000-8000-000000000015',
  admissionDate: '2026-12-02',
  birthDate: '',
  roll: 1,
  studentNumber: 'QA-001',
  givenName: 'Student',
  familyName: '',
  guardianName: 'Guardian',
  phone: '01700000000',
};
const env = {
  APP_ENV: 'production',
  DATABASE_URL: 'postgresql://runtime.example.invalid/test',
  AUTH_SESSION_SECRET: 'x'.repeat(40),
  AUTH_SESSION_REGISTRY_SOURCE: 'database',
  AUTH_PERMISSION_SOURCE: 'database',
  RUNTIME_MUTATION_SOURCE: 'database',
  AUTH_ALLOWED_WEB_ORIGINS: 'https://web.example.test',
};
const url = 'https://web.example.test/auth/v1/office/students';
function request(body: unknown, headers: Record<string, string> = {}) {
  return new Request(url, {
    method: 'POST',
    headers: {
      origin: 'https://web.example.test',
      'content-type': 'application/json',
      'idempotency-key': 'office-test-0001',
      ...headers,
    },
    body: JSON.stringify(body),
  });
}
describe('office registration HTTP contract', () => {
  it('rejects caller supplied tenant, invalid date, fractional roll and missing fields', () => {
    expect(validOfficeRegistration(payload)).toBe(true);
    for (const invalid of [
      { ...payload, tenantId: 'other' },
      { ...payload, admissionDate: '2026-02-30' },
      { ...payload, roll: 1.5 },
      { ...payload, guardianName: undefined },
      { ...payload, sectionId: 'bad' },
    ])
      expect(validOfficeRegistration(invalid)).toBe(false);
  });
  it('refuses absent database configuration', async () => {
    expect(
      (await handleBasicOfficeStudents(request(payload), { ...env, DATABASE_URL: '' }))?.status,
    ).toBe(503);
  });
  it('rejects cross-origin mutation', async () => {
    expect(
      (
        await handleBasicOfficeStudents(
          request(payload, { origin: 'https://other.example.test' }),
          env,
        )
      )?.status,
    ).toBe(403);
  });
  it('rejects invalid request and missing key before database access', async () => {
    expect(
      (await handleBasicOfficeStudents(request({ ...payload, tenantId: 'other' }), env))?.status,
    ).toBe(400);
    expect(
      (await handleBasicOfficeStudents(request(payload, { 'idempotency-key': '' }), env))?.status,
    ).toBe(400);
  });
  it('rejects unauthenticated read and write before executing a database query', async () => {
    expect((await handleBasicOfficeStudents(new Request(url), env))?.status).toBe(401);
    expect((await handleBasicOfficeStudents(request(payload), env))?.status).toBe(401);
  });
  it('validates server page size and caller-supplied section scope before database access', async () => {
    const validPage =
      url + '?search=01700000000&page=2&sectionId=' + encodeURIComponent(payload.sectionId);
    expect((await handleBasicOfficeStudents(new Request(validPage), env))?.status).toBe(401);
    for (const suffix of [
      '?page=0',
      '?page=-1',
      '?page=10001',
      '?page=1&page=1',
      '?page=1&tenantId=other',
      '?page=1&sectionId=invalid',
      '?page=1&search=a&search=b',
      '?sectionId=' + payload.sectionId,
    ]) {
      expect((await handleBasicOfficeStudents(new Request(url + suffix), env))?.status).toBe(400);
    }
  });

  it('does not expose the production handler in pilot mode', async () => {
    expect(
      await handleBasicOfficeStudents(request(payload), { ...env, APP_ENV: 'staging' }),
    ).toBeUndefined();
  });
});

describe('management read HTTP boundary', () => {
  const endpoint = 'https://web.example.test/auth/v1/school/management-read';
  it('requires authenticated database scope', async () => {
    expect((await handleBasicOfficeStudents(new Request(endpoint), env))?.status).toBe(401);
    expect(
      (
        await handleBasicOfficeStudents(
          new Request(endpoint + '?studentId=' + payload.sectionId),
          env,
        )
      )?.status,
    ).toBe(401);
    expect(
      (await handleBasicOfficeStudents(new Request(endpoint), { ...env, DATABASE_URL: '' }))
        ?.status,
    ).toBe(503);
  });
  it('rejects all mutations and caller supplied scopes', async () => {
    expect(
      (await handleBasicOfficeStudents(new Request(endpoint, { method: 'POST' }), env))?.status,
    ).toBe(405);
    for (const q of [
      '?tenantId=' + payload.sectionId,
      '?campusId=' + payload.sectionId,
      '?studentId=bad',
      '?studentId=' + payload.sectionId + '&studentId=' + payload.sectionId,
    ])
      expect((await handleBasicOfficeStudents(new Request(endpoint + q), env))?.status).toBe(400);
  });
});
