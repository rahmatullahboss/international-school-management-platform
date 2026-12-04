import { describe, expect, it } from 'vitest';

import {
  createSchoolMfaSecret,
  matchSchoolMfaCounter,
  openSchoolMfa,
  schoolMfaCode,
  sealSchoolMfa,
} from './school-mfa.js';

describe('native MFA', () => {
  const material = 'test encryption material for school mfa';
  const email = 'owner@example.test';
  it('matches the RFC 6238 SHA1 test vector reduced to six digits', () => {
    const fixture = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    expect(schoolMfaCode(fixture, 1)).toBe('287082');
    expect(matchSchoolMfaCounter(fixture, '287082', 59000)).toBe(1);
    expect(matchSchoolMfaCounter(fixture, '287082', 150000)).toBeUndefined();
    expect(matchSchoolMfaCounter(fixture, 'bad', 59000)).toBeUndefined();
  });
  it('opens a fixed legacy AES-256-GCM envelope with the original account binding', () => {
    const fixture =
      '000102030405060708090a0b:01f2c41672bb90951927d6398a8ce64dd689166173422a73315df8629a25c521:52a0ae83b2d93d6689817319954be0ae';
    expect(openSchoolMfa(fixture, material, email)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(() => openSchoolMfa(fixture, material, 'other@example.test')).toThrow();
  });
  it('generates independent random keys and binds authenticated encryption to the account address', () => {
    const secret = createSchoolMfaSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/u);
    expect(createSchoolMfaSecret()).not.toBe(secret);
    const envelope = sealSchoolMfa(secret, material, email);
    expect(envelope).not.toContain(secret);
    expect(openSchoolMfa(envelope, material, email)).toBe(secret);
    expect(() => openSchoolMfa(envelope, material, 'other@example.test')).toThrow();
    expect(() => openSchoolMfa(envelope.slice(0, -1) + 'z', material, email)).toThrow();
  });
});
