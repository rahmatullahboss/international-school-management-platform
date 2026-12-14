#!/usr/bin/env node
// Explicit original-owner release mode; no second signer or delegated staff
// authority. Use only with the independently enrolled owner's trust anchor.
import { createHash, createPublicKey, verify, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, realpathSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import process from 'node:process';
import {
  bytes,
  cleanHead,
  productionEnv,
  execute,
  snapshotQuery,
  financeSql,
} from './apply-school-s07.mjs';
import { pinnedBundle, baseline, postflight } from './release-school-s07.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const project = 'fzwvenbipiaqgexkpuhb';
const purpose = 'school-s07-original-owner-release-v1';
const sourcePin = '163ca653e7f100ea4f31c1bd7087652282a0961f18baddc4e58cf73b596f110c';
const receipt = '202612140002_S07-08_single_owner_release';
const sha = (v) => createHash('sha256').update(v).digest('hex');
const hex = (v, n) => typeof v === 'string' && new RegExp('^[a-f0-9]{' + n + '}$').test(v);
const uuid = (v) =>
  typeof v === 'string' &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const exact = (v, fields) =>
  v &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  Object.keys(v).length === fields.length &&
  fields.every((k) => Object.hasOwn(v, k));
function check(ok, message) {
  if (!ok) throw Error(message);
}
function parse(v) {
  check(
    v instanceof Uint8Array && v.length > 0 && v.length <= 65536,
    'Invalid bounded owner evidence',
  );
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(v));
}
function instant(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v)) return NaN;
  const t = Date.parse(v);
  return Number.isFinite(t) && new Date(t).toISOString() === v ? t : NaN;
}
export function ownerBundle() {
  const base = pinnedBundle();
  const extension = readFileSync(
    path.join(root, 'infra/database/verification/s07-owner-release-candidate.sql'),
  );
  check(sha(extension) === sourcePin, 'Owner SQL source drift');
  return {
    base,
    extension: new TextDecoder('utf-8', { fatal: true }).decode(extension),
    bundleSha256: sha(JSON.stringify(['single-owner-v1', base.bundleSha256, sourcePin])),
  };
}
export function ownerApprovalBytes(r) {
  return new TextEncoder().encode(
    JSON.stringify([
      purpose,
      project,
      r.tenantId,
      r.ownerAccountId,
      r.ownerSessionId,
      r.releaseCommit,
      r.bundleSha256,
      r.trustSha256,
      r.reviewId,
      r.issuedAt,
      r.expiresAt,
      r.decision,
      r.baselineSha256,
      r.recoverySha256,
      r.previousEventToken,
    ]),
  );
}
export function ownerTrust(trustBytes, expected) {
  check(
    expected &&
      uuid(expected.tenantId) &&
      uuid(expected.ownerAccountId) &&
      hex(expected.trustSha256, 64) &&
      Number.isFinite(expected.nowMs) &&
      sha(trustBytes) === expected.trustSha256,
    'Independent owner trust pin required',
  );
  const t = parse(trustBytes);
  check(
    exact(t, [
      'schemaVersion',
      'purpose',
      'projectRef',
      'tenantId',
      'ownerAccountId',
      'publicKeyPem',
      'validFrom',
      'validUntil',
    ]) &&
      t.schemaVersion === 1 &&
      t.purpose === purpose &&
      t.projectRef === project &&
      t.tenantId === expected.tenantId &&
      t.ownerAccountId === expected.ownerAccountId &&
      typeof t.publicKeyPem === 'string' &&
      t.publicKeyPem.length <= 1024 &&
      /^-----BEGIN PUBLIC KEY-----\n[A-Za-z0-9+/=\n]+-----END PUBLIC KEY-----\n?$/.test(
        t.publicKeyPem,
      ) &&
      instant(t.validFrom) <= expected.nowMs &&
      expected.nowMs < instant(t.validUntil),
    'Invalid original owner trust',
  );
  const key = createPublicKey(t.publicKeyPem);
  check(key.asymmetricKeyType === 'ed25519', 'Owner Ed25519 key required');
  return { key, validFrom: instant(t.validFrom), validUntil: instant(t.validUntil) };
}
export function validateOwnerReview(reviewBytes, trustBytes, recoveryBytes, expected) {
  const r = parse(reviewBytes);
  const trust = ownerTrust(trustBytes, expected);
  const bundle = ownerBundle().bundleSha256;
  check(
    exact(r, [
      'schemaVersion',
      'purpose',
      'projectRef',
      'tenantId',
      'ownerAccountId',
      'ownerSessionId',
      'releaseCommit',
      'bundleSha256',
      'trustSha256',
      'reviewId',
      'issuedAt',
      'expiresAt',
      'decision',
      'baselineSha256',
      'recoverySha256',
      'previousEventToken',
      'signature',
    ]) &&
      r.schemaVersion === 1 &&
      r.purpose === purpose &&
      r.projectRef === project &&
      r.tenantId === expected.tenantId &&
      r.ownerAccountId === expected.ownerAccountId &&
      uuid(r.ownerSessionId) &&
      r.ownerSessionId === expected.ownerSessionId &&
      uuid(r.reviewId) &&
      hex(expected.releaseCommit, 40) &&
      r.releaseCommit === expected.releaseCommit &&
      r.bundleSha256 === bundle &&
      r.trustSha256 === expected.trustSha256 &&
      r.decision === expected.decision &&
      ['schema-only', 'allow', 'deny'].includes(r.decision),
    'Owner approval scope mismatch',
  );
  const issued = instant(r.issuedAt),
    expires = instant(r.expiresAt);
  check(
    trust.validFrom <= issued &&
      issued <= expected.nowMs &&
      expected.nowMs < expires &&
      expires <= trust.validUntil &&
      expires - issued <= 900000,
    'Owner approval expired or invalid',
  );
  if (r.decision === 'schema-only') {
    check(
      hex(expected.baselineSha256, 64) &&
        r.baselineSha256 === expected.baselineSha256 &&
        r.previousEventToken === null &&
        recoveryBytes instanceof Uint8Array &&
        recoveryBytes.length > 0 &&
        recoveryBytes.length <= 1048576 &&
        r.recoverySha256 === sha(recoveryBytes),
      'Owner baseline/recovery evidence mismatch',
    );
  } else {
    check(
      r.baselineSha256 === null &&
        r.recoverySha256 === null &&
        recoveryBytes === null &&
        (r.previousEventToken === null ||
          (typeof r.previousEventToken === 'string' &&
            /^[a-zA-Z0-9_.:-]{12,128}$/.test(r.previousEventToken))),
      'Invalid owner decision evidence',
    );
  }
  check(
    typeof r.signature === 'string' && /^[A-Za-z0-9+/]{86}==$/.test(r.signature),
    'Invalid owner signature encoding',
  );
  const signature = Buffer.from(r.signature, 'base64');
  check(
    signature.length === 64 &&
      signature.toString('base64') === r.signature &&
      verify(null, ownerApprovalBytes(r), trust.key, signature),
    'Owner signature invalid',
  );
  const packet = sha(
    JSON.stringify([Buffer.from(ownerApprovalBytes(r)).toString('base64'), r.signature]),
  );
  return Object.freeze({
    tenant: r.tenantId,
    owner: r.ownerAccountId,
    session: r.ownerSessionId,
    release_commit: r.releaseCommit,
    bundle,
    trust: r.trustSha256,
    review_id: r.reviewId,
    packet,
    issued: r.issuedAt,
    expires: r.expiresAt,
    decision: r.decision,
    baseline: r.baselineSha256 ?? '',
    previous_event: r.previousEventToken ?? '',
  });
}
// Pre-install session lookup cannot call the newly installed helper. It uses
// the same canonical native-owner provenance and live-session predicates.
const ownerCandidates = `SELECT s.session_id,s.expires_at FROM iam.browser_session_registry s
 JOIN iam.account a ON a.account_id=s.account_id
 JOIN iam.school_native_credential c ON c.account_id=a.account_id
 JOIN iam.oidc_membership_binding b ON b.binding_id=s.binding_id AND b.account_id=s.account_id
 AND b.tenant_id=s.tenant_id AND b.membership_id=s.membership_id AND b.campus_id IS NOT DISTINCT FROM s.campus_id AND b.status='active'
 WHERE s.account_id=:'owner'::uuid AND s.tenant_id=:'tenant'::uuid AND s.assurance_level='aal2'
 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() AND s.campus_id IS NOT NULL
 AND a.disabled_at IS NULL AND a.provider='urn:ozzyl:school:identity' AND c.mfa_envelope IS NOT NULL
 AND iam.is_browser_session_active(s.session_id)
 AND EXISTS(SELECT 1 FROM iam.school_native_event e WHERE e.account_id=s.account_id AND e.tenant_id=s.tenant_id AND e.event_key='school-owner-enrolled')
 AND EXISTS(SELECT 1 FROM iam.oidc_membership_role_binding rb JOIN iam.role r USING(tenant_id,role_id)
 WHERE rb.binding_id=b.binding_id AND rb.tenant_id=s.tenant_id AND r.role_key='admin' AND rb.role_id=ANY(s.role_ids))`;
