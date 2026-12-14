#!/usr/bin/env node
// Schema-only production controller. Recurring billing activation is a separate
// decision. Trust pins must be supplied independently by the release operator.
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import process from 'node:process';
import { pinnedBundle, baseline, postflight } from './release-school-s07.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const project = 'fzwvenbipiaqgexkpuhb';
const purpose = 'school-s07-schema-only-release-v1';
const receipt = '202612140001_S07-07_verified_review_consumption';
const historyPin = 'ba5ca009161cc8339adb4bf0f917719c26e2df968a979468dbeb8d98e388b130';
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const hex = (v, n) => typeof v === 'string' && new RegExp('^[a-f0-9]{' + n + '}$').test(v);
const uuid = (v) =>
  typeof v === 'string' &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const exact = (v, keys) =>
  v &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  Object.keys(v).length === keys.length &&
  keys.every((k) => Object.hasOwn(v, k));
function check(ok, reason) {
  if (!ok) throw Error(reason);
}
const instant = (v) => {
  if (typeof v !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v)) return NaN;
  const t = Date.parse(v);
  return Number.isFinite(t) && new Date(t).toISOString() === v ? t : NaN;
};
export function bytes(file, max = 65536) {
  const st = statSync(file);
  check(st.isFile() && st.size > 0 && st.size <= max, 'Invalid evidence file');
  const data = readFileSync(file);
  check(data.length > 0 && data.length <= max, 'Evidence size changed');
  return data;
}
function parse(data) {
  check(
    data instanceof Uint8Array && data.length > 0 && data.length <= 65536,
    'Invalid JSON evidence',
  );
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
}
export function schemaApprovalBytes(review, role, accountId) {
  return new TextEncoder().encode(
    JSON.stringify([
      purpose,
      project,
      review.releaseCommit,
      review.bundleSha256,
      review.baselineSha256,
      review.recoveryEvidenceSha256,
      review.trustSha256,
      review.reviewId,
      review.issuedAt,
      review.expiresAt,
      'schema-only',
      role,
      accountId,
    ]),
  );
}
export function validateSchemaApproval(reviewBytes, trustBytes, recoveryBytes, expected) {
  const review = parse(reviewBytes);
  const trust = parse(trustBytes);
  check(
    expected &&
      hex(expected.releaseCommit, 40) &&
      hex(expected.bundleSha256, 64) &&
      hex(expected.baselineSha256, 64) &&
      hex(expected.trustSha256, 64) &&
      Number.isFinite(expected.nowMs),
    'Independent approval pins required',
  );
  check(sha(trustBytes) === expected.trustSha256, 'Trust registry pin mismatch');
  check(
    exact(trust, ['schemaVersion', 'purpose', 'projectRef', 'signers']) &&
      trust.schemaVersion === 1 &&
      trust.purpose === purpose &&
      trust.projectRef === project &&
      Array.isArray(trust.signers) &&
      trust.signers.length === 2,
    'Invalid schema trust registry',
  );
  check(
    exact(review, [
      'schemaVersion',
      'purpose',
      'projectRef',
      'releaseCommit',
      'bundleSha256',
      'baselineSha256',
      'recoveryEvidenceSha256',
      'trustSha256',
      'reviewId',
      'issuedAt',
      'expiresAt',
      'decision',
      'approvals',
    ]) &&
      review.schemaVersion === 1 &&
      review.purpose === purpose &&
      review.projectRef === project &&
      review.releaseCommit === expected.releaseCommit &&
      review.bundleSha256 === expected.bundleSha256 &&
      review.baselineSha256 === expected.baselineSha256 &&
      review.trustSha256 === expected.trustSha256 &&
      uuid(review.reviewId) &&
      review.decision === 'schema-only' &&
      Array.isArray(review.approvals) &&
      review.approvals.length === 2,
    'Schema approval scope mismatch',
  );
  check(
    recoveryBytes instanceof Uint8Array &&
      recoveryBytes.length > 0 &&
      recoveryBytes.length <= 1048576 &&
      sha(recoveryBytes) === review.recoveryEvidenceSha256,
    'Recovery evidence digest mismatch',
  );
  const issued = instant(review.issuedAt),
    expires = instant(review.expiresAt);
  check(
    issued <= expected.nowMs && expected.nowMs < expires && expires - issued <= 86400000,
    'Schema approval expired or invalid',
  );
  const accounts = new Set(),
    keys = new Set();
  for (const role of ['operator', 'reviewer']) {
    const s = trust.signers.filter((v) => v?.role === role);
    const a = review.approvals.filter((v) => v?.role === role);
    check(s.length === 1 && a.length === 1, 'Independent schema signers required');
    const signer = s[0],
      approval = a[0];
    check(
      exact(signer, ['role', 'accountId', 'publicKeyPem', 'validFrom', 'validUntil']) &&
        uuid(signer.accountId) &&
        typeof signer.publicKeyPem === 'string' &&
        signer.publicKeyPem.length <= 1024 &&
        /^-----BEGIN PUBLIC KEY-----\n[A-Za-z0-9+/=\n]+-----END PUBLIC KEY-----\n?$/.test(
          signer.publicKeyPem,
        ) &&
        exact(approval, ['role', 'accountId', 'signature']) &&
        approval.accountId === signer.accountId &&
        typeof approval.signature === 'string' &&
        /^[A-Za-z0-9+/]{86}==$/.test(approval.signature) &&
        instant(signer.validFrom) <= issued &&
        expires <= instant(signer.validUntil),
      'Invalid schema signer',
    );
    const key = createPublicKey(signer.publicKeyPem);
    const keyId = sha(key.export({ type: 'spki', format: 'der' }));
    check(
      key.asymmetricKeyType === 'ed25519' && !accounts.has(signer.accountId) && !keys.has(keyId),
      'Schema signer independence required',
    );
    const sig = Buffer.from(approval.signature, 'base64');
    check(
      sig.length === 64 &&
        sig.toString('base64') === approval.signature &&
        verify(null, schemaApprovalBytes(review, role, signer.accountId), key, sig),
      'Schema signature invalid',
    );
    accounts.add(signer.accountId);
    keys.add(keyId);
  }
  return Object.freeze({
    reviewId: review.reviewId,
    reviewSha256: sha(reviewBytes),
    releaseCommit: review.releaseCommit,
    bundleSha256: review.bundleSha256,
    baselineSha256: review.baselineSha256,
    expiresAt: review.expiresAt,
  });
}

