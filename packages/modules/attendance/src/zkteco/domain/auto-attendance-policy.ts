/**
 * Per-tenant/per-device automatic attendance policy. Values are persisted in
 * Canonical D1 policy rows and can be edited by an authorized hospital admin.
 * No device ID, tenant, shift time, or duplicate interval is hardcoded here.
 */
export type AutoAttendanceDirection = 'in' | 'out';
export type AutoAttendanceMode = 'device' | 'alternating';
export type AdmsFieldOrder = 'auto' | 'status-first' | 'verify-first';
export type AutoAttendanceVerificationMethod = 'face' | 'fingerprint' | 'palm' | 'card' | 'other';

export type AutoAttendancePolicy = {
  enabled: boolean;
  mode: AutoAttendanceMode;
  duplicateWindowMinutes: number;
  firstPunchDirection: AutoAttendanceDirection;
  resetAfterGapMinutes: number | null;
  acceptUnknownMachineState: boolean;
  allowedVerificationMethods: AutoAttendanceVerificationMethod[];
  attlogFieldOrder: AdmsFieldOrder;
  vendor255AsFace: boolean;
};

export const DEFAULT_AUTO_ATTENDANCE_POLICY: Readonly<AutoAttendancePolicy> = Object.freeze({
  enabled: false,
  mode: 'device',
  duplicateWindowMinutes: 5,
  firstPunchDirection: 'in',
  resetAfterGapMinutes: null,
  acceptUnknownMachineState: true,
  allowedVerificationMethods: ['face', 'fingerprint'] as AutoAttendanceVerificationMethod[],
  attlogFieldOrder: 'auto',
  vendor255AsFace: false,
});

export type LastAttendancePunch = {
  occurredAtUtc: string;
  punchType: AutoAttendanceDirection;
  sourceEventKey: string;
};

export type AutoAttendanceDecision =
  { kind: 'post'; direction: AutoAttendanceDirection } | { kind: 'duplicate' | 'out_of_order' };

export function decideAutomaticAttendance(
  policy: AutoAttendancePolicy,
  atUtc: string,
  last: LastAttendancePunch | null,
): AutoAttendanceDecision {
  const at = Date.parse(atUtc);
  if (!Number.isFinite(at)) throw new Error('Invalid auto attendance event time');
  if (!last) return { kind: 'post', direction: policy.firstPunchDirection };
  const lastAt = Date.parse(last.occurredAtUtc);
  if (!Number.isFinite(lastAt)) throw new Error('Invalid preceding attendance time');
  const elapsed = at - lastAt;
  if (elapsed < 0) {
    // Delayed transmissions must never flip an already-committed session.
    return { kind: 'out_of_order' };
  }
  // Two device records at the exact same instant are one attendance moment,
  // even when an admin intentionally sets the optional duplicate window to 0.
  if (elapsed === 0) return { kind: 'duplicate' };
  if (elapsed < policy.duplicateWindowMinutes * 60_000) return { kind: 'duplicate' };
  if (policy.resetAfterGapMinutes !== null && elapsed >= policy.resetAfterGapMinutes * 60_000) {
    return { kind: 'post', direction: policy.firstPunchDirection };
  }
  return { kind: 'post', direction: last.punchType === 'in' ? 'out' : 'in' };
}

export function validateAutoAttendancePolicy(value: unknown): AutoAttendancePolicy {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid attendance policy');
  const p = value as Record<string, unknown>;
  const allowedKeys = [
    'enabled',
    'mode',
    'duplicateWindowMinutes',
    'firstPunchDirection',
    'resetAfterGapMinutes',
    'acceptUnknownMachineState',
    'allowedVerificationMethods',
    'attlogFieldOrder',
    'vendor255AsFace',
  ];
  if (Object.keys(p).some((key) => !allowedKeys.includes(key)))
    throw new Error('Unknown attendance policy setting');
  if (
    typeof p.enabled !== 'boolean' ||
    !['device', 'alternating'].includes(String(p.mode)) ||
    !['in', 'out'].includes(String(p.firstPunchDirection)) ||
    typeof p.acceptUnknownMachineState !== 'boolean' ||
    !['auto', 'status-first', 'verify-first'].includes(String(p.attlogFieldOrder)) ||
    typeof p.vendor255AsFace !== 'boolean'
  )
    throw new Error('Invalid attendance policy');
  if (p.vendor255AsFace && p.attlogFieldOrder !== 'verify-first')
    throw new Error('Vendor 255 Face requires qualified verify-first layout');
  const duplicate = p.duplicateWindowMinutes;
  const reset = p.resetAfterGapMinutes;
  if (
    !Number.isInteger(duplicate) ||
    Number(duplicate) < 0 ||
    Number(duplicate) > 1440 ||
    (reset !== null && (!Number.isInteger(reset) || Number(reset) < 1 || Number(reset) > 43200)) ||
    (reset !== null && Number(reset) <= Number(duplicate))
  ) {
    throw new Error('Invalid duplicate/reset interval');
  }
  const methods = p.allowedVerificationMethods;
  if (
    !Array.isArray(methods) ||
    methods.length < 1 ||
    methods.length > 5 ||
    methods.some((m) => !['face', 'fingerprint', 'palm', 'card', 'other'].includes(String(m))) ||
    new Set(methods).size !== methods.length
  )
    throw new Error('Invalid allowed verification methods');
  return {
    enabled: p.enabled as boolean,
    mode: p.mode as AutoAttendanceMode,
    duplicateWindowMinutes: duplicate as number,
    firstPunchDirection: p.firstPunchDirection as AutoAttendanceDirection,
    resetAfterGapMinutes: reset as number | null,
    acceptUnknownMachineState: p.acceptUnknownMachineState as boolean,
    allowedVerificationMethods: [...methods] as AutoAttendanceVerificationMethod[],
    attlogFieldOrder: p.attlogFieldOrder as AdmsFieldOrder,
    vendor255AsFace: p.vendor255AsFace as boolean,
  };
}
