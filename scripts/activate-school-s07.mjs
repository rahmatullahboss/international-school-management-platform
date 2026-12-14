#!/usr/bin/env node
// Production tenant activation, separate from schema-only admission.
// Only the trusted release operator supplies current trust anchors. Real
// approvers keep their signing keys and authenticate independently in School.
import { createHash, createPublicKey, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync, realpathSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import process from 'node:process';
import { bytes, cleanHead, productionEnv, execute } from './apply-school-s07.mjs';
import { pinnedBundle } from './release-school-s07.mjs';
import { s07ProposalDigest } from './validate-s07-release-attestation.mjs';
import { prepareS07VerifiedConsumption } from './prepare-s07-verified-consumption.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const project = 'fzwvenbipiaqgexkpuhb';
const receipt = '202612140001_S07-07_verified_review_consumption';
const consumptionSha256 = '860c05feed7f51600570fd0c3d2baef6474dbd6d3e8296096d3a7dd178ebe641';
const sha = (value) => createHash('sha256').update(value).digest('hex');
const hex = (value, n) =>
  typeof value === 'string' && new RegExp('^[a-f0-9]{' + n + '}$').test(value);
const uuid = (value) =>
  typeof value === 'string' &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value);
const exact = (value, names) =>
  value &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.keys(value).length === names.length &&
  names.every((name) => Object.hasOwn(value, name));
