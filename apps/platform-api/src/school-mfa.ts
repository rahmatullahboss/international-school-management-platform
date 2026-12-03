import { Buffer } from 'node:buffer';
import { createHmac, randomBytes, createCipheriv, createDecipheriv, createHash, timingSafeEqual } from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function createSchoolMfaSecret(): string {
  const bytes = randomBytes(20);
  let output = '';
  let bits = 0;
  let value = 0;
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return output;
}

function decode(secret: string): Buffer {
  if (!/^[A-Z2-7]{32}$/u.test(secret)) throw new Error('Invalid MFA secret.');
  const bytes: number[] = [];
  let bits = 0;
  let value = 0;
  for (const char of secret) {
    value = (value << 5) | ALPHABET.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function schoolMfaCode(secret: string, counter: number): string {
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac('sha1', decode(secret)).update(buffer).digest();
  const offset = mac[mac.length - 1]! & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1000000).padStart(6, '0');
}

export function matchSchoolMfaCounter(secret: string, code: string, now = Date.now()): number | undefined {
  if (!/^\d{6}$/u.test(code)) return undefined;
  const counter = Math.floor(now / 30000);
  for (const candidate of [counter, counter - 1, counter + 1]) {
    if (candidate >= 0 && timingSafeEqual(Buffer.from(schoolMfaCode(secret, candidate)), Buffer.from(code))) {
      return candidate;
    }
  }
  return undefined;
}

function key(material: string): Buffer {
  if (material.length < 32) throw new Error('MFA encryption key is not configured.');
  return createHash('sha256').update(material).digest();
}

export function sealSchoolMfa(secret: string, material: string, email: string): string {
  decode(secret);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(material), iv);
  cipher.setAAD(Buffer.from(email));
  const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return [iv, encrypted, cipher.getAuthTag()].map((part) => part.toString('hex')).join(':');
}

export function openSchoolMfa(envelope: string, material: string, email: string): string {
  if (!/^[0-9a-f]{24}:[0-9a-f]{64}:[0-9a-f]{32}$/u.test(envelope)) throw new Error('Invalid MFA envelope.');
  const [iv, encrypted, tag] = envelope.split(':').map((part) => Buffer.from(part, 'hex'));
  if (!iv || !encrypted || !tag) throw new Error('Invalid MFA envelope.');
  const decipher = createDecipheriv('aes-256-gcm', key(material), iv);
  decipher.setAAD(Buffer.from(email));
  decipher.setAuthTag(tag);
  const secret = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
  decode(secret);
  return secret;
}
