import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

// Reuse the HMS salted-password and dummy-verification design, but use scrypt
// with a fixed OWASP work factor on the Workers node:crypto runtime.
const PARAMETERS = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 } as const;
const FORMAT = /^scrypt:32768:8:3:([0-9a-f]{32}):([0-9a-f]{64})$/u;

function derive(password: string, salt: Uint8Array): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 32, PARAMETERS, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

function validInput(password: string): boolean {
  return new TextEncoder().encode(password).byteLength <= 1024 && password.length > 0;
}

export function isSchoolPasswordAcceptable(password: string): boolean {
  return validInput(password) && Array.from(password).length >= 8;
}

export async function hashSchoolPassword(password: string): Promise<string> {
  if (!isSchoolPasswordAcceptable(password)) throw new Error('Password policy not met.');
  const salt = randomBytes(16);
  const hash = await derive(password, salt);
  return `scrypt:32768:8:3:${salt.toString('hex')}:${hash.toString('hex')}`;
}

function decodeHex(value: string): Uint8Array {
  return Uint8Array.from(value.match(/.{2}/gu) ?? [], (pair) => Number.parseInt(pair, 16));
}

export async function verifySchoolPassword(
  password: string,
  storedHash: string | undefined,
): Promise<boolean> {
  if (!validInput(password)) return false;
  const parsed = storedHash === undefined ? null : FORMAT.exec(storedHash);
  // Unknown accounts and malformed stored hashes still incur the same KDF work.
  const salt = parsed?.[1] === undefined ? new Uint8Array(16) : decodeHex(parsed[1]);
  const expected = parsed?.[2] === undefined ? new Uint8Array(32) : decodeHex(parsed[2]);
  const derived = await derive(password, salt);
  const matches = timingSafeEqual(derived, expected);
  return parsed !== null && matches;
}
