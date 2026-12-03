/**
 * Strict v1 TA PUSH profile for SenseFace 2A.
 * Device firmware must be qualified against this wire contract before live acceptance.
 * Pure functions: no D1 access and no authorization shortcuts.
 */
export type ZktecoHostIdentity = { tenantId: string; domainToken: string };
export type ZktecoAttendance = {
  enrollmentCode: string;
  punchTime: string;
  punchType: 'in' | 'out';
  sourceEventKey: string;
};

const DOMAIN_TOKEN = /^zk-([a-z0-9-]{1,24})-([0-9a-f]{32})\.([a-z0-9.-]+)$/;
const DEVICE_SN = /^[A-Za-z0-9._-]{1,80}$/;
const PIN = /^[A-Za-z0-9_-]{1,24}$/;
const MAX_ATTLOG_BYTES = 128 * 1024;
const MAX_ATTLOG_ROWS = 100;
// Qualified method vocabulary. Never accept arbitrary small numeric codes
// merely because the device supplied an explicit check-in/out state.
const SUPPORTED_VERIFY_MODE = /^(?:0|[1-4]|1[5-9]|20|2[5-9]|200)$/;
const FUTURE_CLOCK_SKEW_MS = 10 * 60 * 1000;

/** ZKTeco BioTime/PUSH event categories. Methods never determine punch direction. */
export function classifyZktecoPunchState(value: string): string {
  const codes: Record<string, string> = {
    '0': 'check-in',
    '1': 'check-out',
    '2': 'break-out',
    '3': 'break-in',
    '4': 'overtime-in',
    '5': 'overtime-out',
    '255': 'unknown-state',
  };
  return (
    codes[value] ??
    (value === '' ? 'empty' : /^\d{1,6}$/.test(value) ? 'other-numeric' : 'other-text')
  );
}
export function classifyZktecoVerification(value: string): string {
  if (value === '0') return 'automatic';
  if (value === '1') return 'fingerprint';
  if (value === '4') return 'card';
  if (/^(15|16|17|18|19|20)$/.test(value)) return 'face';
  if (/^(25|26|27|28|29)$/.test(value)) return 'palm';
  if (value === '200') return 'other-documented';
  if (value === '255') return 'vendor-255-unqualified';
  return value === '' ? 'empty' : /^\d{1,6}$/.test(value) ? 'other-numeric' : 'other-text';
}
/** Privacy-safe aggregate over the ENTIRE bounded ATTLOG batch, without PIN/time/raw content. */
export function inspectZktecoAttlogCategories(body: string): {
  rowCount: number;
  columnCounts: string;
  field2: string;
  field3: string;
} {
  const rows = body
    .split(/\r?\n/)
    .filter((row) => row.trim().length > 0)
    .slice(0, MAX_ATTLOG_ROWS);
  const lengths = new Map<string, number>();
  const field2 = new Map<string, number>();
  const field3 = new Map<string, number>();
  const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
  const safe = (value: string | undefined) => {
    const v = (value ?? '').trim();
    return /^(0|1|2|3|4|5|255)$/.test(v)
      ? v
      : v === ''
        ? 'empty'
        : /^\d{1,6}$/.test(v)
          ? 'other-numeric'
          : 'other-text';
  };
  for (const row of rows) {
    const cols = row.split('\t');
    bump(lengths, cols.length >= 4 && cols.length <= 11 ? String(cols.length) : 'other');
    bump(field2, safe(cols[2]));
    bump(field3, safe(cols[3]));
  }
  const format = (m: Map<string, number>) =>
    [...m.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([k, v]) => k + ':' + v)
      .join(',')
      .slice(0, 145);
  return {
    rowCount: rows.length,
    columnCounts: format(lengths),
    field2: format(field2),
    field3: format(field3),
  };
}

export function getZktecoAdmsDomainIdentity(
  hostname: string,
  suffix: string,
): ZktecoHostIdentity | null {
  if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(suffix)) return null;
  if (typeof hostname !== 'string' || hostname !== hostname.toLowerCase()) return null;
  const matched = DOMAIN_TOKEN.exec(hostname);
  if (!matched || matched[3] !== suffix || !matched[1] || !matched[2] || matched[1].endsWith('-'))
    return null;
  return { tenantId: matched[1], domainToken: matched[2] };
}

