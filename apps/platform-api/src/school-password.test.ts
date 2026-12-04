import { describe, expect, it } from 'vitest';

import {
  hashSchoolPassword,
  isSchoolPasswordAcceptable,
  verifySchoolPassword,
} from './school-password.js';

describe('first-party password policy', () => {
  it('accepts long Unicode passphrases without trimming and rejects short or oversized input', () => {
    expect(isSchoolPasswordAcceptable('a long passphrase')).toBe(true);
    expect(isSchoolPasswordAcceptable('বাংলা পাসওয়ার্ডের উদাহরণ')).toBe(true);
    expect(isSchoolPasswordAcceptable('aBcd1234')).toBe(true);
    expect(isSchoolPasswordAcceptable('aBcd123')).toBe(false);
    expect(isSchoolPasswordAcceptable('short')).toBe(false);
    expect(isSchoolPasswordAcceptable('x'.repeat(1025))).toBe(false);
  });

  it('hashes with a unique salt, verifies exact password, and rejects bad or absent hashes', async () => {
    const password = 'a long passphrase ';
    const first = await hashSchoolPassword(password);
    const second = await hashSchoolPassword(password);
    expect(first).not.toBe(second);
    expect(first).toMatch(/^scrypt:32768:8:3:[0-9a-f]{32}:[0-9a-f]{64}$/u);
    expect(await verifySchoolPassword(password, first)).toBe(true);
    expect(await verifySchoolPassword(password.trim(), first)).toBe(false);
    expect(await verifySchoolPassword(password, undefined)).toBe(false);
    expect(await verifySchoolPassword(password, 'malformed')).toBe(false);
  }, 20000);

  it('verifies a fixed legacy scrypt credential without rehashing or trimming Unicode', async () => {
    const fixture =
      'scrypt:32768:8:3:000102030405060708090a0b0c0d0e0f:d678add6376cd25c822dd86c7e7d7c5fde54decf1e5110c0f8ee760489bb7955';
    expect(await verifySchoolPassword('বাংলা test password ', fixture)).toBe(true);
    expect(await verifySchoolPassword('বাংলা test password', fixture)).toBe(false);
    expect(isSchoolPasswordAcceptable('অ'.repeat(342))).toBe(false);
  }, 20000);

  it('refuses to hash passwords outside the admission policy', async () => {
    await expect(hashSchoolPassword('aBcd123')).rejects.toThrow('Password policy not met.');
  });
});
