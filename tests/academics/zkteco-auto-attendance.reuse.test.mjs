import { test } from 'vitest';
import assert from 'node:assert/strict';
import {
  DEFAULT_AUTO_ATTENDANCE_POLICY,
  validateAutoAttendancePolicy,
  decideAutomaticAttendance,
} from '../../packages/modules/attendance/src/zkteco/domain/auto-attendance-policy.ts';
import { parseZktecoVerifiedScans } from '../../packages/modules/attendance/src/zkteco/transport/zkteco-auto-scans.ts';

const policy = (overrides = {}) =>
  validateAutoAttendancePolicy({
    ...DEFAULT_AUTO_ATTENDANCE_POLICY,
    mode: 'alternating',
    enabled: true,
    allowedVerificationMethods: ['face', 'fingerprint'],
    ...overrides,
  });
/** @param {string} time @param {'in'|'out'} type */
const last = (time, type = 'in') => ({
  occurredAtUtc: time,
  punchType: type,
  sourceEventKey: 'previous-event',
});
test('hospital administrator can configure all operational values and invalid values fail closed', () => {
  assert.equal(DEFAULT_AUTO_ATTENDANCE_POLICY.enabled, false);
  assert.deepEqual(policy({ duplicateWindowMinutes: 10 }).duplicateWindowMinutes, 10);
  assert.equal(policy({ firstPunchDirection: 'out' }).firstPunchDirection, 'out');
  assert.equal(policy({ resetAfterGapMinutes: 240 }).resetAfterGapMinutes, 240);
  for (const changes of [
    { duplicateWindowMinutes: -1 },
    { duplicateWindowMinutes: 1441 },
    { resetAfterGapMinutes: 5 },
    { resetAfterGapMinutes: 0 },
    { allowedVerificationMethods: [] },
    { allowedVerificationMethods: ['face', 'face'] },
    { allowedVerificationMethods: ['unknown'] },
    { mode: 'guess' },
    { firstPunchDirection: 'unknown' },
    { unsafe: true },
  ])
    assert.throws(() => policy(changes));
});
test('first IN, next OUT, next IN, next OUT with configurable duplicate guard', () => {
  const p = policy({ duplicateWindowMinutes: 5 });
  const t = '2026-11-20T08:00:00.000Z';
  assert.deepEqual(decideAutomaticAttendance(p, t, null), { kind: 'post', direction: 'in' });
  assert.deepEqual(decideAutomaticAttendance(p, '2026-11-20T08:04:59.000Z', last(t)), {
    kind: 'duplicate',
  });
  assert.deepEqual(decideAutomaticAttendance(p, '2026-11-20T08:05:00.000Z', last(t)), {
    kind: 'post',
    direction: 'out',
  });
  assert.deepEqual(decideAutomaticAttendance(p, '2026-11-20T09:00:00.000Z', last(t, 'out')), {
    kind: 'post',
    direction: 'in',
  });
  assert.deepEqual(decideAutomaticAttendance(p, '2026-11-20T09:00:01.000Z', last(t)), {
    kind: 'post',
    direction: 'out',
  });
});
test('configurable starting OUT, long-gap reset and cross-midnight continuity', () => {
  const p = policy({ duplicateWindowMinutes: 3, firstPunchDirection: 'out' });
  assert.deepEqual(
    decideAutomaticAttendance(
      p,
      '2026-11-21T01:00:00.000Z',
      last('2026-11-20T22:00:00.000Z', 'out'),
    ),
    { kind: 'post', direction: 'in' },
  );
  assert.deepEqual(
    decideAutomaticAttendance(
      { ...p, resetAfterGapMinutes: 120 },
      '2026-11-21T01:00:00.000Z',
      last('2026-11-20T22:00:00.000Z', 'in'),
    ),
    { kind: 'post', direction: 'out' },
  );
});
test('zero-minute duplicate setting still suppresses exact same instant', () => {
  const p = policy({ duplicateWindowMinutes: 0 });
  const latest = last('2026-11-20T08:00:00.000Z', 'in');
  assert.deepEqual(decideAutomaticAttendance(p, '2026-11-20T08:00:00.000Z', latest), {
    kind: 'duplicate',
  });
  assert.deepEqual(decideAutomaticAttendance(p, '2026-11-20T08:00:01.000Z', latest), {
    kind: 'post',
    direction: 'out',
  });
});
test('late and same-time events cannot invert an already recorded canonical punch', () => {
  const p = policy({ duplicateWindowMinutes: 5 });
  assert.deepEqual(
    decideAutomaticAttendance(p, '2026-11-20T07:00:00.000Z', last('2026-11-20T08:00:00.000Z')),
    { kind: 'out_of_order' },
  );
  assert.deepEqual(
    decideAutomaticAttendance(p, '2026-11-20T08:00:00.000Z', last('2026-11-20T08:00:00.000Z')),
    { kind: 'duplicate' },
  );
});
test('SenseFace 2A Unknown 255 scans retain enrolled identity and documented verification, not direction', async () => {
  const tab = String.fromCharCode(9);
  const codes = ['1', '15', '20', '25', '4', '0', '2', '16', '29'];
  const rows = codes.map((code, i) =>
    [
      '1001',
      '2026-11-20 09:15:' + String(i).padStart(2, '0'),
      '255',
      code,
      '',
      '',
      '0:0',
      '',
      '0.00',
      '0',
      '',
    ].join(tab),
  );
  const parsed = await parseZktecoVerifiedScans(rows.join('\r\n'), 'SFACE2A-SYN', {
    profile: 'verify-first-v241',
    fieldOrder: 'status-first',
    nowMs: Date.parse('2026-11-20T09:00:00Z'),
  });
  assert.equal(parsed.length, 9);
  assert.deepEqual(
    parsed.map((e) => e.verificationMethod),
    ['fingerprint', 'face', 'face', 'palm', 'card', 'other', 'fingerprint', 'face', 'palm'],
  );
  assert.ok(parsed.every((e) => e.machineStatus === '255'));
  assert.equal(new Set(parsed.map((e) => e.sourceEventKey)).size, 9);
  assert.ok(
    parsed.every((e) => !e.sourceEventKey.includes('1001') && e.sourceEventKey.startsWith('zkt:')),
  );
});
test('canonical status-first and qualified verify-first identities remain deterministic', async () => {
  const opts = {
    profile: 'verify-first-v241',
    fieldOrder: 'status-first',
    nowMs: Date.parse('2026-11-20T09:00:00Z'),
  };
  const a = '1001\t2026-11-20 09:15:00\t255\t15\t-\t0:0\t\t0.00\t0\t\t';
  const b = '1001\t2026-11-20 09:15:00\t255\t15\t-\t0:0\t\t0.00\t0\t\t';
  const one = (await parseZktecoVerifiedScans(a, 'SFACE2A-SYN', opts))[0];
  const two = (await parseZktecoVerifiedScans(b, 'SFACE2A-SYN', opts))[0];
  assert.equal(one.sourceEventKey, two.sourceEventKey);
  assert.equal(one.verificationMethod, 'face');
  assert.equal(one.occurredAtUtc, '2026-11-20T03:15:00.000Z');
  const verifyFirst = '1001\t2026-11-20 09:15:00\t15\t0\t-\t0:0\t\t0.00\t0\t\t';
  const v = (
    await parseZktecoVerifiedScans(verifyFirst, 'SFACE2A-SYN', {
      ...opts,
      fieldOrder: 'verify-first',
    })
  )[0];
  assert.equal(v.verificationMethod, 'face');
});
test('identity-card verification-only event and malformed biometrics cannot create raw attendance', async () => {
  for (const body of [
    '1001\t2026-11-20 09:15:00\t0\t15\t0\t0\t0\tX\t1',
    'PIN=\t2026-11-20 09:15:00\t255\t1',
    '1001\t2090-11-20 09:15:00\t255\t15',
  ]) {
    await assert.rejects(
      parseZktecoVerifiedScans(body, 'SFACE2A-SYN', {
        profile: 'auto',
        nowMs: Date.parse('2026-11-20T09:00:00Z'),
      }),
    );
  }
});