export function deviceTimeToUtc(raw: string, nowMs: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(raw);
  if (!match) throw new Error('Invalid ZKTeco timestamp');
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  if (
    year < 2020 ||
    year > 2099 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  )
    throw new Error('Out of range ZKTeco timestamp');
  const rawDate = Date.UTC(year, month - 1, day, hour, minute, second);
  const sanity = new Date(rawDate);
  if (
    sanity.getUTCFullYear() !== year ||
    sanity.getUTCMonth() !== month - 1 ||
    sanity.getUTCDate() !== day ||
    sanity.getUTCHours() !== hour ||
    sanity.getUTCMinutes() !== minute ||
    sanity.getUTCSeconds() !== second
  )
    throw new Error('Impossible ZKTeco timestamp');
  // Deliberate v1 profile: fixed Bangladesh site UTC+06. Other site zones require
  // a separately qualified profile; never silently interpret another local zone.
  const resultMs = rawDate - 360 * 60 * 1000;
  if (resultMs > nowMs + FUTURE_CLOCK_SKEW_MS) throw new Error('ZKTeco clock is in the future');
  return new Date(resultMs).toISOString();
}

async function hashEvent(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function parseZktecoAttendance(
  body: string,
  serial: string,
  options: { nowMs?: number; profile?: 'auto' | 'verify-first-v241' } = {},
): Promise<ZktecoAttendance[]> {
  if (!DEVICE_SN.test(serial)) throw new Error('Invalid ZKTeco serial');
  if (typeof body !== 'string' || new TextEncoder().encode(body).byteLength > MAX_ATTLOG_BYTES)
    throw new Error('ATTLOG too large');
  // Keep tab-delimited trailing empty reserved fields: trimming the whole row
  // silently turns an 11-column verified PUSH record into a shorter layout.
  // Blank lines are ignored, but every nonblank row retains its wire columns.
  const rows = body.split(/\r?\n/).filter((s) => s.trim().length > 0);
  if (rows.length < 1 || rows.length > MAX_ATTLOG_ROWS)
    throw new Error('Invalid ATTLOG record count');

  const nowMs = options.nowMs ?? Date.now();
  const output: ZktecoAttendance[] = [];
  for (const row of rows) {
    const cols = row.split('\t').map((s) => s.trim());
    // PUSH SDK variants can include numeric reserved slots and sequence number
    // (up to eleven tab-separated fields). Do not infer alternate statuses.
    if (cols.length < 4 || cols.length > 11) throw new Error('Unexpected ATTLOG fields');
    // The validated length guarantees the mandatory wire columns are present.
    const [pin, stamp, first, second] = cols as [string, string, string, string, ...string[]];
    const enrollmentCode = pin.replace(/^PIN=/, '');
    if (!PIN.test(enrollmentCode)) throw new Error('Invalid ZKTeco enrollment');
    // ZKTeco v2.4.1 standard ATTLOG uses PIN/time/Status/Verify;
    // v2.4.2 adds MaskFlag/Temperature/ConvTemperature (10 fields).
    // Nine-field ID-card Type=1 is a verification result, not attendance.
    if (cols.length === 9 && cols[8] === '1')
      throw new Error('Unsupported ATTLOG status/verification');
    // Some separately qualified 11-field firmwares send PIN/time/Verify/Status.
    // T&A devices send PIN/time/Verify/Status instead. Accept the second
    // layout ONLY when Verify is a documented Face combination (15–20)
    // and the separate punch status is explicit IN(0)/OUT(1).
    // A 0/1 verification code could equally mean OUT/IN: never guess.
    // A pinned device never falls back to status-first for eleven fields;
    // otherwise fingerprint OUT(1) / Verify(4) can masquerade as a valid event.
    const statusFirst =
      (cols.length !== 11 || options.profile !== 'verify-first-v241') &&
      /^[01]$/.test(first) &&
      SUPPORTED_VERIFY_MODE.test(second);
    const verifyFirstFace =
      cols.length === 11 && /^(15|16|17|18|19|20)$/.test(first) && /^[01]$/.test(second);
    // Fingerprint=1 is ambiguous against status-first OUT=1. Only an
    // independently scoped device protocol policy can resolve that ambiguity.
    // ZKTeco's official BioTime manual also uses 255 for UNKNOWN PUNCH STATE.
    // Without device/firmware evidence, 255 is ambiguous (status or verify),
    // NOT Face. Never promote an unclassified event into Canonical IN/OUT.
    // The exact device must still supply explicit 0/1 attendance status.
    const verifyFirstPinned =
      cols.length === 11 &&
      options.profile === 'verify-first-v241' &&
      SUPPORTED_VERIFY_MODE.test(first) &&
      /^[01]$/.test(second);
    const verifyFirst = verifyFirstFace || verifyFirstPinned;
    const ambiguousEleven = cols.length === 11 && /^[01]$/.test(first) && /^[01]$/.test(second);
    // Work codes and reserved firmware extensions are opaque metadata.
    // Decode as bounded UTF-8 text (boundedBody does strict UTF-8 decode),
    // never execute, log, use to infer IN/OUT, or persist. Refusing ordinary
    // punctuation or optional blanks loses legitimate device ATTLOGs.
    const metadataValid = cols
      .slice(4)
      .every((value) => value.length <= 64 && !/[\u0000-\u001f\u007f-\u009f]/.test(value));
    if ((ambiguousEleven && !verifyFirstPinned) || (!statusFirst && !verifyFirst) || !metadataValid)
      throw new Error('Unsupported ATTLOG status/verification');
    const punchStatus = verifyFirst ? second : first;
    const punchTime = deviceTimeToUtc(stamp, nowMs);
    // Identity is the verified device + employee + machine second + actual
    // direction + verification method. Ignore optional work code/reserved data
    // for idempotency: firmware retries may enrich those metadata fields.
    const verificationMode = verifyFirst ? first : second;
    const sourceEventKey =
      'zkt:' +
      (await hashEvent([serial, enrollmentCode, stamp, punchStatus, verificationMode].join('\0')));
    output.push({
      enrollmentCode,
      punchTime,
      punchType: punchStatus === '0' ? 'in' : 'out',
      sourceEventKey,
    });
  }
  return output;
}

export function formatZktecoHandshake(serial: string): string {
  if (!DEVICE_SN.test(serial)) throw new Error('Invalid ZKTeco serial');
  return [
    'GET OPTION FROM: ' + serial,
    'ErrorDelay=60',
    'Delay=30',
    'TransTimes=00:00',
    'TransInterval=1',
    'TransFlag=AttLog',
    'Realtime=1',
    'Encrypt=0',
    'TimeZone=6',
    'ATTLOGStamp=None',
    'OPERLOGStamp=9999',
    'ServerVer=2.2.14',
    'OK',
    '',
  ].join('\n');
}

/**
 * Derive an ADMS-only bearer capability from a provisioned UUIDv4 device key.
 * The domain token cannot be inverted into the original /api device key, so
 * leaked DNS/SNI names cannot authenticate to the existing device-punch API.
 */
export async function deriveZktecoDomainToken(apiKey: string): Promise<string> {
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(apiKey))
    throw new Error('Invalid Workforce device API key');
  const verifierHash = await hashEvent(apiKey);
  return (await hashEvent('zkteco-adms-domain-v1:' + verifierHash)).slice(0, 32);
}

/** Build the one-time machine Server Address at device registration only. */
export async function formatZktecoAdmsHost(
  tenantId: string,
  apiKey: string,
  suffix: string,
): Promise<string> {
  if (
    !/^[a-z0-9-]{1,24}$/.test(tenantId) ||
    tenantId.endsWith('-') ||
    !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(suffix)
  )
    throw new Error('Invalid ZKTeco ADMS host configuration');
  return `zk-${tenantId}-${await deriveZktecoDomainToken(apiKey)}.${suffix}`;
}

export async function verifyZktecoDomainToken(
  domainToken: string,
  credentialVerifierHash: string,
): Promise<boolean> {
  if (!/^[a-f0-9]{32}$/.test(domainToken) || !/^[a-f0-9]{64}$/.test(credentialVerifierHash))
    return false;
  const expected = (await hashEvent('zkteco-adms-domain-v1:' + credentialVerifierHash)).slice(
    0,
    32,
  );
  let diff = 0;
  for (let i = 0; i < 32; i++) diff |= expected.charCodeAt(i) ^ domainToken.charCodeAt(i);
  return diff === 0;
}
