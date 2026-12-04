import {
  issueBrowserSession,
  type BrowserSessionClaims,
  type MembershipResolution,
  type MembershipOption,
  type MembershipSelection,
  type OidcIdentity,
} from '@school/policy';

import { verifySchoolPassword } from './school-password.js';

export const SCHOOL_NATIVE_ISSUER = 'urn:ozzyl:school:identity';

export interface NativeCredential {
  readonly subject: string;
  readonly passwordHash: string;
  readonly emailVerified: boolean;
  readonly disabled: boolean;
  readonly mfaEnvelope?: string;
  readonly lastMfaCounter?: number;
}

export interface NativeSessionDependencies {
  readonly findCredential: (email: string) => Promise<NativeCredential | undefined>;
  readonly resolveMembership: (
    identity: OidcIdentity,
    selection: MembershipSelection,
  ) => Promise<MembershipResolution>;
  readonly verifyMfa?: (
    credential: NativeCredential,
    email: string,
    code: string,
    now: number,
    consume: boolean,
  ) => Promise<boolean>;
  readonly registerSession: (claims: BrowserSessionClaims) => Promise<boolean>;
}

export type NativeSessionResult =
  | { readonly ok: true; readonly setCookie: string }
  | {
      readonly ok: false;
      readonly code: 'invalid-credentials' | 'membership-denied' | 'unavailable' | 'mfa-required';
    }
  | {
      readonly ok: false;
      readonly code: 'selection-required';
      readonly options: readonly MembershipOption[];
    };

export async function authenticateSchoolPassword(
  input: {
    readonly email: string;
    readonly password: string;
    readonly sessionSecret: string;
    readonly selection?: MembershipSelection;
    readonly now?: number;
    readonly mfaCode?: string;
  },
  dependencies: NativeSessionDependencies,
): Promise<NativeSessionResult> {
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email) || email.length > 254) {
    return { ok: false, code: 'invalid-credentials' };
  }
  if (input.sessionSecret.length < 32) return { ok: false, code: 'unavailable' };
  try {
    const credential = await dependencies.findCredential(email);
    const valid = await verifySchoolPassword(input.password, credential?.passwordHash);
    if (!valid || credential === undefined || !credential.emailVerified || credential.disabled) {
      return { ok: false, code: 'invalid-credentials' };
    }
    const now = input.now ?? Date.now();
    const seconds = Math.floor(now / 1000);
    const mfaEnabled = !!credential.mfaEnvelope;
    if (mfaEnabled && !input.mfaCode) return { ok: false, code: 'mfa-required' };
    if (mfaEnabled && !dependencies.verifyMfa) return { ok: false, code: 'unavailable' };
    const identity: OidcIdentity = {
      issuer: SCHOOL_NATIVE_ISSUER,
      subject: credential.subject,
      emailVerified: true,
      assurance: mfaEnabled ? 'aal2' : 'aal1',
      authenticationTime: seconds,
      issuedAt: seconds,
      expiresAt: seconds + 1800,
    };
    const membership = await dependencies.resolveMembership(identity, input.selection ?? {});
    if (
      mfaEnabled &&
      dependencies.verifyMfa !== undefined &&
      !(await dependencies.verifyMfa(credential, email, input.mfaCode ?? '', now, membership.ok))
    )
      return { ok: false, code: 'invalid-credentials' };
    if (!membership.ok) {
      return membership.code === 'membership_selection_required'
        ? { ok: false, code: 'selection-required', options: membership.options ?? [] }
        : { ok: false, code: 'membership-denied' };
    }
    const session = await issueBrowserSession({
      identity,
      membership: membership.context,
      secret: input.sessionSecret,
      now,
      format: 'jwt',
    });
    if (!session.ok) return { ok: false, code: 'unavailable' };
    if (!(await dependencies.registerSession(session.claims))) {
      return { ok: false, code: 'membership-denied' };
    }
    return { ok: true, setCookie: session.setCookie };
  } catch {
    return { ok: false, code: 'unavailable' };
  }
}
