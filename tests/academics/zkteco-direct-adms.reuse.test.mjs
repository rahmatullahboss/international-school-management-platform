import { randomUUID, webcrypto } from 'node:crypto';
import { test } from 'vitest';
import assert from 'node:assert/strict';
import {
  getZktecoAdmsDomainIdentity,
  parseZktecoAttendance,
  classifyZktecoPunchState,
  classifyZktecoVerification,
  inspectZktecoAttlogCategories,
  formatZktecoHandshake,
  deriveZktecoDomainToken,
  formatZktecoAdmsHost,
  verifyZktecoDomainToken,
} from '../../packages/modules/attendance/src/zkteco/transport/zkteco-direct-adms.ts';

const fixtureCredential = randomUUID();
const TOKEN = await deriveZktecoDomainToken(fixtureCredential);
const HOST = 'zk-105-' + TOKEN + '.ozzyl.com';
const SN = 'SFACE2A-7890';
const ROW = '1001\t2026-11-16 09:15:00\t0\t15\t0';

test('secret hostname requires exact platform suffix, tenant, and 128-bit token', () => {
  assert.deepEqual(getZktecoAdmsDomainIdentity(HOST, 'ozzyl.com'), {
    tenantId: '105',
    domainToken: TOKEN,
  });
  for (const host of [
    'hms.ozzyl.com',
    'zk-105-' + TOKEN + '.ozzyl.com.attacker.net',
    'zk-105-' + TOKEN.slice(0, 31) + '.ozzyl.com',
    'zk-105-evil.ozzyl.com',
    'zk-102-' + TOKEN.toUpperCase() + '.ozzyl.com',
    'zk-105-' + TOKEN + '.bad.com',
    'zk-105-' + TOKEN + '.ozzyl.com:443',
  ])
    assert.equal(getZktecoAdmsDomainIdentity(host, 'ozzyl.com'), null);
  assert.equal(getZktecoAdmsDomainIdentity(HOST, 'invalid-domain'), null);
});

test('parses PIN, Bangladesh machine time, explicit status and deterministic idempotency', async () => {
  const records = await parseZktecoAttendance(
    ROW + '\r\n1002\t2026-11-16 18:03:00\t1\t15\t0\n',
    SN,
    { nowMs: Date.parse('2026-11-16T13:00:00Z') },
  );
  assert.equal(records.length, 2);
  assert.deepEqual(
    [records[0].enrollmentCode, records[0].punchTime, records[0].punchType],
    ['1001', '2026-11-16T03:15:00.000Z', 'in'],
  );
  assert.deepEqual(
    [records[1].enrollmentCode, records[1].punchTime, records[1].punchType],
    ['1002', '2026-11-16T12:03:00.000Z', 'out'],
  );
  assert.equal(
    records[0].sourceEventKey,
    (await parseZktecoAttendance(ROW, SN, { nowMs: Date.parse('2026-11-16T13:00:00Z') }))[0]
      .sourceEventKey,
  );
  assert.notEqual(
    records[0].sourceEventKey,
    (
      await parseZktecoAttendance(ROW, 'SFACE2A-7891', {
        nowMs: Date.parse('2026-11-16T13:00:00Z'),
      })
    )[0].sourceEventKey,
  );
  assert.match(records[0].sourceEventKey, /^zkt:[0-9a-f]{64}$/);
});

test('accepts documented seven-field T&A PUSH attendance without guessing the IN/OUT field order', async () => {
  const nowMs = Date.parse('2026-11-16T13:00:00Z');
  const row = '1001\t2026-11-16 09:15:00\t0\t15\t0\t0\t0';
  const [punch] = await parseZktecoAttendance(row, SN, { nowMs });
  assert.equal(punch.enrollmentCode, '1001');
  assert.equal(punch.punchType, 'in');
  assert.equal(punch.punchTime, '2026-11-16T03:15:00.000Z');
  // Extended numeric-only reserved slots are allowed up to eleven fields.
  const expanded = await parseZktecoAttendance(row + String.fromCharCode(9) + '0', SN, { nowMs });
  assert.equal(expanded[0].punchType, 'in');
  await assert.rejects(
    parseZktecoAttendance(
      [...row.split(String.fromCharCode(9)), ...Array.from({ length: 5 }, () => '0')].join(
        String.fromCharCode(9),
      ),
      SN,
      { nowMs },
    ),
  );
  await assert.rejects(
    parseZktecoAttendance('1001\t2026-11-16 09:15:00\t15\t0\t0\t0\t0', SN, { nowMs }),
  );
});