// Exact read-only history query reused inside the write transaction. Its
// bytes are pinned; no arbitrary external SQL is accepted.
export function snapshotQuery() {
  const data = readFileSync(
    path.join(root, 'infra/database/verification/s07-history-readonly-admission.sql'),
  );
  check(sha(data) === historyPin, 'History query source drift');
  const body = data.toString('utf8');
  const query = body.slice(body.indexOf('WITH catalog AS ('), body.lastIndexOf(';\nCOMMIT;'));
  check(
    query.startsWith('WITH catalog AS (') && query.endsWith('FROM scanned'),
    'History query shape drift',
  );
  return `WITH history AS (${query}), snapshot AS (
 SELECT jsonb_build_object(
 'serverVersion',current_setting('server_version_num')::integer,
 'ledgerCount',(SELECT count(*) FROM platform.schema_migration),
 'ledgerSha256',(SELECT encode(sha256(convert_to(COALESCE(string_agg(migration_id||':'||stream_id,'|' ORDER BY migration_id),''),'UTF8')),'hex') FROM platform.schema_migration),
 'writerSha256',encode(sha256(convert_to(pg_get_functiondef('platform.basic_fee_demands(uuid,text,jsonb,text)'::regprocedure),'UTF8')),'hex'),
 'signedRuntimeCount',(SELECT count(*) FROM pg_proc f JOIN pg_namespace n ON n.oid=f.pronamespace WHERE f.prosecdef AND n.nspname NOT IN ('pg_catalog','information_schema','pg_toast','public') AND has_function_privilege('app_production_runtime',f.oid,'EXECUTE')),
 'history',to_jsonb(history)) AS state FROM history
 ) SELECT state,encode(sha256(convert_to(state::text,'UTF8')),'hex') AS baseline_sha256 FROM snapshot`;
}
export const financeSql = `
SELECT encode(sha256(convert_to(COALESCE(string_agg(v,'|' ORDER BY v),''),'UTF8')),'hex') AS finance_sha256
FROM (
 SELECT 'invoice:'||to_jsonb(t)::text AS v FROM billing.invoice t
 UNION ALL SELECT 'line:'||(to_jsonb(t)-'basic_service_starts_on'-'basic_service_ends_on')::text FROM billing.invoice_line t
 UNION ALL SELECT 'journal:'||to_jsonb(t)::text FROM ledger.journal_entry t
 UNION ALL SELECT 'journal-line:'||to_jsonb(t)::text FROM ledger.journal_line t
 UNION ALL SELECT 'payment:'||to_jsonb(t)::text FROM billing.payment_record t
 UNION ALL SELECT 'allocation:'||to_jsonb(t)::text FROM billing.payment_allocation t
) x`;
export function inspectionSql() {
  return (
    "BEGIN READ ONLY; SET LOCAL statement_timeout='15s'; SET LOCAL lock_timeout='2s';\n" +
    "SELECT jsonb_build_object('state',state,'baselineSha256',baseline_sha256) FROM (" +
    snapshotQuery() +
    ') q; COMMIT;'
  );
}
export function schemaApplySql(approval) {
  const bundle = pinnedBundle();
  check(
    approval &&
      uuid(approval.reviewId) &&
      hex(approval.reviewSha256, 64) &&
      hex(approval.releaseCommit, 40) &&
      approval.bundleSha256 === bundle.bundleSha256 &&
      hex(approval.baselineSha256, 64) &&
      Number.isFinite(instant(approval.expiresAt)),
    'Invalid verified schema approval arguments',
  );
  // Literal substitution variables supplied by the controller; no review
  // values or credentials are interpolated into SQL text.
  return `BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
SET LOCAL idle_in_transaction_session_timeout='30s';
SELECT pg_advisory_xact_lock(72314412);
LOCK TABLE platform.schema_migration,billing.billing_account,billing.fee_schedule,
 billing.fee_assignment,billing.invoice,billing.invoice_line,billing.payment_record,
 billing.payment_allocation,ledger.journal_entry,ledger.journal_line IN SHARE ROW EXCLUSIVE MODE;
${baseline}
SELECT (baseline_sha256=:'baseline' AND state->'history'->>'status'='BASELINE_REVIEWABLE_NOT_AUTHORIZED'
 AND clock_timestamp()<:'expires'::timestamptz) AS approved FROM (${snapshotQuery()}) q
\\gset
\\if :approved
\\else
DO $$ BEGIN RAISE EXCEPTION 'S07_APPROVED_BASELINE_MISMATCH'; END $$;
\\endif
${financeSql}
\\gset before_
${bundle.sql}
${postflight}
SELECT (finance_sha256=:'before_finance_sha256' AND clock_timestamp()<:'expires'::timestamptz) AS unchanged FROM (${financeSql}) f
\\gset
\\if :unchanged
\\else
DO $$ BEGIN RAISE EXCEPTION 'S07_FINANCIAL_PARITY_OR_APPROVAL_EXPIRED'; END $$;
\\endif
INSERT INTO platform.schema_migration(migration_id,stream_id,description)
 VALUES('${receipt}','S07-07','Schema only; bundle='||:'bundle'||'; review='||:'review_id'||'; evidence='||:'review_sha'||'; commit='||:'release_commit');
COMMIT;
SELECT jsonb_build_object('status','SCHEMA_ONLY_APPLIED','receipt','${receipt}',
 'activationAuthorized',false,'releaseEvents',(SELECT count(*) FROM platform.s07_tenant_release_event));
`;
}
export function schemaApplyVariables(approval) {
  return {
    baseline: approval.baselineSha256,
    expires: approval.expiresAt,
    bundle: approval.bundleSha256,
    review_id: approval.reviewId,
    review_sha: approval.reviewSha256,
    release_commit: approval.releaseCommit,
  };
}
export function cleanHead() {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const head = git('rev-parse', 'HEAD');
  check(
    hex(head, 40) && git('status', '--porcelain=v1', '--untracked-files=all') === '',
    'Clean exact checkout required',
  );
  return head;
}
export function productionEnv() {
  const uri = process.env.SCHOOL_PRODUCTION_DATABASE_URL;
  check(uri && !process.env.DATABASE_URL, 'Explicit School production URI required');
  check(
    !Object.keys(process.env).some((key) => key.startsWith('PG') && process.env[key]),
    'Ambient PostgreSQL environment is not permitted',
  );
  check(
    !process.env.SCHOOL_REVIEWED_RELEASE_RUNNER_QA && !process.env.SCHOOL_V1_PG_CONTAINER,
    'Production mode cannot use QA target',
  );
  const target = spawnSync(
    process.execPath,
    [path.join(root, 'scripts/release-school-s05-s06.mjs'), '--verify-target'],
    { cwd: root, encoding: 'utf8', timeout: 12000, maxBuffer: 131072 },
  );
  check(target.status === 0, 'School target/TLS validation failed');
  const identity = JSON.parse(target.stdout);
  check(
    identity.targetType === 'school-production-project' &&
      identity.projectRef === project &&
      identity.tls === 'verify-full',
    'Production target identity mismatch',
  );
  const env = { ...process.env, PGDATABASE: uri, PGCONNECT_TIMEOUT: '10' };
  delete env.SCHOOL_PRODUCTION_DATABASE_URL;
  return env;
}
export function execute(env, sql, vars = {}) {
  const r = spawnSync(
    'psql',
    [
      '-X',
      '-qAt',
      '-v',
      'ON_ERROR_STOP=1',
      ...Object.entries(vars).flatMap(([k, v]) => ['-v', k + '=' + v]),
      '-f',
      '-',
    ],
    { cwd: root, env, input: sql, encoding: 'utf8', timeout: 90000, maxBuffer: 1048576 },
  );
  check(
    r.status === 0,
    'Database operation did not complete; reconcile receipt before any retry. Output suppressed.',
  );
  return r.stdout
    .trim()
    .split('\n')
    .filter((s) => s.startsWith('{'))
    .map((s) => JSON.parse(s));
}
function main(args) {
  const bundle = pinnedBundle();
  if (args.length === 0 || (args.length === 1 && args[0] === '--plan')) {
    console.log(
      JSON.stringify({
        projectRef: project,
        purpose,
        bundleSha256: bundle.bundleSha256,
        productionAuthorized: false,
        activationAuthorized: false,
        applied: false,
      }),
    );
    return;
  }
  check(
    (args.length === 1 && args[0] === '--inspect') || (args.length === 4 && args[0] === '--apply'),
    'Use --plan, --inspect or --apply REVIEW TRUST RECOVERY',
  );
  const head = cleanHead();
  if (args[0] === '--inspect') {
    const rows = execute(productionEnv(), inspectionSql());
    check(rows.length === 1 && hex(rows[0].baselineSha256, 64), 'Unexpected inspection result');
    console.log(
      JSON.stringify({
        ...rows[0],
        releaseCommit: head,
        bundleSha256: bundle.bundleSha256,
        productionAuthorized: false,
        activationAuthorized: false,
        applied: false,
      }),
    );
    return;
  }
  check(
    process.env.SCHOOL_S07_SCHEMA_WRITE === 'AUTHORIZED',
    'Explicit schema write authorization required',
  );
  const review = bytes(args[1]),
    trust = bytes(args[2]),
    recovery = bytes(args[3], 1048576);
  const approval = validateSchemaApproval(review, trust, recovery, {
    releaseCommit: head,
    bundleSha256: bundle.bundleSha256,
    baselineSha256: process.env.SCHOOL_S07_BASELINE_SHA256,
    trustSha256: process.env.SCHOOL_S07_SCHEMA_TRUST_SHA256,
    nowMs: Date.now(),
  });
  const env = productionEnv();
  const rows = execute(env, schemaApplySql(approval), schemaApplyVariables(approval));
  check(
    rows.length === 1 &&
      rows[0].status === 'SCHEMA_ONLY_APPLIED' &&
      rows[0].receipt === receipt &&
      rows[0].activationAuthorized === false &&
      rows[0].releaseEvents === 0,
    'Schema apply result uncertain; reconcile receipt before any retry',
  );
  console.log(JSON.stringify(rows[0]));
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(
      'S07 schema controller blocked: ' +
        (error instanceof Error ? error.message : 'Unknown error'),
    );
    process.exitCode = 1;
  }
}
