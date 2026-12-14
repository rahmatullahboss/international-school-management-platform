#!/usr/bin/env node
// Disposable-only signed packet -> private PostgreSQL consumption QA.
// The fixture keys and session IDs are synthetic, not real MFA or trust custody.
import { createHash, generateKeyPairSync, sign, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import process from 'node:process';
import console from 'node:console';
import {
  s07AttestationBytes,
  s07ProposalDigest,
} from '../../scripts/validate-s07-release-attestation.mjs';
import { prepareS07VerifiedConsumption } from '../../scripts/prepare-s07-verified-consumption.mjs';
import {
  activationSessionSql,
  sessionVariables,
  selectActivationSessions,
  activationSql,
  activationVariables,
} from '../../scripts/activate-school-s07.mjs';

import {
  statusSql,
  reconciliationSql,
  reconciliationVariables,
  denialApprovalBytes,
  validateDenial,
  denialSql,
} from '../../scripts/operate-school-s07.mjs';

const tenant = 'a1700000-0000-4000-8000-000000000001';
const project = 'fzwvenbipiaqgexkpuhb';
const sessions = [
  {
    role: 'operator',
    accountId: 'a1700000-0000-4000-8000-000000000004',
    sessionId: 'a1700000-0000-4000-8000-000000000022',
  },
  {
    role: 'reviewer',
    accountId: 'a1700000-0000-4000-8000-000000000014',
    sessionId: 'a1700000-0000-4000-8000-000000000024',
  },
];
/** @param {unknown} ok @param {string} reason */
function check(ok, reason) {
  if (!ok) throw Error(reason);
}
check(
  /^school-v1-pg18-[A-Za-z0-9]+$/.test(process.env.SCHOOL_V1_PG_CONTAINER ?? '') &&
    process.env.SCHOOL_S07_SIGNED_REVIEW_QA === '1' &&
    process.env.PGDATABASE === 'postgres' &&
    !process.env.PGHOST &&
    !process.env.PGHOSTADDR &&
    !process.env.PGSERVICE,
  'Disposable isolated S07 harness required',
);

const docker = spawnSync(
  'docker',
  ['inspect', '--format', '{{.HostConfig.NetworkMode}}', process.env.SCHOOL_V1_PG_CONTAINER],
  { encoding: 'utf8', timeout: 5000 },
);
check(docker.status === 0 && docker.stdout.trim() === 'none', 'Network isolation required');
/** @param {Uint8Array} bytes */
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
/** @param {unknown} value */
const encode = (value) => new TextEncoder().encode(JSON.stringify(value));
const git = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', timeout: 5000 });
check(
  git.status === 0 && /^[a-f0-9]{40}$/.test(git.stdout.trim()),
  'Candidate Git identity required',
);
const releaseCommit = git.stdout.trim();
const keys = [generateKeyPairSync('ed25519'), generateKeyPairSync('ed25519')];
/** @param {{role:string,accountId:string,sessionId:string}[]} [currentSessions] */
function preparePacket(currentSessions = sessions) {
  const now = Date.now();
  const review = {
    schemaVersion: 1,
    purpose: 'school-s07-recurring-fee-release-review-v1',
    projectRef: project,
    tenantId: tenant,
    releaseCommit,
    proposalSha256: s07ProposalDigest().proposalSha256,
    evidenceSha256: '',
    trustSha256: '',
    reviewId: randomUUID(),
    issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 300000).toISOString(),
    decision: 'allow',
    approvals: sessions.map((s) => ({ role: s.role, accountId: s.accountId, signature: '' })),
  };
  const evidenceBytes = encode({
    schemaVersion: 1,
    purpose: 'school-s07-consumption-evidence-v1',
    projectRef: project,
    tenantId: tenant,
    releaseCommit,
    reviewId: review.reviewId,
    consumptionSha256: '860c05feed7f51600570fd0c3d2baef6474dbd6d3e8296096d3a7dd178ebe641',
    sessions: currentSessions,
  });
  const trustBytes = encode({
    schemaVersion: 1,
    projectRef: project,
    tenantId: tenant,
    signers: sessions.map((s, i) => ({
      role: s.role,
      accountId: s.accountId,
      publicKeyPem: keys[i].publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      validFrom: new Date(now - 60000).toISOString(),
      validUntil: new Date(now + 600000).toISOString(),
    })),
  });
  review.evidenceSha256 = sha(evidenceBytes);
  review.trustSha256 = sha(trustBytes);
  const expected = {
    tenantId: tenant,
    releaseCommit,
    proposalSha256: review.proposalSha256,
    evidenceSha256: review.evidenceSha256,
    trustSha256: review.trustSha256,
    nowMs: now,
    sessions: currentSessions.map((s) => ({ ...s })),
  };
  for (const [i, a] of review.approvals.entries()) {
    a.signature = sign(
      null,
      s07AttestationBytes(review, a.role, a.accountId),
      keys[i].privateKey,
    ).toString('base64');
  }
  return prepareS07VerifiedConsumption(encode(review), trustBytes, evidenceBytes, expected);
}
const consumeSql =
  'SELECT platform.s07_consume_verified_review(' +
  Array.from({ length: 13 }, (_, i) => ":'p" + i + "'").join(',') +
  ');';