test('accepts bounded eleven-field T&A PUSH variant with numeric reserved fields and stable event ID', async () => {
  const nowMs = Date.parse('2026-11-16T13:00:00Z');
  const fields = ['1001', '2026-11-16 09:15:00', '0', '15', '0', '0', '0', '0', '0', '0', '7'];
  const row = fields.join(String.fromCharCode(9));
  const [event] = await parseZktecoAttendance(row, SN, { nowMs });
  assert.equal(event.punchType, 'in');
  assert.equal(event.enrollmentCode, '1001');
  assert.equal(event.punchTime, '2026-11-16T03:15:00.000Z');
  assert.equal(
    event.sourceEventKey,
    (await parseZktecoAttendance(row, SN, { nowMs }))[0].sourceEventKey,
  );
  await assert.rejects(parseZktecoAttendance(row + String.fromCharCode(9) + '0', SN, { nowMs }));
  await assert.rejects(
    parseZktecoAttendance(
      fields.map((v, i) => (i === 8 ? String.fromCharCode(0) : v)).join(String.fromCharCode(9)),
      SN,
      { nowMs },
    ),
  );
});

test('11-field Face verification-first profile accepts only unmistakable face modes with explicit IN/OUT', async () => {
  const nowMs = Date.parse('2026-11-19T13:00:00Z');
  const record = ['2', '2026-11-19 18:45:00', '15', '0', '0', '0', '0', '0', '0', '0', '12'].join(
    String.fromCharCode(9),
  );
  const [punch] = await parseZktecoAttendance(record, SN, { nowMs });
  assert.equal(punch.enrollmentCode, '2');
  assert.equal(punch.punchType, 'in');
  assert.equal(punch.punchTime, '2026-11-19T12:45:00.000Z');
  const [out] = await parseZktecoAttendance(
    record.replace(
      String.fromCharCode(9) + '15' + String.fromCharCode(9) + '0' + String.fromCharCode(9),
      String.fromCharCode(9) + '15' + String.fromCharCode(9) + '1' + String.fromCharCode(9),
    ),
    SN,
    { nowMs },
  );
  assert.equal(out.punchType, 'out');
  // Fingerprint=1 versus OUT=1 cannot be inferred without a pinned profile.
  await assert.rejects(
    parseZktecoAttendance(
      ['3', '2026-11-19 18:45:00', '1', '0', '0', '0', '0', '0', '0', '0', '12'].join(
        String.fromCharCode(9),
      ),
      SN,
      { nowMs },
    ),
  );
  await assert.rejects(
    parseZktecoAttendance(
      ['2', '2026-11-19 18:45:00', '15', '4', '0', '0', '0', '0', '0', '0', '12'].join(
        String.fromCharCode(9),
      ),
      SN,
      { nowMs },
    ),
  );
});

