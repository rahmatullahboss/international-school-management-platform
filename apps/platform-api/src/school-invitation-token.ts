// Invitation capability helpers: raw tokens are delivered once; only the digest is persisted.
const TOKEN_PATTERN = /^[0-9a-f]{64}$/u;
const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function digestSchoolInvitation(token: string): Promise<string | undefined> {
  if (!TOKEN_PATTERN.test(token)) return undefined;
  return hex(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))),
  );
}

export async function createSchoolInvitation(now: Date = new Date()): Promise<{
  readonly token: string;
  readonly tokenDigest: string;
  readonly expiresAt: string;
}> {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  const tokenDigest = await digestSchoolInvitation(token);
  if (tokenDigest === undefined) throw new Error('Invitation generation failed.');
  return {
    token,
    tokenDigest,
    expiresAt: new Date(now.getTime() + INVITATION_TTL_MS).toISOString(),
  };
}

export function schoolInvitationLink(token: string, publicOrigin: string): string {
  if (!TOKEN_PATTERN.test(token)) throw new Error('Invalid invitation.');
  const origin = new URL(publicOrigin);
  if (
    origin.protocol !== 'https:' ||
    origin.username !== '' ||
    origin.password !== '' ||
    publicOrigin !== origin.origin
  ) {
    throw new Error('Invalid configured invitation origin.');
  }
  // A fragment is not sent in the initial HTTP request or Referer header.
  // The acceptance UI must strip it immediately and redeem via a protected POST.
  return new URL(`/invite#token=${token}`, origin).href;
}

