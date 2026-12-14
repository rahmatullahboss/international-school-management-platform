#!/usr/bin/env node
// Runs solely inside the disposable pre-S07 fixture, on a separate clone.
import { createHash, generateKeyPairSync, sign, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import process from 'node:process';
import console from 'node:console';
import { pinnedBundle } from '../../scripts/release-school-s07.mjs';
import {
  statusSql,
  reconciliationSql,
  reconciliationVariables,
} from '../../scripts/operate-school-s07.mjs';
import {
  inspectionSql,
  schemaApprovalBytes,
  validateSchemaApproval,
  schemaApplySql,
  schemaApplyVariables,
} from '../../scripts/apply-school-s07.mjs';

/** @param {unknown} condition @param {string} message */
function check(condition, message) {
  if (!condition) throw Error(message);
}
/** @param {unknown} value @returns {Record<string,unknown>} */
function record(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw Error('Expected object');
  return /** @type {Record<string,unknown>} */ (value);
}
const name = process.env.SCHOOL_V1_PG_CONTAINER ?? '';
const clone = 's07_schema_apply_qa';
check(
  process.env.SCHOOL_S07_ATOMIC_MIGRATION_QA === '1' &&
    /^school-v1-pg18-[a-z0-9]+$/.test(name) &&
    process.env.PGDATABASE === 'postgres',
  'Disposable S07 harness required',
);
const meta = spawnSync(
  'docker',
  ['inspect', '--format', '{{.HostConfig.NetworkMode}} {{.HostConfig.AutoRemove}}', name],
  { encoding: 'utf8', timeout: 5000 },
);
check(
  meta.status === 0 && meta.stdout.trim() === 'none true',
  'Disposable isolated target required',
);
/** @param {string} database @param {string} sql @param {Record<string,unknown>} [vars] */
function run(database, sql, vars = {}) {
  const params = Object.entries(vars).flatMap(([k, v]) => {
    if (typeof v !== 'string') throw Error('Invalid SQL variable');
    return ['-v', k + '=' + v];
  });
  return spawnSync(
    'docker',
    [
      'exec',
      '-i',
      name,
      'psql',
      '-X',
      '-qAt',
      '-U',
      'postgres',
      '-d',
      database,
      '-v',
      'ON_ERROR_STOP=1',
      ...params,
      '-f',
      '-',
    ],
    { input: sql, encoding: 'utf8', timeout: 45000, maxBuffer: 1048576 },
  );
}
/** @param {string} database @param {string} sql @param {Record<string,unknown>} [vars] */
function ok(database, sql, vars = {}) {
  const r = run(database, sql, vars);
  check(r.status === 0, 'Schema apply QA failed: ' + r.stderr.slice(-600));
  return r.stdout.trim();
}
/** @param {string} database */
function inspect(database) {
  const rows = ok(database, inspectionSql())
    .split('\n')
    .filter((line) => line.startsWith('{'));
  check(rows.length === 1, 'Expected one inspection row');
  /** @type {unknown} */
  const data = JSON.parse(rows[0]);
  const result = record(data);
  const digest = result.baselineSha256;
  if (typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest))
    throw Error('Invalid inspection digest');
  return { digest, state: record(result.state) };
}
const source = inspect('postgres');
let created = false;
try {
  ok('postgres', 'CREATE DATABASE ' + clone + ' TEMPLATE postgres;');
  created = true;
  const initial = inspect(clone);
  check(initial.digest === source.digest, 'Baseline clone mismatch');
  const statusText = ok(clone, statusSql());
  const beforeSchema = ok(
    clone,
    reconciliationSql(),
    reconciliationVariables(randomUUID(), randomUUID()),
  );
  check(
    statusText.includes('"reviewLedgerPresent": false') &&
      beforeSchema.includes('SCHEMA_NOT_APPLIED') &&
      beforeSchema.includes('"currentlyAdmitted": null'),
    'Pre-schema reconciliation must be explicit',
  );
  const history = record(initial.state.history);
  check(
    history.status === 'BASELINE_REVIEWABLE_NOT_AUTHORIZED',
    'QA baseline requires clean history: ' + JSON.stringify(history),
  );
  const now = Date.now(),
    keys = [generateKeyPairSync('ed25519'), generateKeyPairSync('ed25519')];
  const roles = ['operator', 'reviewer'];
  const signers = roles.map((role, i) => ({
    role,
    accountId: randomUUID(),
    publicKeyPem: keys[i].publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    validFrom: new Date(now - 60000).toISOString(),
    validUntil: new Date(now + 600000).toISOString(),
  }));
  /** @param {unknown} v */
  const encode = (v) => new TextEncoder().encode(JSON.stringify(v));
  /** @param {Uint8Array} b */
  const sha = (b) => createHash('sha256').update(b).digest('hex');
  const trust = encode({
    schemaVersion: 1,
    purpose: 'school-s07-schema-only-release-v1',
    projectRef: 'fzwvenbipiaqgexkpuhb',
    signers,
  });
  const recovery = encode({ synthetic: true, scope: 'isolated-schema-apply-qa' });
  const bundle = pinnedBundle();
  const review = {
    schemaVersion: 1,
    purpose: 'school-s07-schema-only-release-v1',
    projectRef: 'fzwvenbipiaqgexkpuhb',
    releaseCommit: 'a'.repeat(40),
    bundleSha256: bundle.bundleSha256,
    baselineSha256: initial.digest,
    recoveryEvidenceSha256: sha(recovery),
    trustSha256: sha(trust),
    reviewId: randomUUID(),
    issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 300000).toISOString(),
    decision: 'schema-only',
    approvals: signers.map((s) => ({ role: s.role, accountId: s.accountId, signature: '' })),
  };
  for (const [i, a] of review.approvals.entries())
    a.signature = sign(
      null,
      schemaApprovalBytes(review, a.role, a.accountId),
      keys[i].privateKey,
    ).toString('base64');
  const approval = validateSchemaApproval(encode(review), trust, recovery, {
    releaseCommit: review.releaseCommit,
    bundleSha256: review.bundleSha256,
    baselineSha256: initial.digest,
    trustSha256: sha(trust),
    nowMs: now,
  });
  const sql = schemaApplySql(approval),
    vars = schemaApplyVariables(approval);
  const wrong = run(clone, sql, { ...vars, baseline: '0'.repeat(64) });
  check(
    wrong.status !== 0 && wrong.stderr.includes('S07_APPROVED_BASELINE_MISMATCH'),
    'Stale baseline accepted',
  );
  check(inspect(clone).digest === initial.digest, 'Stale baseline changed schema');
  const expired = run(clone, sql, { ...vars, expires: '2000-01-01T00:00:00.000Z' });
  check(
    expired.status !== 0 && expired.stderr.includes('S07_APPROVED_BASELINE_MISMATCH'),
    'Expired approval accepted',
  );
  const result = ok(clone, sql, vars);
  check(
    result.includes('"status": "SCHEMA_ONLY_APPLIED"') &&
      result.includes('"activationAuthorized": false'),
    'Schema-only result not verified',
  );
  check(
    ok(clone, "SELECT count(*) FROM platform.schema_migration WHERE stream_id='S07-07';") === '1',
    'Missing schema receipt',
  );
  const repeat = run(clone, sql, vars);
  check(
    repeat.status !== 0 && repeat.stderr.includes('S07_ATOMIC_BASELINE_REJECTED'),
    'Duplicate apply accepted',
  );
  check(
    ok(clone, 'SELECT count(*) FROM platform.s07_tenant_release_event;') === '0',
    'Activation event created',
  );
  check(inspect('postgres').digest === source.digest, 'Source baseline changed');
  console.log(
    'S07-10 signed schema-only apply transaction, stale baseline, expiry, receipt and replay PASS',
  );
} finally {
  if (created) ok('postgres', 'DROP DATABASE ' + clone + ';');
}