test('accepts bounded optional 11-field PUSH metadata without using it for punch identity or direction', async () => {
  const nowMs = Date.parse('2026-11-19T13:00:00Z');
  const fields = ['2', '2026-11-19 18:45:00', '15', '0', '', '-', '0:0', '', '0.00', '0', '7'];
  const body = fields.join(String.fromCharCode(9));
  const [punch] = await parseZktecoAttendance(body, SN, { nowMs });
  assert.equal(punch.punchType, 'in');
  assert.equal(punch.enrollmentCode, '2');
  assert.equal(
    punch.sourceEventKey,
    (await parseZktecoAttendance(body, SN, { nowMs }))[0].sourceEventKey,
  );
  const safeTokens = fields.slice();
  safeTokens[4] = 'k=v';
  safeTokens[6] = '?';
  safeTokens[8] = '%';
  assert.equal(
    (await parseZktecoAttendance(safeTokens.join(String.fromCharCode(9)), SN, { nowMs }))[0]
      .punchType,
    'in',
  );
  const altered = fields.slice();
  altered[8] = '0.01';
  assert.equal(
    punch.sourceEventKey,
    (await parseZktecoAttendance(altered.join(String.fromCharCode(9)), SN, { nowMs }))[0]
      .sourceEventKey,
  );
  for (const unsafe of [String.fromCharCode(0), String.fromCharCode(1), 'x'.repeat(65)]) {
    const bad = fields.slice();
    bad[6] = unsafe;
    await assert.rejects(parseZktecoAttendance(bad.join(String.fromCharCode(9)), SN, { nowMs }));
  }
  const badState = fields.slice();
  badState[3] = '4';
  await assert.rejects(parseZktecoAttendance(badState.join(String.fromCharCode(9)), SN, { nowMs }));
  const badFingerprint = fields.slice();
  badFingerprint[2] = '1';
  await assert.rejects(
    parseZktecoAttendance(badFingerprint.join(String.fromCharCode(9)), SN, { nowMs }),
  );
});

test('qualifies only configured verification-first fingerprint in the 11-field PUSH profile', async () => {
  const nowMs = Date.parse('2026-11-19T13:00:00Z');
  const fields = ['3', '2026-11-19 18:45:00', '1', '0', '0', '', '', '', '', '', '17'];
  const row = fields.join(String.fromCharCode(9));
  await assert.rejects(parseZktecoAttendance(row, SN, { nowMs }));
  const [punch] = await parseZktecoAttendance(row, SN, { nowMs, profile: 'verify-first-v241' });
  assert.equal(punch.enrollmentCode, '3');
  assert.equal(punch.punchType, 'in');
  assert.equal(punch.punchTime, '2026-11-19T12:45:00.000Z');
  const out = fields.slice();
  out[3] = '1';
  assert.equal(
    (
      await parseZktecoAttendance(out.join(String.fromCharCode(9)), SN, {
        nowMs,
        profile: 'verify-first-v241',
      })
    )[0].punchType,
    'out',
  );
  const bad = fields.slice();
  bad[3] = '4';
  await assert.rejects(
    parseZktecoAttendance(bad.join(String.fromCharCode(9)), SN, {
      nowMs,
      profile: 'verify-first-v241',
    }),
  );
});

test('preserves trailing blank reserved ATTLOG fields in the qualified eleven-column profile', async () => {
  const separator = String.fromCharCode(9);
  const options = { nowMs: Date.parse('2026-11-19T16:00:00Z'), profile: 'verify-first-v241' };
  const fields = ['1001', '2026-11-19 20:30:00', '15', '0', '-', '0:0', '', '0.00', '0', '', ''];
  const row = fields.join(separator);
  assert.equal(row.split(separator).length, 11);
  assert.equal(row.trim().split(separator).length, 9);
  const [punch] = await parseZktecoAttendance(row, SN, options);
  assert.equal(punch.punchType, 'in');
  assert.equal(punch.punchTime, '2026-11-19T14:30:00.000Z');
  const second = [
    '1001',
    '2026-11-19 20:35:00',
    '15',
    '1',
    '-',
    '0:0',
    '',
    '0.00',
    '0',
    '',
    '',
  ].join(separator);
  const multi = await parseZktecoAttendance(
    row + String.fromCharCode(13, 10) + second + String.fromCharCode(13, 10),
    SN,
    options,
  );
  assert.deepEqual(
    multi.map((p) => p.punchType),
    ['in', 'out'],
  );
  assert.notEqual(multi[0].sourceEventKey, multi[1].sourceEventKey);
});