// Values are supplied using psql literal substitution, never interpolated
// into SQL. All writes run in rollback-only disposable transactions.
/** @param {readonly unknown[]} args @param {string} input @returns {unknown[]} */
function db(args, input) {
  const values = args.map((arg) => {
    if (typeof arg !== 'string') throw Error('Expected verified SQL argument string');
    return arg;
  });
  const command = [
    '-X',
    '-qAt',
    '-v',
    'ON_ERROR_STOP=1',
    ...values.flatMap((arg, i) => ['-v', 'p' + i + '=' + arg]),
    '-f',
    '-',
  ];
  const result = spawnSync('psql', command, {
    input,
    encoding: 'utf8',
    timeout: 20000,
    maxBuffer: 65536,
  });
  check(
    result.status === 0,
    'Disposable signed consumption SQL failed: ' + result.stderr?.slice(-300),
  );
  return result.stdout
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      /** @type {unknown} */
      const value = JSON.parse(line);
      return value;
    });
}
/** @param {unknown} value @returns {Record<string, unknown>} */
function record(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw Error('Expected database result object');
  return /** @type {Record<string, unknown>} */ (value);
}
const before = db(
  [],
  "SELECT jsonb_build_object('count',count(*),'admitted',platform.s07_tenant_release_admitted('" +
    tenant +
    "')) FROM platform.s07_verified_review WHERE tenant_id='" +
    tenant +
    "';",
);
check(
  before.length === 1 && record(before[0]).count === 2 && record(before[0]).admitted === false,
  'Committed fixture required',
);
const packet = preparePacket();
const positive = db(packet.args, 'BEGIN;\n' + consumeSql + '\n' + consumeSql + '\nROLLBACK;');
check(
  positive.length === 2 &&
    record(positive[0]).ok === true &&
    record(positive[0]).reviewId === packet.args[0] &&
    record(positive[1]).reason === 'review-consumed',
  'Verified signature consumption or replay failed',
);
const revoked = preparePacket();
const negative = db(
  revoked.args,
  "BEGIN;\nSELECT to_jsonb(iam.revoke_browser_session(:'p5'::uuid,'s07-bridge-synthetic-revocation'));\n" +
    consumeSql +
    '\nROLLBACK;',
);
check(
  negative.length === 2 &&
    negative[0] === true &&
    record(negative[1]).reason === 'permission-denied',
  'Revoked signed session was not rejected',
);
// Test the production controller's actual SQL against a committed disposable
// clone, not against the baseline database used by other recovery gates.
if (process.env.SCHOOL_S07_ATOMIC_MIGRATION_QA === '1') {
  const clone = 's07_activation_controller_qa';
  /** @param {string} database @param {string} sql @param {Record<string,unknown>} [vars] */
  function named(database, sql, vars = {}) {
    const params = Object.entries(vars).flatMap(([key, value]) => {
      if (typeof value !== 'string') throw Error('Invalid SQL variable');
      return ['-v', key + '=' + value];
    });
    return spawnSync(
      'docker',
      [
        'exec',
        '-i',
        process.env.SCHOOL_V1_PG_CONTAINER ?? '',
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
      { input: sql, encoding: 'utf8', timeout: 30000, maxBuffer: 65536 },
    );
  }
  /** @param {string} database @param {string} sql @param {Record<string,unknown>} [vars] */
  function checked(database, sql, vars = {}) {
    const r = named(database, sql, vars);
    check(r.status === 0, 'Activation controller QA failed: ' + String(r.stderr).slice(-600));
    return r.stdout.trim();
  }
  /** @param {string} sql @param {Record<string,unknown>} vars @returns {unknown[]} */
  function jsonRows(sql, vars) {
    return checked(clone, sql, vars)
      .split('\n')
      .filter((v) => v.startsWith('{'))
      .map((v) => {
        /** @type {unknown} */
        const row = JSON.parse(v);
        return row;
      });
  }
  checked('postgres', 'CREATE DATABASE ' + clone + ' TEMPLATE postgres;');
  try {
    const signers = sessions.map(({ role, accountId }) => ({
      role,
      accountId,
      validUntil: Date.now() + 300000,
    }));
    const vars = sessionVariables(tenant, releaseCommit, signers);
    const missing = named(clone, activationSessionSql(), vars);
    check(
      missing.status !== 0 && missing.stderr.includes('S07_ACTIVATION_SCHEMA_RECEIPT_REQUIRED'),
      'Missing schema receipt was accepted',
    );
    // Only this disposable clone receives synthetic evidence; the preceding
    // S07-10 test separately exercised the real signed schema receipt insert.
    checked(
      clone,
      `INSERT INTO platform.schema_migration(migration_id,stream_id,description)
      VALUES('202612140001_S07-07_verified_review_consumption','S07-07',
      'Schema only; bundle='||:'bundle'||'; review=a1700000-0000-4000-8000-000000000099; evidence='||
      repeat('a',64)||'; commit='||:'release_commit');`,
      vars,
    );
    const selected = selectActivationSessions(
      jsonRows(activationSessionSql(), vars),
      signers,
      Date.now(),
    );
    check(
      JSON.stringify(selected.sessions) === JSON.stringify(sessions),
      'Actual DB session resolution mismatch',
    );
    // The resolved context above exactly equals these typed fixture sessions.
    const verified = preparePacket(sessions);
    const activated = jsonRows(activationSql(), activationVariables(verified));
    check(
      activated.length === 1 &&
        record(activated[0]).ok === true &&
        record(activated[0]).reviewId === verified.args[0],
      'Activation transaction did not commit',
    );
    const replay = jsonRows(activationSql(), activationVariables(verified));
    check(
      replay.length === 1 && record(replay[0]).reason === 'review-consumed',
      'Committed activation replay accepted',
    );
    check(
      checked(clone, "SELECT platform.s07_tenant_release_admitted('" + tenant + "');") === 't',
      'Tenant not admitted by committed signed activation',
    );
    const state = jsonRows(statusSql(), {});
    check(
      state.length === 1 &&
        record(state[0]).reviewLedgerPresent === true &&
        typeof record(state[0]).schemaReceipt === 'string',
      'Schema receipt reconciliation failed',
    );
    const reviewId = String(verified.args[0]);
    const lookup = reconciliationVariables(tenant, reviewId);
    const beforeDeny = jsonRows(reconciliationSql(), lookup);
    check(
      beforeDeny.length === 1 &&
        record(beforeDeny[0]).assessment === 'ALLOW_RECORDED' &&
        record(beforeDeny[0]).currentlyAdmitted === true,
      'Allow receipt reconciliation failed',
    );
    const now = Date.now();
    const trustBytes = encode({
      schemaVersion: 1,
      projectRef: project,
      tenantId: tenant,
      signers: sessions.map((s, i) => ({
        role: s.role,
        accountId: s.accountId,
        publicKeyPem: keys[i].publicKey.export({ type: 'spki', format: 'pem' }).toString(),
        validFrom: new Date(now - 60000).toISOString(),
        validUntil: new Date(now + 600000).toISOString(),
      })),
    });
    const denial = {
      schemaVersion: 1,
      purpose: 'school-s07-denial-only-v1',
      projectRef: project,
      tenantId: tenant,
      releaseCommit,
      bundleSha256: vars.bundle,
      trustSha256: sha(trustBytes),
      reviewId: randomUUID(),
      issuedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 120000).toISOString(),
      previousEventToken: 's07-review:' + reviewId,
      reason: 'Synthetic incident containment',
      operatorSessionId: sessions[0].sessionId,
      reviewerSessionId: sessions[1].sessionId,
      decision: 'deny',
      approvals: sessions.map((s) => ({ role: s.role, accountId: s.accountId, signature: '' })),
    };
    for (const [i, a] of denial.approvals.entries())
      a.signature = sign(
        null,
        denialApprovalBytes(denial, a.role, a.accountId),
        keys[i].privateKey,
      ).toString('base64');
    const denyVars = validateDenial(encode(denial), trustBytes, {
      tenantId: tenant,
      releaseCommit,
      trustSha256: sha(trustBytes),
      nowMs: now,
      sessions,
    });
    const stale = named(clone, denialSql(), {
      ...denyVars,
      previous_event: 's07-review:wrong-event',
    });
    check(
      stale.status !== 0 && String(stale.stderr).includes('S07_DENIAL_STALE_OR_REPLAY'),
      'Stale denial accepted',
    );
    const denied = jsonRows(denialSql(), denyVars);
    check(
      denied.length === 1 && record(denied[0]).status === 'DENIAL_RECORDED',
      'Denial did not commit',
    );
    const replayDeny = named(clone, denialSql(), denyVars);
    check(
      replayDeny.status !== 0 && String(replayDeny.stderr).includes('S07_DENIAL_STALE_OR_REPLAY'),
      'Denial replay accepted',
    );
    const afterDeny = jsonRows(reconciliationSql(), lookup);
    check(
      record(afterDeny[0]).assessment === 'ALLOW_RECORDED' &&
        record(afterDeny[0]).currentlyAdmitted === false,
      'Reconciliation misreports superseded allow as active',
    );
    const denyReceipt = jsonRows(
      reconciliationSql(),
      reconciliationVariables(tenant, denial.reviewId),
    );
    check(
      record(denyReceipt[0]).assessment === 'DENY_RECORDED' &&
        record(denyReceipt[0]).currentlyAdmitted === false,
      'Denial receipt reconciliation failed',
    );
    console.log(
      'S07-11 committed denial, stale and duplicate rejection, allow/deny reconciliation PASS',
    );
    checked(
      clone,
      "SELECT iam.revoke_browser_session('" +
        sessions[1].sessionId +
        "','s07-10-controller-test');",
    );
    const revokedRows = jsonRows(activationSessionSql(), vars);
    let refused = false;
    try {
      selectActivationSessions(revokedRows, signers, Date.now());
    } catch {
      refused = true;
    }
    check(refused, 'Revoked approver session remained eligible');
    console.log(
      'S07-10 actual registry session discovery, receipt guard, signed activation commit, replay and revoked-session rejection PASS',
    );
  } finally {
    checked('postgres', 'DROP DATABASE ' + clone + ';');
  }
}
const after = db(
  [],
  "SELECT jsonb_build_object('count',count(*),'admitted',platform.s07_tenant_release_admitted('" +
    tenant +
    "')) FROM platform.s07_verified_review WHERE tenant_id='" +
    tenant +
    "';",
);
check(
  JSON.stringify(before) === JSON.stringify(after),
  'Rollback did not preserve committed evidence',
);
console.log(
  'S07-08 real Ed25519 signatures, exact evidence/session binding, PostgreSQL consumption, replay and revoked session rollback PASS',
);