export function ownerInspectSql() {
  return `BEGIN READ ONLY; SET LOCAL statement_timeout='15s'; SET LOCAL lock_timeout='2s';
 SELECT (to_regclass('platform.s07_verified_owner_review') IS NOT NULL) AS installed
 \\gset
 \\if :installed
 SELECT jsonb_build_object('mode','installed','sessions',COALESCE((SELECT jsonb_agg(jsonb_build_object('sessionId',session_id,'expiresAt',expires_at)) FROM (${ownerCandidates}) s),'[]'::jsonb),
 'previousEventToken',(SELECT event_token FROM platform.s07_tenant_release_event WHERE tenant_id=:'tenant'::uuid ORDER BY event_id DESC LIMIT 1),
 'schemaReceipt',(SELECT description FROM platform.schema_migration WHERE migration_id='${receipt}' AND stream_id='S07-08'));
 \\else
 SELECT jsonb_build_object('mode','baseline','sessions',COALESCE((SELECT jsonb_agg(jsonb_build_object('sessionId',session_id,'expiresAt',expires_at)) FROM (${ownerCandidates}) s),'[]'::jsonb),
 'state',state,'baselineSha256',baseline_sha256) FROM (${snapshotQuery()}) q;
 \\endif
 COMMIT;`;
}
const txStart = `BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
SET LOCAL idle_in_transaction_session_timeout='30s';
SELECT pg_advisory_xact_lock(72314412);
`;
export function ownerSchemaSql() {
  const bundle = ownerBundle();
  return (
    txStart +
    `
-- Lock the canonical authenticated session before migration locks.
SELECT EXISTS(SELECT 1 FROM platform.resolve_operator_domain_command_session(:'session'::uuid) ctx
 WHERE ctx.account_id=:'owner'::uuid AND ctx.tenant_id=:'tenant'::uuid AND ctx.assurance_level='aal2')
 AND EXISTS(SELECT 1 FROM (${ownerCandidates}) s WHERE s.session_id=:'session'::uuid)
 AND (SELECT count(*) FROM tenancy.campus WHERE tenant_id=:'tenant'::uuid)=1 AS owner_ok
\\gset
\\if :owner_ok
\\else
DO $$ BEGIN RAISE EXCEPTION 'S07_ORIGINAL_OWNER_REQUIRED'; END $$;
\\endif
SELECT tenant_id FROM platform.tenant WHERE tenant_id=:'tenant'::uuid AND provisioning_status='active' FOR UPDATE;
LOCK TABLE platform.schema_migration,billing.billing_account,billing.fee_schedule,
 billing.fee_assignment,billing.invoice,billing.invoice_line,billing.payment_record,
 billing.payment_allocation,ledger.journal_entry,ledger.journal_line IN SHARE ROW EXCLUSIVE MODE;
${baseline}
SELECT (baseline_sha256=:'baseline' AND state->'history'->>'status'='BASELINE_REVIEWABLE_NOT_AUTHORIZED'
 AND clock_timestamp()<:'expires'::timestamptz) AS approved FROM (${snapshotQuery()}) q
\\gset
\\if :approved
\\else
DO $$ BEGIN RAISE EXCEPTION 'S07_OWNER_BASELINE_MISMATCH'; END $$;
\\endif
${financeSql}
\\gset before_
${bundle.base.sql}
${postflight}
${bundle.extension}
SELECT (finance_sha256=:'before_finance_sha256' AND clock_timestamp()<:'expires'::timestamptz
 AND platform.s07_original_owner_session(:'session'::uuid,:'tenant'::uuid,:'owner'::uuid)
 AND (SELECT count(*) FROM tenancy.campus WHERE tenant_id=:'tenant'::uuid)=1
 AND EXISTS(SELECT 1 FROM platform.tenant WHERE tenant_id=:'tenant'::uuid AND provisioning_status='active')
 AND NOT EXISTS(SELECT 1 FROM platform.s07_verified_owner_review)
 AND NOT EXISTS(SELECT 1 FROM platform.s07_tenant_release_event)
 AND NOT EXISTS(SELECT 1 FROM platform.tenant WHERE platform.s07_tenant_release_admitted(tenant_id))
 AND NOT has_function_privilege('app_production_runtime','platform.s07_consume_owner_review(uuid,uuid,uuid,uuid,text,text,text,text,text,text,timestamptz,timestamptz)','EXECUTE')
 AND NOT has_function_privilege('app_runtime','platform.s07_consume_owner_review(uuid,uuid,uuid,uuid,text,text,text,text,text,text,timestamptz,timestamptz)','EXECUTE')
 AND NOT has_table_privilege('app_production_runtime','platform.s07_verified_owner_review','SELECT,INSERT,UPDATE,DELETE')
 AND NOT has_table_privilege('app_runtime','platform.s07_verified_owner_review','SELECT,INSERT,UPDATE,DELETE')) AS unchanged FROM (${financeSql}) f
\\gset
\\if :unchanged
\\else
DO $$ BEGIN RAISE EXCEPTION 'S07_OWNER_SCHEMA_POSTFLIGHT_FAILED'; END $$;
\\endif
INSERT INTO platform.schema_migration(migration_id,stream_id,description)
 VALUES('202612140001_S07-07_verified_review_consumption','S07-07','Schema only; bundle=${bundle.base.bundleSha256}; review='||:'review_id'||'; evidence='||:'packet'||'; commit='||:'release_commit');
INSERT INTO platform.schema_migration(migration_id,stream_id,description)
 VALUES('${receipt}','S07-08','Single owner schema; bundle='||:'bundle'||'; commit='||:'release_commit'||'; owner='||:'owner'||'; review='||:'review_id'||'; packet='||:'packet'||'; tenant='||:'tenant');
COMMIT;
SELECT jsonb_build_object('status','OWNER_SCHEMA_APPLIED','activationAuthorized',false,'releaseEvents',0);
`
  );
}
export function ownerDecisionSql() {
  return (
    txStart +
    `
WITH consumed AS MATERIALIZED (SELECT platform.s07_consume_owner_review(:'review_id'::uuid,:'tenant'::uuid,:'owner'::uuid,:'session'::uuid,
 :'decision',:'release_commit',:'bundle',:'trust',:'packet',NULLIF(:'previous_event',''),:'issued'::timestamptz,:'expires'::timestamptz) AS result)
SELECT result::text AS result,(result->>'ok'='true' AND result->>'reviewId'=:'review_id') AS accepted FROM consumed
\\gset
\\if :accepted
SELECT (platform.s07_tenant_release_admitted(:'tenant'::uuid)=(:'decision'='allow')) AS matches
\\gset
\\if :matches
COMMIT;
SELECT :'result'::jsonb;
\\else
DO $$ BEGIN RAISE EXCEPTION 'S07_OWNER_DECISION_POSTFLIGHT_FAILED'; END $$;
\\endif
\\else
ROLLBACK;
SELECT :'result'::jsonb;
\\endif
`
  );
}
export function ownerReconcileSql() {
  return `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL statement_timeout='10s';
 SELECT (to_regclass('platform.s07_verified_owner_review') IS NOT NULL) AS ready
 \\gset
 \\if :ready
 SELECT jsonb_build_object('review',(SELECT jsonb_build_object('reviewId',v.review_id,'decision',v.decision,'packetSha256',v.packet_sha256)
 FROM platform.s07_verified_owner_review v WHERE v.tenant_id=:'tenant'::uuid AND v.review_id=:'review_id'::uuid),
 'event',(SELECT jsonb_build_object('eventToken',e.event_token,'decision',e.decision) FROM platform.s07_tenant_release_event e
 JOIN platform.s07_verified_owner_review v ON v.tenant_id=e.tenant_id AND e.event_token='s07-owner:'||v.review_id::text
 AND e.operator_key=v.owner_account_id::text AND e.reviewer_key IS NULL AND e.decision=v.decision
 WHERE v.tenant_id=:'tenant'::uuid AND v.review_id=:'review_id'::uuid),
 'currentlyAdmitted',platform.s07_tenant_release_admitted(:'tenant'::uuid));
 \\else
 SELECT jsonb_build_object('status','OWNER_SCHEMA_NOT_APPLIED','currentlyAdmitted',NULL);
 \\endif
 COMMIT;`;
}
function main(args) {
  const bundle = ownerBundle();
  if (args.length === 0 || (args.length === 1 && args[0] === '--plan')) {
    console.log(
      JSON.stringify({
        projectRef: project,
        approvalMode: 'single-original-owner',
        bundleSha256: bundle.bundleSha256,
        productionAuthorized: false,
        applied: false,
      }),
    );
    return;
  }
  check(
    (args.length === 1 && args[0] === '--inspect') ||
      (args.length === 2 && args[0] === '--reconcile') ||
      (args[0] === '--prepare' && args.length >= 4 && args.length <= 5) ||
      (args[0] === '--apply' && args.length === 4) ||
      (args[0] === '--decide' && args.length === 3),
    'Use --inspect, --prepare DECISION TRUST NEW_DIRECTORY [RECOVERY], --apply REVIEW TRUST RECOVERY, --decide REVIEW TRUST or --reconcile REVIEW_ID',
  );
  const releaseCommit = cleanHead(),
    tenantId = process.env.SCHOOL_S07_TENANT_ID,
    ownerAccountId = process.env.SCHOOL_S07_OWNER_ACCOUNT_ID;
  const trustSha256 = process.env.SCHOOL_S07_OWNER_TRUST_SHA256;
  check(uuid(tenantId) && uuid(ownerAccountId), 'Explicit owner and tenant required');
  const env = productionEnv();
  if (args[0] === '--reconcile') {
    check(uuid(args[1]), 'Review UUID required');
    console.log(
      JSON.stringify(execute(env, ownerReconcileSql(), { tenant: tenantId, review_id: args[1] })),
    );
    return;
  }
  const rows = execute(env, ownerInspectSql(), { tenant: tenantId, owner: ownerAccountId });
  check(
    rows.length === 1 && ['baseline', 'installed'].includes(rows[0].mode),
    'Owner inspection failed',
  );
  const state = rows[0];
  if (args[0] === '--inspect') {
    console.log(
      JSON.stringify({
        ...state,
        releaseCommit,
        bundleSha256: bundle.bundleSha256,
        applied: false,
      }),
    );
    return;
  }
  const decision =
    args[0] === '--prepare'
      ? args[1]
      : args[0] === '--apply'
        ? 'schema-only'
        : parse(bytes(args[1])).decision;
  check(
    ['schema-only', 'allow', 'deny'].includes(decision) &&
      (decision === 'schema-only' ? state.mode === 'baseline' : state.mode === 'installed'),
    'Owner decision requires matching schema state',
  );
  if (args[0] === '--apply')
    check(
      process.env.SCHOOL_S07_SCHEMA_WRITE === 'AUTHORIZED',
      'Explicit schema authorization required',
    );
  if (args[0] === '--decide')
    check(
      decision !== 'schema-only' && process.env.SCHOOL_S07_OWNER_DECISION_WRITE === 'AUTHORIZED',
      'Explicit owner decision authorization required',
    );
  check(
    Array.isArray(state.sessions) &&
      state.sessions.length === 1 &&
      uuid(state.sessions[0].sessionId),
    'One current original-owner AAL2 session required',
  );
  const expected = {
    tenantId,
    ownerAccountId,
    ownerSessionId: state.sessions[0].sessionId,
    releaseCommit,
    trustSha256,
    decision,
    nowMs: Date.now(),
    baselineSha256: process.env.SCHOOL_S07_BASELINE_SHA256,
  };
  const trustBytes = bytes(args[2]),
    trusted = ownerTrust(trustBytes, expected);
  const recoveryBytes =
    decision === 'schema-only' ? bytes(args[0] === '--prepare' ? args[4] : args[3], 1048576) : null;
  if (args[0] === '--prepare') {
    check(
      decision === 'schema-only' ? args.length === 5 : args.length === 4,
      'Recovery evidence required only for schema preparation',
    );
    if (decision === 'schema-only')
      check(
        state.state?.history?.status === 'BASELINE_REVIEWABLE_NOT_AUTHORIZED' &&
          state.baselineSha256 === expected.baselineSha256,
        'Pin actual reviewed baseline before signing',
      );
    const now = Date.now(),
      expires = Math.min(now + 900000, trusted.validUntil, Date.parse(state.sessions[0].expiresAt));
    check(expires > now, 'Owner session expired');
    const review = {
      schemaVersion: 1,
      purpose,
      projectRef: project,
      tenantId,
      ownerAccountId,
      ownerSessionId: expected.ownerSessionId,
      releaseCommit,
      bundleSha256: bundle.bundleSha256,
      trustSha256,
      reviewId: randomUUID(),
      issuedAt: new Date(now).toISOString(),
      expiresAt: new Date(expires).toISOString(),
      decision,
      baselineSha256: decision === 'schema-only' ? state.baselineSha256 : null,
      recoverySha256: recoveryBytes ? sha(recoveryBytes) : null,
      previousEventToken: decision === 'schema-only' ? null : state.previousEventToken,
      signature: '',
    };
    const dir = path.resolve(args[3]),
      parent = realpathSync(path.dirname(dir)),
      dest = path.join(parent, path.basename(dir)),
      base = realpathSync(root);
    check(
      dest !== base && !dest.startsWith(base + path.sep),
      'Owner approval artifacts must stay outside source',
    );
    mkdirSync(dest, { mode: 0o700 });
    writeFileSync(path.join(dest, 'review.json'), JSON.stringify(review, null, 2) + '\n', {
      mode: 0o600,
      flag: 'wx',
    });
    writeFileSync(path.join(dest, 'payload.bin'), ownerApprovalBytes(review), {
      mode: 0o600,
      flag: 'wx',
    });
    console.log(
      JSON.stringify({
        status: 'UNSIGNED_OWNER_REVIEW_PREPARED',
        reviewId: review.reviewId,
        applied: false,
      }),
    );
    return;
  }
  const vars = validateOwnerReview(bytes(args[1]), trustBytes, recoveryBytes, expected);
  const result = execute(
    env,
    decision === 'schema-only' ? ownerSchemaSql() : ownerDecisionSql(),
    vars,
  );
  check(
    result.length === 1 &&
      (decision === 'schema-only'
        ? result[0].status === 'OWNER_SCHEMA_APPLIED'
        : result[0].ok === true && result[0].reviewId === vars.review_id),
    'Owner release blocked or uncertain; reconcile before retry',
  );
  console.log(JSON.stringify(result[0]));
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(
      'Owner release stopped: ' + (error instanceof Error ? error.message : 'Unknown error'),
    );
    process.exitCode = 1;
  }
}