test('11-column Unknown State 255 resolves in auto mode only with vendor-255 verification disallowed', async () => {
  const line = '1001\t2026-11-20 09:15:00\t255\t1\t-\t0:0\t\t0.00\t0\t\t';
  const base = { nowMs: Date.parse('2026-11-20T09:00:00Z') };
  const auto = (await parseZktecoVerifiedScans(line, 'SFACE2A-SYN', base))[0];
  assert.equal(auto.machineStatus, '255');
  assert.equal(auto.verificationMethod, 'fingerprint');
  const a = (
    await parseZktecoVerifiedScans(line, 'SFACE2A-SYN', { ...base, fieldOrder: 'status-first' })
  )[0];
  assert.equal(auto.sourceEventKey, a.sourceEventKey);
  assert.equal(a.machineStatus, '255');
  assert.equal(a.verificationMethod, 'fingerprint');
  const b = (
    await parseZktecoVerifiedScans(line, 'SFACE2A-SYN', { ...base, fieldOrder: 'verify-first' })
  )[0];
  assert.equal(b.machineStatus, '1');
  assert.equal(b.verificationMethod, null);
  const c = (
    await parseZktecoVerifiedScans(line, 'SFACE2A-SYN', {
      ...base,
      fieldOrder: 'verify-first',
      vendor255AsFace: true,
    })
  )[0];
  assert.equal(c.verificationMethod, 'face');
  assert.equal(c.machineStatus, '1');
  assert.equal(a.sourceEventKey, b.sourceEventKey);
  assert.equal(b.sourceEventKey, c.sourceEventKey);
});
test('auto mode retains unknown vendor numeric methods without inventing verification or IN/OUT', async () => {
  const tab = String.fromCharCode(9);
  const methods = ['1', '1', '1', '99', '88', '77', '66', '55', '44'];
  const body = methods
    .map((method, i) =>
      [
        '1001',
        '2026-11-20 09:15:' + String(i).padStart(2, '0'),
        '255',
        method,
        '-',
        '0:0',
        '',
        '0.00',
        '0',
        '',
        '',
      ].join(tab),
    )
    .join('\r\n');
  const result = await parseZktecoVerifiedScans(body, 'SFACE2A-SYN', {
    fieldOrder: 'auto',
    vendor255AsFace: false,
    nowMs: Date.parse('2026-11-20T09:00:00Z'),
  });
  assert.equal(result.length, 9);
  assert.deepEqual(
    result.slice(0, 3).map((x) => x.verificationMethod),
    ['fingerprint', 'fingerprint', 'fingerprint'],
  );
  assert.ok(result.slice(3).every((x) => x.verificationMethod === null));
  assert.ok(result.every((x) => x.machineStatus === '255'));
  assert.equal(new Set(result.map((x) => x.sourceEventKey)).size, 9);
});
test('no vendor Face override without an explicitly qualified verify-first device', () => {
  assert.throws(() => policy({ vendor255AsFace: true }), /requires qualified verify-first/);
  assert.equal(
    policy({ attlogFieldOrder: 'verify-first', vendor255AsFace: true }).vendor255AsFace,
    true,
  );
});