test('official v2.4.2 ten-column ATTLOG mask and temperature extension is ignored as opaque metadata', async () => {
  const row = ['1001', '2026-11-16 09:15:00', '0', '15', '0', '0', '0', '1', '36.2', '36.8'].join(
    String.fromCharCode(9),
  );
  const [punch] = await parseZktecoAttendance(row, SN, {
    nowMs: Date.parse('2026-11-16T13:00:00Z'),
  });
  assert.equal(punch.punchType, 'in');
  assert.equal(punch.punchTime, '2026-11-16T03:15:00.000Z');
  assert.equal(
    punch.sourceEventKey,
    (await parseZktecoAttendance(ROW, SN, { nowMs: Date.parse('2026-11-16T13:00:00Z') }))[0]
      .sourceEventKey,
  );
});

test('official nine-column identity-card verification Type=1 is not an attendance punch', async () => {
  const base = ['1001', '2026-11-16 09:15:00', '0', '15', '0', '0', '0', '123456789012345678'];
  const opts = { nowMs: Date.parse('2026-11-16T13:00:00Z') };
  await assert.rejects(
    parseZktecoAttendance([...base, '1'].join(String.fromCharCode(9)), SN, opts),
  );
  const [attendance] = await parseZktecoAttendance(
    [...base, '0'].join(String.fromCharCode(9)),
    SN,
    opts,
  );
  assert.equal(attendance.punchType, 'in');
});

test('official status and verification categories are separate and exhaustive', () => {
  const states = ['check-in', 'check-out', 'break-out', 'break-in', 'overtime-in', 'overtime-out'];
  for (let i = 0; i < 6; i++) assert.equal(classifyZktecoPunchState(String(i)), states[i]);
  assert.equal(classifyZktecoPunchState('255'), 'unknown-state');
  assert.equal(classifyZktecoPunchState(''), 'empty');
  assert.equal(classifyZktecoPunchState('17'), 'other-numeric');
  assert.equal(classifyZktecoVerification('15'), 'face');
  assert.equal(classifyZktecoVerification('20'), 'face');
  for (const code of ['25', '26', '27', '28', '29'])
    assert.equal(classifyZktecoVerification(code), 'palm');
  assert.equal(classifyZktecoVerification('255'), 'vendor-255-unqualified');
  assert.equal(classifyZktecoVerification('1'), 'fingerprint');
  assert.equal(classifyZktecoVerification('4'), 'card');
});
test('all nine 11-field rows are classified without disclosing PIN or time', () => {
  const tab = String.fromCharCode(9);
  const row = (status, id, code = '255') =>
    [id, '2026-11-16 09:15:00', code, status, '-', '0:0', '', '0.00', '0', '', ''].join(tab);
  const records = [
    row('4', 'person-001'),
    row('4', 'person-002'),
    row('4', 'person-003'),
    row('4', 'person-004'),
    row('4', 'person-005'),
    row('4', 'person-006'),
    row('255', 'person-007'),
    row('0', 'person-008'),
    row('1', 'person-009'),
  ].join(String.fromCharCode(13, 10));
  const d = inspectZktecoAttlogCategories(records);
  assert.equal(d.rowCount, 9);
  assert.equal(d.columnCounts, '11:9');
  assert.equal(d.field2, '255:9');
  assert.equal(d.field3, '0:1,1:1,255:1,4:6');
  assert.doesNotMatch(JSON.stringify(d), /person-|2026-11-16|09:15|0:0/);
});
test('verify-first accepts documented biometric methods with explicit 0/1 but not ambiguous 255', async () => {
  const tab = String.fromCharCode(9),
    opts = { nowMs: Date.parse('2026-11-16T13:00:00Z') };
  for (const method of [
    '0',
    '1',
    '2',
    '3',
    '4',
    '15',
    '16',
    '17',
    '18',
    '19',
    '20',
    '25',
    '26',
    '27',
    '28',
    '29',
    '200',
  ]) {
    const row = [
      '1001',
      '2026-11-16 09:15:00',
      method,
      '0',
      '',
      '-',
      '0:0',
      '',
      '0.00',
      '0',
      '',
    ].join(tab);
    if (!/^(15|16|17|18|19|20)$/.test(method))
      await assert.rejects(parseZktecoAttendance(row, SN, opts));
    assert.equal(
      (await parseZktecoAttendance(row, SN, { ...opts, profile: 'verify-first-v241' }))[0]
        .punchType,
      'in',
    );
  }
  for (const method of ['255', '254', '300', 'abc']) {
    for (const direction of ['0', '1', '2', '3', '4', '5', '255']) {
      const row = [
        '1001',
        '2026-11-16 09:15:00',
        method,
        direction,
        '',
        '-',
        '0:0',
        '',
        '0.00',
        '0',
        '',
      ].join(tab);
      await assert.rejects(
        parseZktecoAttendance(row, SN, { ...opts, profile: 'verify-first-v241' }),
      );
    }
  }
  // A 9-record replay with an UNKNOWN state is never partially ACKed as attendance.
  const batch = Array.from({ length: 9 }, (_, i) =>
    [
      '1001',
      '2026-11-16 09:15:' + String(i).padStart(2, '0'),
      '255',
      '4',
      '-',
      '0:0',
      '',
      '0.00',
      '0',
      '',
      '',
    ].join(tab),
  ).join(String.fromCharCode(10));
  await assert.rejects(parseZktecoAttendance(batch, SN, { ...opts, profile: 'verify-first-v241' }));
});

