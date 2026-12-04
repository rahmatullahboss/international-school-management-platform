import { beforeAll, describe, expect, it, vi } from 'vitest';
import { verifyBrowserSession, type MembershipResolution } from '@school/policy';

import { hashSchoolPassword } from './school-password.js';
import { authenticateSchoolPassword, SCHOOL_NATIVE_ISSUER } from './school-native-session.js';

const password = 'fixture passphrase for school';
const sessionSecret = 'fixture signing material for native sessions';
const now = Date.parse('2026-12-03T00:00:00Z');
let passwordHash: string;

beforeAll(async () => {
  passwordHash = await hashSchoolPassword(password);
}, 20000);

function setup() {
  const credential = { subject: 'owner-123', passwordHash, emailVerified: true, disabled: false };
  const membership: MembershipResolution = {
    ok: true,
    context: {
      membershipId: 'membership-1',
      principalId: 'account-1',
      tenantId: 'tenant-1',
      roleIds: ['admin-1'],
    },
  };
  return {
    credential,
    findCredential: vi.fn().mockResolvedValue(credential),
    resolveMembership: vi.fn().mockResolvedValue(membership),
    registerSession: vi.fn().mockResolvedValue(true),
  };
}

const input = { email: ' Owner@Example.com ', password, sessionSecret, now };

describe('first-party session admission', () => {
  it('issues an HS256 JWT cookie only after verified credentials and durable membership admission', async () => {
    const deps = setup();
    const result = await authenticateSchoolPassword(input, deps);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.code);
    expect(deps.findCredential).toHaveBeenCalledWith('owner@example.com');
    expect(deps.resolveMembership).toHaveBeenCalledWith(
      expect.objectContaining({
        issuer: SCHOOL_NATIVE_ISSUER,
        subject: 'owner-123',
        assurance: 'aal1',
      }),
      {},
    );
    expect(deps.registerSession).toHaveBeenCalledOnce();
    expect(result.setCookie).toContain('HttpOnly');
    expect(result.setCookie.split(';')[0]?.split('.')[2]).toBeDefined();
    expect(await verifyBrowserSession(sessionSecret, result.setCookie, now)).toMatchObject({
      ok: true,
      claims: { tenantId: 'tenant-1', roleIds: ['admin-1'], assurance: 'aal1' },
    });
    expect(
      await verifyBrowserSession('a different fixture signing material', result.setCookie, now),
    ).toMatchObject({ ok: false });
  });

  it('rejects absent, unverified, disabled, or incorrect credentials before membership lookup', async () => {
    for (const credential of [
      undefined,
      { subject: 'x', passwordHash, emailVerified: false, disabled: false },
      { subject: 'x', passwordHash, emailVerified: true, disabled: true },
    ]) {
      const deps = setup();
      deps.findCredential.mockResolvedValue(credential);
      expect(await authenticateSchoolPassword(input, deps)).toEqual({
        ok: false,
        code: 'invalid-credentials',
      });
      expect(deps.resolveMembership).not.toHaveBeenCalled();
      expect(deps.registerSession).not.toHaveBeenCalled();
    }
    const deps = setup();
    expect(
      await authenticateSchoolPassword({ ...input, password: 'incorrect password' }, deps),
    ).toEqual({ ok: false, code: 'invalid-credentials' });
    expect(deps.registerSession).not.toHaveBeenCalled();
  }, 20000);

  it('does not require or call MFA for an unenrolled password-only account', async () => {
    const deps = setup();
    const verifyMfa = vi.fn().mockResolvedValue(false);
    const result = await authenticateSchoolPassword(input, { ...deps, verifyMfa });
    expect(result.ok).toBe(true);
    expect(verifyMfa).not.toHaveBeenCalled();
    expect(deps.registerSession).toHaveBeenCalledWith(
      expect.objectContaining({ assurance: 'aal1' }),
    );
  });
  it('requires successful MFA for an enrolled account before AAL2 admission', async () => {
    const deps = setup();
    deps.findCredential.mockResolvedValue({
      ...deps.credential,
      mfaEnvelope: 'fixture',
      lastMfaCounter: 0,
    });
    const verifyMfa = vi.fn().mockResolvedValue(false);
    expect(await authenticateSchoolPassword(input, { ...deps, verifyMfa })).toEqual({
      ok: false,
      code: 'mfa-required',
    });
    expect(
      await authenticateSchoolPassword({ ...input, mfaCode: '123456' }, { ...deps, verifyMfa }),
    ).toEqual({ ok: false, code: 'invalid-credentials' });
    expect(deps.registerSession).not.toHaveBeenCalled();
    verifyMfa.mockResolvedValue(true);
    expect(
      (await authenticateSchoolPassword({ ...input, mfaCode: '123456' }, { ...deps, verifyMfa }))
        .ok,
    ).toBe(true);
    expect(deps.registerSession).toHaveBeenCalledWith(
      expect.objectContaining({ assurance: 'aal2' }),
    );
  }, 20000);
  it('never returns a cookie when membership or durable registry rejects admission', async () => {
    const deps = setup();
    deps.resolveMembership.mockResolvedValueOnce({ ok: false, code: 'membership_scope_denied' });
    expect(await authenticateSchoolPassword(input, deps)).toEqual({
      ok: false,
      code: 'membership-denied',
    });
    deps.registerSession.mockResolvedValueOnce(false);
    expect(await authenticateSchoolPassword(input, deps)).toEqual({
      ok: false,
      code: 'membership-denied',
    });
    deps.registerSession.mockRejectedValueOnce(new Error('database unavailable'));
    expect(await authenticateSchoolPassword(input, deps)).toEqual({
      ok: false,
      code: 'unavailable',
    });
  }, 20000);
});
