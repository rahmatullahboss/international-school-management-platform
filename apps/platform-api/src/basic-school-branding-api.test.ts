import { describe, expect, it } from 'vitest';
import { handleBasicCashCounter, parseSchoolBrandingMutation } from './basic-cash-counter-api.js';
const url = 'https://web.example.test/auth/v1/school/branding';
const env = {
  APP_ENV: 'production',
  DATABASE_URL: 'postgresql://runtime.example.invalid/test',
  AUTH_SESSION_SECRET: 'x'.repeat(40),
  AUTH_SESSION_REGISTRY_SOURCE: 'database',
  AUTH_PERMISSION_SOURCE: 'database',
  RUNTIME_MUTATION_SOURCE: 'database',
  AUTH_ALLOWED_WEB_ORIGINS: 'https://web.example.test',
};
const payload = {
  action: 'save',
  revision: 0,
  address: 'পরীক্ষামূলক ঠিকানা',
  phone: '01234567890',
  email: 'office@example.test',
  schoolCode: 'QA-1',
  motto: 'শিক্ষা ও শৃঙ্খলা',
  palette: 'green',
  inkSaver: false,
  logo: 'keep',
};
const post = (body: unknown, origin = 'https://web.example.test') =>
  new Request(url, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', 'idempotency-key': 'branding-test-001' },
    body: JSON.stringify(body),
  });
describe('School branding', () => {
  it('accepts exact safe branding fields, denies spoofed scope and unsafe images', () => {
    expect(parseSchoolBrandingMutation(payload)).toBeDefined();
    expect(parseSchoolBrandingMutation({ ...payload, logo: null })).toBeDefined();
    expect(
      parseSchoolBrandingMutation({
        ...payload,
        institutionMode: 'qawmi_madrasa',
        uiLocale: 'en',
        approvalMode: 'solo',
      }),
    ).toBeDefined();
    for (const input of [
      { ...payload, campusId: 'x' },
      { ...payload, palette: 'url(https://bad.test)' },
      { ...payload, logo: 'https://bad.test/logo.svg' },
      { ...payload, email: 'not-email' },
      { ...payload, revision: -1 },
      { ...payload, address: 'a\nb' },
      { ...payload, institutionMode: 'unknown_type' },
      { ...payload, uiLocale: 'fr' },
      { ...payload, approvalMode: 'bypass' },
    ])
      expect(parseSchoolBrandingMutation(input)).toBeUndefined();
  });
  it('requires signed session, database write configuration and allowed origin', async () => {
    expect((await handleBasicCashCounter(new Request(url), env))?.status).toBe(401);
    expect((await handleBasicCashCounter(new Request(url + '?campusId=other'), env))?.status).toBe(
      400,
    );
    expect((await handleBasicCashCounter(post(payload), env))?.status).toBe(401);
    expect((await handleBasicCashCounter(post(payload, 'https://bad.test'), env))?.status).toBe(
      403,
    );
    expect(
      (await handleBasicCashCounter(post({ ...payload, logo: 'data:image/svg+xml,x' }), env))
        ?.status,
    ).toBe(400);
    expect(
      (await handleBasicCashCounter(post(payload), { ...env, RUNTIME_MUTATION_SOURCE: 'memory' }))
        ?.status,
    ).toBe(503);
  });
});