function check(ok, reason) {
  if (!ok) throw Error(reason);
}
function parse(value) {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(value));
  } catch {
    throw Error('Invalid activation evidence JSON');
  }
}
function instant(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v)) return NaN;
  const t = Date.parse(v);
  return Number.isFinite(t) && new Date(t).toISOString() === v ? t : NaN;
}
export function activationTrust(trustBytes, tenantId, expectedSha, now) {
  check(
    uuid(tenantId) &&
      hex(expectedSha, 64) &&
      Number.isFinite(now) &&
      trustBytes instanceof Uint8Array &&
      trustBytes.length > 0 &&
      trustBytes.length <= 65536 &&
      sha(trustBytes) === expectedSha,
    'Independent activation trust pin required',
  );
  const trust = parse(trustBytes);
  check(
    exact(trust, ['schemaVersion', 'projectRef', 'tenantId', 'signers']) &&
      trust.schemaVersion === 1 &&
      trust.projectRef === project &&
      trust.tenantId === tenantId &&
      Array.isArray(trust.signers) &&
      trust.signers.length === 2,
    'Invalid activation trust scope',
  );
  const accounts = new Set(),
    keys = new Set();
  return ['operator', 'reviewer'].map((role) => {
    const matching = trust.signers.filter((s) => s?.role === role);
    check(matching.length === 1, 'Independent activation signer roles required');
    const signer = matching[0];
    check(
      exact(signer, ['role', 'accountId', 'publicKeyPem', 'validFrom', 'validUntil']) &&
        uuid(signer.accountId) &&
        typeof signer.publicKeyPem === 'string' &&
        signer.publicKeyPem.length <= 1024 &&
        /^-----BEGIN PUBLIC KEY-----\n[A-Za-z0-9+/=\n]+-----END PUBLIC KEY-----\n?$/.test(
          signer.publicKeyPem,
        ) &&
        instant(signer.validFrom) <= now &&
        now < instant(signer.validUntil),
      'Invalid or expired activation signer',
    );
    const key = createPublicKey(signer.publicKeyPem);
    const fingerprint = sha(key.export({ type: 'spki', format: 'der' }));
    check(
      key.asymmetricKeyType === 'ed25519' &&
        !accounts.has(signer.accountId) &&
        !keys.has(fingerprint),
      'Independent activation signer identities required',
    );
    accounts.add(signer.accountId);
    keys.add(fingerprint);
    return { role, accountId: signer.accountId, validUntil: instant(signer.validUntil) };
  });
}
export const transactionStart = `BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
SET LOCAL idle_in_transaction_session_timeout='30s';
SELECT pg_advisory_xact_lock(72314412);
SELECT (current_setting('server_version_num')::integer BETWEEN 170000 AND 189999
 AND EXISTS(SELECT 1 FROM platform.schema_migration WHERE
 migration_id='${receipt}' AND stream_id='S07-07'
 AND split_part(description,'; ',1)='Schema only'
 AND split_part(description,'; ',2)='bundle='||:'bundle'
 AND split_part(description,'; ',3) ~ '^review=[a-f0-9-]{36}$'
 AND split_part(description,'; ',4) ~ '^evidence=[a-f0-9]{64}$'
 AND split_part(description,'; ',5)='commit='||:'release_commit')
 AND (SELECT count(*) FROM platform.schema_migration WHERE
 (migration_id,stream_id) IN (
 ('202612080001_S07-01_recurring_fee','S07-01'),
 ('202612100001_S07-02_tenant_release_admission','S07-02'),
 ('202612100002_S07-03_atomic_release_guard','S07-03'),
 ('202612100003_S07-04_signed_http_release_status','S07-04'),
 ('202612110001_S07-05_authoritative_academic_term','S07-05')))=5
 AND NOT has_function_privilege('app_runtime','platform.s07_consume_verified_review(uuid,uuid,uuid,uuid,uuid,uuid,text,text,text,text,text,timestamptz,timestamptz)','EXECUTE')
 AND NOT has_function_privilege('app_production_runtime','platform.s07_consume_verified_review(uuid,uuid,uuid,uuid,uuid,uuid,text,text,text,text,text,timestamptz,timestamptz)','EXECUTE')
 AND NOT has_table_privilege('app_runtime','platform.s07_verified_review','SELECT,INSERT,UPDATE,DELETE')
 AND NOT has_table_privilege('app_production_runtime','platform.s07_verified_review','SELECT,INSERT,UPDATE,DELETE')) AS schema_ok
\\gset
\\if :schema_ok
\\else
DO $$ BEGIN RAISE EXCEPTION 'S07_ACTIVATION_SCHEMA_RECEIPT_REQUIRED'; END $$;
\\endif
`;
// Resolve the actual live sessions of the independently pinned signer accounts.
// The canonical resolver locks/revalidates binding/account/membership/role
// state. This lookup rolls back; the consuming SQL revalidates under its locks.
export function activationSessionSql() {
  return (
    transactionStart +
    `
WITH requested(role,account_id,permission_key) AS (VALUES
 ('operator',:'operator'::uuid,'school.s07.release.operate'),
 ('reviewer',:'reviewer'::uuid,'school.s07.release.review')
), candidates AS MATERIALIZED (
 SELECT r.role,r.account_id,r.permission_key,s.session_id,s.expires_at
 FROM requested r JOIN iam.browser_session_registry s ON s.account_id=r.account_id
 WHERE s.tenant_id=:'tenant'::uuid AND s.assurance_level='aal2'
 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
 ORDER BY s.session_id
), eligible AS (
 SELECT c.role,c.account_id,c.session_id,c.expires_at
 FROM candidates c CROSS JOIN LATERAL platform.resolve_operator_domain_command_session(c.session_id) ctx
 WHERE ctx.account_id=c.account_id AND ctx.tenant_id=:'tenant'::uuid
 AND ctx.assurance_level='aal2'
 AND iam.evaluate_browser_permission(c.session_id,c.permission_key)->>'allowed'='true'
)
SELECT jsonb_build_object('sessions',COALESCE(jsonb_agg(jsonb_build_object(
 'role',role,'accountId',account_id,'sessionId',session_id,'expiresAt',expires_at)
 ORDER BY role,session_id),'[]'::jsonb)) FROM eligible;
ROLLBACK;
`
  );
}
export function sessionVariables(tenantId, releaseCommit, signers) {
  check(
    uuid(tenantId) &&
      hex(releaseCommit, 40) &&
      Array.isArray(signers) &&
      signers.length === 2 &&
      signers[0].role === 'operator' &&
      signers[1].role === 'reviewer' &&
      uuid(signers[0].accountId) &&
      uuid(signers[1].accountId) &&
      signers[0].accountId !== signers[1].accountId,
    'Invalid session lookup scope',
  );
  return {
    tenant: tenantId,
    release_commit: releaseCommit,
    bundle: pinnedBundle().bundleSha256,
    operator: signers[0].accountId,
    reviewer: signers[1].accountId,
  };
}
export function selectActivationSessions(rows, signers, now) {
  check(
    Array.isArray(rows) &&
      rows.length === 1 &&
      Array.isArray(rows[0]?.sessions) &&
      rows[0].sessions.length === 2,
    'Exactly one current eligible AAL2 session per approver required',
  );
  const sessions = signers.map((s) => {
    const matching = rows[0].sessions.filter(
      (v) => v?.role === s.role && v.accountId === s.accountId,
    );
    check(
      matching.length === 1 &&
        uuid(matching[0].sessionId) &&
        typeof matching[0].expiresAt === 'string' &&
        Date.parse(matching[0].expiresAt) > now,
      'Current authenticated approver session unavailable',
    );
    return {
      role: s.role,
      accountId: s.accountId,
      sessionId: matching[0].sessionId,
      expiresAt: Date.parse(matching[0].expiresAt),
    };
  });
  check(sessions[0].sessionId !== sessions[1].sessionId, 'Independent active sessions required');
  return {
    sessions: sessions.map(({ role, accountId, sessionId }) => ({ role, accountId, sessionId })),
    expiresAt: Math.min(...sessions.map((s) => s.expiresAt), ...signers.map((s) => s.validUntil)),
  };
}
export function activationSql() {
  const call =
    'platform.s07_consume_verified_review(' +
    Array.from({ length: 13 }, (_, i) => ":'p" + i + "'").join(',') +
    ')';
  return (
    transactionStart +
    `
WITH consumed AS MATERIALIZED (SELECT ${call} AS result)
SELECT result::text AS result,(result->>'ok'='true' AND result->>'reviewId'=:'p0') AS accepted FROM consumed
\\gset
\\if :accepted
SELECT platform.s07_tenant_release_admitted(:'p1'::uuid) AS admitted
\\gset
\\if :admitted
COMMIT;
SELECT :'result'::jsonb;
\\else
DO $$ BEGIN RAISE EXCEPTION 'S07_ACTIVATION_POSTFLIGHT_FAILED'; END $$;
\\endif
\\else
ROLLBACK;
SELECT :'result'::jsonb;
\\endif
`
  );
}
export function activationVariables(packet) {
  check(
    packet?.status === 'VERIFIED_CONSUMPTION_ARGUMENTS' &&
      packet.productionAuthorized === false &&
      packet.applied === false &&
      Array.isArray(packet.args) &&
      packet.args.length === 13 &&
      packet.args.every((v) => typeof v === 'string') &&
      uuid(packet.args[0]) &&
      uuid(packet.args[1]) &&
      hex(packet.args[6], 40),
    'Verified activation arguments required',
  );
  return {
    bundle: pinnedBundle().bundleSha256,
    release_commit: packet.args[6],
    ...Object.fromEntries(packet.args.map((v, i) => ['p' + i, v])),
  };
}
function writePreparation(directory, review, evidenceBytes) {
  // Approval artifacts must not enter the source checkout. The caller uses
  // a new local protected directory; never overwrite a prior review.
  const output = path.resolve(directory);
  const parent = realpathSync(path.dirname(output));
  const destination = path.join(parent, path.basename(output));
  const base = realpathSync(root);
  check(
    destination !== base && !destination.startsWith(base + path.sep),
    'Approval artifacts must be outside source checkout',
  );
  mkdirSync(destination, { mode: 0o700 });
  writeFileSync(path.join(destination, 'evidence.json'), evidenceBytes, {
    mode: 0o600,
    flag: 'wx',
  });
  writeFileSync(path.join(destination, 'review.json'), JSON.stringify(review, null, 2) + '\n', {
    mode: 0o600,
    flag: 'wx',
  });
}
function main(args) {
  if (args.length === 0 || (args.length === 1 && args[0] === '--plan')) {
    console.log(
      JSON.stringify({
        projectRef: project,
        mode: 'tenant-activation-controller',
        productionAuthorized: false,
        applied: false,
      }),
    );
    return;
  }
  check(
    (args.length === 3 && args[0] === '--prepare') ||
      (args.length === 4 && args[0] === '--activate'),
    'Use --plan, --prepare TRUST NEW_PRIVATE_DIRECTORY, or --activate REVIEW TRUST EVIDENCE',
  );
  const releaseCommit = cleanHead();
  const tenantId = process.env.SCHOOL_S07_TENANT_ID;
  const trustSha256 = process.env.SCHOOL_S07_ACTIVATION_TRUST_SHA256;
  if (args[0] === '--activate')
    check(
      process.env.SCHOOL_S07_ACTIVATION_WRITE === 'AUTHORIZED',
      'Explicit tenant activation authorization required',
    );
  const trustBytes = bytes(args[args[0] === '--prepare' ? 1 : 2]);
  const signers = activationTrust(trustBytes, tenantId, trustSha256, Date.now());
  const env = productionEnv();
  const current = selectActivationSessions(
    execute(env, activationSessionSql(), sessionVariables(tenantId, releaseCommit, signers)),
    signers,
    Date.now(),
  );
  const proposalSha256 = s07ProposalDigest().proposalSha256;
  if (args[0] === '--prepare') {
    const now = Date.now(),
      expires = Math.min(now + 900000, current.expiresAt);
    check(expires > now, 'Approver sessions expired');
    const reviewId = randomUUID();
    const evidenceBytes = Buffer.from(
      JSON.stringify({
        schemaVersion: 1,
        purpose: 'school-s07-consumption-evidence-v1',
        projectRef: project,
        tenantId,
        releaseCommit,
        reviewId,
        consumptionSha256,
        sessions: current.sessions,
      }),
    );
    const review = {
      schemaVersion: 1,
      purpose: 'school-s07-recurring-fee-release-review-v1',
      projectRef: project,
      tenantId,
      releaseCommit,
      proposalSha256,
      evidenceSha256: sha(evidenceBytes),
      trustSha256,
      reviewId,
      issuedAt: new Date(now).toISOString(),
      expiresAt: new Date(expires).toISOString(),
      decision: 'allow',
      approvals: signers.map((s) => ({ role: s.role, accountId: s.accountId, signature: '' })),
    };
    writePreparation(args[2], review, evidenceBytes);
    console.log(
      JSON.stringify({
        status: 'UNSIGNED_REVIEW_PREPARED',
        reviewId,
        evidenceSha256: review.evidenceSha256,
        productionAuthorized: false,
        applied: false,
      }),
    );
    return;
  }
  const evidenceSha256 = process.env.SCHOOL_S07_ACTIVATION_EVIDENCE_SHA256;
  check(hex(evidenceSha256, 64), 'Independent activation evidence pin required');
  const packet = prepareS07VerifiedConsumption(bytes(args[1]), trustBytes, bytes(args[3]), {
    tenantId,
    releaseCommit,
    proposalSha256,
    evidenceSha256,
    trustSha256,
    nowMs: Date.now(),
    sessions: current.sessions,
  });
  const rows = execute(env, activationSql(), activationVariables(packet));
  check(
    rows.length === 1 && rows[0].ok === true && rows[0].reviewId === packet.args[0],
    'Activation denied or result uncertain; reconcile immutable review before any retry',
  );
  console.log(
    JSON.stringify({
      status: 'TENANT_REVIEW_CONSUMED',
      reviewId: rows[0].reviewId,
      applied: true,
      apiWebDeployed: false,
      liveUatVerified: false,
    }),
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(
      'S07 tenant activation stopped: ' +
        (error instanceof Error ? error.message : 'Unknown error'),
    );
    process.exitCode = 1;
  }
}
