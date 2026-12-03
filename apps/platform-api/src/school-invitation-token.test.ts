import { describe, expect, it } from 'vitest';

import {
  createSchoolInvitation,
  digestSchoolInvitation,
  schoolInvitationLink,
} from './school-invitation-token.js';

describe('school invitation capability', () => {
  it('generates distinct 256-bit tokens and expires seven days after creation', async () => {
    const now = new Date('2026-12-03T00:00:00Z');
    const a = await createSchoolInvitation(now);
    const b = await createSchoolInvitation(now);
    expect(a.token).toMatch(/^[0-9a-f]{64}$/u);
    expect(a.token).not.toBe(b.token);
    expect(a.tokenDigest).not.toBe(a.token);
    expect(await digestSchoolInvitation(a.token)).toBe(a.tokenDigest);
    expect(a.expiresAt).toBe('2026-12-10T00:00:00.000Z');
  });

  it('rejects malformed tokens', async () => {
    expect(await digestSchoolInvitation('invalid')).toBeUndefined();
    expect(() => schoolInvitationLink('invalid', 'https://school.ozzyl.com')).toThrow();
  });

  it('keeps tokens out of the request URL and accepts only an HTTPS origin', async () => {
    const { token } = await createSchoolInvitation();
    const link = new URL(schoolInvitationLink(token, 'https://school.ozzyl.com'));
    expect(link.origin).toBe('https://school.ozzyl.com');
    expect(link.pathname).toBe('/invite');
    expect(link.search).toBe('');
    expect(link.hash).toBe(`#token=${token}`);
    for (const origin of [
      'http://school.ozzyl.com',
      'https://school.ozzyl.com/path',
      'https://school.ozzyl.com?x=y',
      'https://user:pass@school.ozzyl.com',
    ]) {
      expect(() => schoolInvitationLink(token, origin)).toThrow();
    }
  });
});
