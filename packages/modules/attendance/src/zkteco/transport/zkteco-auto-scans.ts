import { deviceTimeToUtc } from './zkteco-direct-adms';
import type {
  AutoAttendanceVerificationMethod,
  AdmsFieldOrder,
} from '../domain/auto-attendance-policy';

export type ZktecoVerifiedScan = {
  enrollmentCode: string;
  occurredAtUtc: string;
  sourceEventKey: string;
  verificationMethod: AutoAttendanceVerificationMethod | null;
  machineStatus: string;
};
const methods = (
  value: string,
  vendor255AsFace = false,
): AutoAttendanceVerificationMethod | null => {
  if (value === '255') return vendor255AsFace ? 'face' : null;
  if (['1', '2', '3'].includes(value)) return 'fingerprint';
  if (['15', '16', '17', '18', '19', '20'].includes(value)) return 'face';
  if (['25', '26', '27', '28', '29'].includes(value)) return 'palm';
  if (value === '4') return 'card';
  if (value === '0' || value === '200') return 'other';
  return null;
};
const state = (v: string) => /^(0|1|2|3|4|5|255)$/.test(v);
async function sourceKey(parts: string[]) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(parts.join('\0')));
  return 'zkt:' + Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}
/**
 * Raw scan parsing is independent of employee IN/OUT direction. The device
 * can report Unknown state 255 yet still verify a registered identity.
 * No raw PIN, biometric template, or unverified state becomes payroll.
 */
export async function parseZktecoVerifiedScans(
  body: string,
  serial: string,
  options: {
    profile?: 'auto' | 'verify-first-v241';
    fieldOrder?: AdmsFieldOrder;
    vendor255AsFace?: boolean;
    nowMs?: number;
  },
): Promise<ZktecoVerifiedScan[]> {
  if (!/^[A-Za-z0-9._-]{1,80}$/.test(serial)) throw new Error('Invalid ZKTeco serial');
  if (new TextEncoder().encode(body).length > 128 * 1024) throw new Error('ATTLOG too large');
  const rows = body.split(/\r?\n/).filter((x) => x.trim().length > 0);
  if (rows.length < 1 || rows.length > 100) throw new Error('Invalid ATTLOG record count');
  const result: ZktecoVerifiedScan[] = [];
  for (const row of rows) {
    const c = row.split('\t').map((x) => x.trim());
    if (c.length < 4 || c.length > 11) throw new Error('Unexpected ATTLOG fields');
    // The validated length guarantees the mandatory wire columns are present.
    const [pin, stamp, first, second] = c as [string, string, string, string, ...string[]];
    const enrollmentCode = pin.replace(/^PIN=/, '');
    if (!/^[A-Za-z0-9_-]{1,24}$/.test(enrollmentCode)) throw new Error('Invalid ZKTeco enrollment');
    if (c.length === 9 && c[8] === '1') throw new Error('Unsupported ATTLOG status/verification');
    if (!c.slice(4).every((x) => x.length <= 64 && !/[\u0000-\u001f\u007f-\u009f]/.test(x)))
      throw new Error('Unsupported ATTLOG status/verification');
    // Published PUSH SDK examples are status-first, but real 11-column
    // community implementations also report verify-first layouts and 255
    // as an extended Face code. 255 is ALSO an Unknown punch state in
    // ZKBio Time. A record compatible with both orders cannot be guessed.
    const standardCandidate = state(first) && methods(second, true) !== null;
    const reverseCandidate = c.length === 11 && methods(first, true) !== null && state(second);
    const order = options.fieldOrder ?? 'auto';
    let useReverse: boolean;
    if (order === 'auto') {
      if (first === '255' && options.vendor255AsFace !== true) {
        // The hospital/device policy explicitly disallows vendor-specific
        // Face verification code 255. Thus slot 2 is the documented
        // Unknown punch state (255), NOT a verification method.
        // Slot 3 may be an unknown numeric verification code: retain a
        // reviewable, unqualified raw scan instead of rejecting the batch.
        // Never treat this decision as proof that verification succeeded.
        useReverse = false;
      } else {
        // Do not guess genuinely ambiguous layouts, especially when this
        // device explicitly enables the vendor-specific 255 Face code.
        if (standardCandidate === reverseCandidate)
          throw new Error('Ambiguous ATTLOG field layout');
        useReverse = reverseCandidate;
      }
    } else if (order === 'status-first') {
      // Exact-device layout is known. Preserve an unknown verification code
      // as a reviewable, unqualified scan instead of rejecting the batch.
      if (!state(first)) throw new Error('Unsupported ATTLOG status/verification');
      useReverse = false;
    } else if (order === 'verify-first') {
      if (!reverseCandidate) throw new Error('Unsupported ATTLOG status/verification');
      useReverse = true;
    } else throw new Error('Unsupported ATTLOG field layout');
    const machineStatus = useReverse ? second : first;
    const methodCode = useReverse ? first : second;
    const occurredAtUtc = deviceTimeToUtc(stamp, options.nowMs ?? Date.now());
    result.push({
      enrollmentCode,
      occurredAtUtc,
      machineStatus,
      verificationMethod: methods(methodCode, options.vendor255AsFace === true),
      // Stable device-source identity must not change when an admin later
      // qualifies a different layout or Face 255 meaning.
      sourceEventKey: await sourceKey([serial, enrollmentCode, stamp, first, second]),
    });
  }
  return result;
}