test('accept only typed, explicit IN/OUT attendance and refuse malformed or future events', async () => {
  for (const bad of [
    '1\t2026-02-30 09:00:00\t0\t15\t0',
    '1\t2026-11-16 09:00:00\t9\t15\t0',
    '1\t2026-11-16 09:00:00\t4\t15\t0',
    'PIN=\t2026-11-16 09:00:00\t0\t15\t0',
    '1\t2026-11-16 09:00:00\t0',
    '1\t2090-11-16 09:00:00\t0\t15\t0',
    ROW + String.fromCharCode(9) + String.fromCharCode(0),
  ])
    await assert.rejects(
      parseZktecoAttendance(bad, SN, { nowMs: Date.parse('2026-11-16T13:00:00Z') }),
    );
  await assert.rejects(parseZktecoAttendance(ROW, 'bad\nserial'));
  await assert.rejects(parseZktecoAttendance(ROW.repeat(200), SN));
});

test('returns ATTLOG-only handshake; never sends device control or face templates', () => {
  const body = formatZktecoHandshake(SN);
  assert.match(body, /^GET OPTION FROM: SFACE2A-7890/m);
  assert.match(body, /TransFlag=AttLog/);
  assert.match(body, /^TimeZone=6$/m);
  assert.doesNotMatch(body, /EnrollFace|EnrollUser|CLEAR LOG|REBOOT|DEL_USER/i);
});

test('domain bearer credential matches only its provisioned hashed HMS device key', async () => {
  const digest = await webcrypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(fixtureCredential),
  );
  const hash = Array.from(new Uint8Array(digest), (v) => v.toString(16).padStart(2, '0')).join('');
  assert.equal(await verifyZktecoDomainToken(TOKEN, hash), true);
  assert.notEqual(TOKEN, fixtureCredential.replaceAll('-', ''));
  assert.equal(
    await verifyZktecoDomainToken((TOKEN[0] === '0' ? '1' : '0') + TOKEN.slice(1), hash),
    false,
  );
  assert.equal(await verifyZktecoDomainToken(TOKEN, '00'), false);
});

test('registration generates device-specific copyable hostname with no reusable API key', async () => {
  const hostname = await formatZktecoAdmsHost('105', fixtureCredential, 'ozzyl.com');
  assert.equal(hostname, HOST);
  assert.ok(!hostname.includes(fixtureCredential));
  assert.ok(!hostname.includes(fixtureCredential.replaceAll('-', '')));
  assert.deepEqual(getZktecoAdmsDomainIdentity(hostname, 'ozzyl.com'), {
    tenantId: '105',
    domainToken: TOKEN,
  });
  await assert.rejects(formatZktecoAdmsHost('105', fixtureCredential, 'example.com/path'));
  await assert.rejects(formatZktecoAdmsHost('105:102', fixtureCredential, 'ozzyl.com'));
});
