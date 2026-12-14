#!/usr/bin/env node
// Read-only release reconciliation and separately signed denial-only operation.
// No creation of approvers, signing keys, grants or new allow events.
import { createHash, createPublicKey, verify } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import process from 'node:process';
import { bytes, cleanHead, productionEnv, execute } from './apply-school-s07.mjs';
import { pinnedBundle } from './release-school-s07.mjs';
import {
  activationTrust,
  activationSessionSql,
  sessionVariables,
  selectActivationSessions,
  transactionStart,
} from './activate-school-s07.mjs';

const project = 'fzwvenbipiaqgexkpuhb';
const purpose = 'school-s07-denial-only-v1';
const receipt = '202612140001_S07-07_verified_review_consumption';
const ledgerPin = '310495a90c8b5a9689539e222801e3a301e96af07de8428003fb6574c4114157';
const sha = (data) => createHash('sha256').update(data).digest('hex');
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
function check(ok, msg) {
  if (!ok) throw Error(msg);
}
function parse(data) {
  check(
    data instanceof Uint8Array && data.length > 0 && data.length <= 65536,
    'Invalid bounded approval input',
  );
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
}
function instant(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v)) return NaN;
  const t = Date.parse(v);
  return Number.isFinite(t) && new Date(t).toISOString() === v ? t : NaN;
}

export function statusSql() {
  return `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='10s';
SET LOCAL lock_timeout='2s';
SELECT jsonb_build_object('serverVersion',current_setting('server_version'),
 'migrationReceipts',(SELECT count(*) FROM platform.schema_migration),
 's07Receipts',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',migration_id,'stream',stream_id) ORDER BY migration_id)
 FROM platform.schema_migration WHERE stream_id LIKE 'S07-%'),'[]'::jsonb),
 'schemaReceipt',(SELECT description FROM platform.schema_migration WHERE migration_id='${receipt}' AND stream_id='S07-07'),
 'reviewLedgerPresent',to_regclass('platform.s07_verified_review') IS NOT NULL,
 'eventLedgerPresent',to_regclass('platform.s07_tenant_release_event') IS NOT NULL,
 'activationAuthorized',false,'applied',false);
COMMIT;`;
}
export function reconciliationSql() {
  return `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='10s';
SET LOCAL lock_timeout='2s';
SELECT (to_regclass('platform.s07_verified_review') IS NOT NULL AND
 to_regclass('platform.s07_tenant_release_event') IS NOT NULL) AS ready
\\gset
\\if :ready
WITH last_event AS (
 SELECT event_id,event_token,decision,created_at FROM platform.s07_tenant_release_event
 WHERE tenant_id=:'tenant'::uuid ORDER BY event_id DESC LIMIT 1
), verified AS (
 SELECT v.review_id,v.release_commit,v.packet_sha256,v.consumed_at
 FROM platform.s07_verified_review v
 WHERE v.tenant_id=:'tenant'::uuid AND v.review_id=:'review_id'::uuid
), linked AS (
 SELECT e.event_id,e.event_token,e.decision FROM platform.s07_tenant_release_event e
 JOIN verified v ON e.event_token='s07-review:'||v.review_id::text
 WHERE e.tenant_id=:'tenant'::uuid AND e.decision='allow'
 AND EXISTS(SELECT 1 FROM platform.s07_verified_review bound
 WHERE bound.review_id=v.review_id AND bound.tenant_id=e.tenant_id
 AND e.operator_key=bound.operator_account_id::text AND e.reviewer_key=bound.reviewer_account_id::text)
), denied AS (
 SELECT e.event_id,e.event_token,e.decision,e.created_at FROM platform.s07_tenant_release_event e
 WHERE e.tenant_id=:'tenant'::uuid AND e.event_token='s07-deny:'||:'review_id' AND e.decision='deny'
)
SELECT jsonb_build_object('tenantId',:'tenant','requestedReviewId',:'review_id',
 'review',(SELECT to_jsonb(v) FROM verified v),'allowEvent',(SELECT to_jsonb(e) FROM linked e),
 'denialEvent',(SELECT to_jsonb(e) FROM denied e),
 'latestEvent',(SELECT to_jsonb(e) FROM last_event e),
 'currentlyAdmitted',platform.s07_tenant_release_admitted(:'tenant'::uuid),
 'assessment',CASE
 WHEN EXISTS(SELECT 1 FROM verified) AND EXISTS(SELECT 1 FROM denied) THEN 'REVIEW_ID_SCOPE_CONFLICT'
 WHEN EXISTS(SELECT 1 FROM verified) AND NOT EXISTS(SELECT 1 FROM linked) THEN 'REVIEW_EVENT_MISMATCH'
 WHEN EXISTS(SELECT 1 FROM linked) THEN 'ALLOW_RECORDED'
 WHEN EXISTS(SELECT 1 FROM denied) THEN 'DENY_RECORDED'
 ELSE 'REQUEST_NOT_RECORDED' END,'applied',false);
\\else
SELECT jsonb_build_object('tenantId',:'tenant','requestedReviewId',:'review_id',
 'assessment',CASE WHEN to_regclass('platform.s07_verified_review') IS NULL
 AND to_regclass('platform.s07_tenant_release_event') IS NULL
 AND NOT EXISTS(SELECT 1 FROM platform.schema_migration WHERE stream_id LIKE 'S07-%')
 THEN 'SCHEMA_NOT_APPLIED' ELSE 'SCHEMA_INCOMPLETE' END,
 'currentlyAdmitted',NULL,'applied',false);
\\endif
COMMIT;`;
}
export function reconciliationVariables(tenant, reviewId) {
  check(uuid(tenant) && uuid(reviewId), 'Tenant and review UUID required');
  return { tenant, review_id: reviewId };
}

// Denial cannot be repurposed to activate. Each signer reviews the exact
// current event token, reason and scope; a later release invalidates it.
export function denialApprovalBytes(review, role, accountId) {
  return new TextEncoder().encode(
    JSON.stringify([
      purpose,
      project,
      review.tenantId,
      review.releaseCommit,
      review.bundleSha256,
      review.trustSha256,
      review.reviewId,
      review.issuedAt,
      review.expiresAt,
      review.previousEventToken,
      review.reason,
      review.operatorSessionId,
      review.reviewerSessionId,
      'deny',
      role,
      accountId,
    ]),
  );
}
export function validateDenial(reviewBytes, trustBytes, expected) {
  const r = parse(reviewBytes);
  check(
    expected &&
      uuid(expected.tenantId) &&
      hex(expected.releaseCommit, 40) &&
      hex(expected.trustSha256, 64) &&
      Number.isFinite(expected.nowMs) &&
      Array.isArray(expected.sessions) &&
      expected.sessions.length === 2,
    'Independent denial scope required',
  );
  const bundle = pinnedBundle().bundleSha256;
  const signers = activationTrust(
    trustBytes,
    expected.tenantId,
    expected.trustSha256,
    expected.nowMs,
  );
  const trust = parse(trustBytes);
  check(
    exact(r, [
      'schemaVersion',
      'purpose',
      'projectRef',
      'tenantId',
      'releaseCommit',
      'bundleSha256',
      'trustSha256',
      'reviewId',
      'issuedAt',
      'expiresAt',
      'previousEventToken',
      'reason',
      'operatorSessionId',
      'reviewerSessionId',
      'decision',
      'approvals',
    ]) &&
      r.schemaVersion === 1 &&
      r.purpose === purpose &&
      r.projectRef === project &&
      r.tenantId === expected.tenantId &&
      r.releaseCommit === expected.releaseCommit &&
      r.bundleSha256 === bundle &&
      r.trustSha256 === expected.trustSha256 &&
      uuid(r.reviewId) &&
      r.decision === 'deny' &&
      (r.previousEventToken === null ||
        (typeof r.previousEventToken === 'string' &&
          /^[a-zA-Z0-9_.:-]{12,128}$/.test(r.previousEventToken))) &&
      typeof r.reason === 'string' &&
      r.reason === r.reason.trim() &&
      r.reason.length >= 12 &&
      r.reason.length <= 180 &&
      !/[\u0000-\u001f\u007f]/.test(r.reason) &&
      uuid(r.operatorSessionId) &&
      uuid(r.reviewerSessionId) &&
      r.operatorSessionId !== r.reviewerSessionId &&
      Array.isArray(r.approvals) &&
      r.approvals.length === 2,
    'Invalid denial scope',
  );
  const issued = instant(r.issuedAt),
    expires = instant(r.expiresAt);
  check(
    issued <= expected.nowMs && expected.nowMs < expires && expires - issued <= 900000,
    'Denial approval expired or invalid',
  );
  for (const s of signers) {
    const session = expected.sessions.filter(
      (v) => v?.role === s.role && v.accountId === s.accountId,
    );
    const approved = r.approvals.filter((a) => a?.role === s.role);
    const registered = trust.signers.find((v) => v.role === s.role);
    check(
      session.length === 1 &&
        session[0].sessionId ===
          (s.role === 'operator' ? r.operatorSessionId : r.reviewerSessionId) &&
        approved.length === 1 &&
        exact(approved[0], ['role', 'accountId', 'signature']) &&
        approved[0].accountId === s.accountId &&
        typeof approved[0].signature === 'string' &&
        /^[A-Za-z0-9+/]{86}==$/.test(approved[0].signature) &&
        instant(registered.validFrom) <= issued &&
        expires <= s.validUntil,
      'Invalid denial signer/session',
    );
    const signature = Buffer.from(approved[0].signature, 'base64');
    check(
      signature.length === 64 &&
        signature.toString('base64') === approved[0].signature &&
        verify(
          null,
          denialApprovalBytes(r, s.role, s.accountId),
          createPublicKey(registered.publicKeyPem),
          signature,
        ),
      'Denial signature invalid',
    );
  }
  const packetSha = sha(
    JSON.stringify([
      'school-s07-denial-packet-v1',
      ...signers.map((s) => [
        Buffer.from(denialApprovalBytes(r, s.role, s.accountId)).toString('base64'),
        r.approvals.find((a) => a.role === s.role).signature,
      ]),
    ]),
  );
  return Object.freeze({
    tenant: r.tenantId,
    release_commit: r.releaseCommit,
    bundle,
    review_id: r.reviewId,
    previous_event: r.previousEventToken ?? '',
    reason: r.reason + ' [packet sha256: ' + packetSha + ']',
    operator: signers[0].accountId,
    reviewer: signers[1].accountId,
    operator_session: r.operatorSessionId,
    reviewer_session: r.reviewerSessionId,
    expires: r.expiresAt,
  });
}
export function denialSql() {
  return (
    transactionStart +
    `
-- Canonical session locks precede the tenant decision lock, as for allow.
SELECT (:'operator_session'::uuid < :'reviewer_session'::uuid) AS operator_first
\\gset
\\if :operator_first
SELECT count(*) AS op_count FROM platform.resolve_operator_domain_command_session(:'operator_session'::uuid)
 WHERE tenant_id=:'tenant'::uuid AND account_id=:'operator'::uuid AND assurance_level='aal2'
\\gset
SELECT count(*) AS rev_count FROM platform.resolve_operator_domain_command_session(:'reviewer_session'::uuid)
 WHERE tenant_id=:'tenant'::uuid AND account_id=:'reviewer'::uuid AND assurance_level='aal2'
\\gset
\\else
SELECT count(*) AS rev_count FROM platform.resolve_operator_domain_command_session(:'reviewer_session'::uuid)
 WHERE tenant_id=:'tenant'::uuid AND account_id=:'reviewer'::uuid AND assurance_level='aal2'
\\gset
SELECT count(*) AS op_count FROM platform.resolve_operator_domain_command_session(:'operator_session'::uuid)
 WHERE tenant_id=:'tenant'::uuid AND account_id=:'operator'::uuid AND assurance_level='aal2'
\\gset
\\endif
SELECT pg_advisory_xact_lock(hashtextextended('school:s07:release:'||:'tenant',0));
SELECT (:'op_count'='1' AND :'rev_count'='1' AND :'operator'<>:'reviewer' AND
 :'operator_session'<>:'reviewer_session' AND clock_timestamp()<:'expires'::timestamptz AND
 iam.evaluate_browser_permission(:'operator_session'::uuid,'school.s07.release.operate')->>'allowed'='true' AND
 iam.evaluate_browser_permission(:'reviewer_session'::uuid,'school.s07.release.review')->>'allowed'='true') AS permitted
\\gset
\\if :permitted
\\else
DO $$ BEGIN RAISE EXCEPTION 'S07_DENIAL_PERMISSION_REQUIRED'; END $$;
\\endif
SELECT (COALESCE((SELECT event_token FROM platform.s07_tenant_release_event
 WHERE tenant_id=:'tenant'::uuid ORDER BY event_id DESC LIMIT 1),'')=:'previous_event'
 AND NOT EXISTS(SELECT 1 FROM platform.s07_tenant_release_event WHERE event_token='s07-deny:'||:'review_id')
 AND NOT EXISTS(SELECT 1 FROM platform.s07_verified_review WHERE review_id=:'review_id'::uuid)) AS fresh
\\gset
\\if :fresh
\\else
DO $$ BEGIN RAISE EXCEPTION 'S07_DENIAL_STALE_OR_REPLAY'; END $$;
\\endif
INSERT INTO platform.s07_tenant_release_event(tenant_id,event_token,decision,proposal_sha256,operator_key,reviewer_key,reason)
 VALUES(:'tenant'::uuid,'s07-deny:'||:'review_id','deny','${ledgerPin}',:'operator',:'reviewer',:'reason');
SELECT (NOT platform.s07_tenant_release_admitted(:'tenant'::uuid)
 AND clock_timestamp()<:'expires'::timestamptz) AS denied
\\gset
\\if :denied
COMMIT;
SELECT jsonb_build_object('status','DENIAL_RECORDED','reviewId',:'review_id','applied',true);
\\else
DO $$ BEGIN RAISE EXCEPTION 'S07_DENIAL_POSTFLIGHT_FAILED'; END $$;
\\endif
`
  );
}
function main(args) {
  if (args.length === 0 || (args.length === 1 && args[0] === '--plan')) {
    console.log(
      JSON.stringify({
        projectRef: project,
        mode: 'read-only-reconciliation-and-denial-only',
        applied: false,
        productionAuthorized: false,
      }),
    );
    return;
  }
  check(
    (args.length === 1 && args[0] === '--status') ||
      (args.length === 3 && args[0] === '--reconcile') ||
      (args.length === 3 && args[0] === '--deny'),
    'Use --status, --reconcile TENANT REVIEW_ID, or --deny REVIEW TRUST',
  );
  const releaseCommit = cleanHead();
  if (args[0] === '--status') {
    console.log(JSON.stringify(execute(productionEnv(), statusSql())));
    return;
  }
  if (args[0] === '--reconcile') {
    console.log(
      JSON.stringify(
        execute(productionEnv(), reconciliationSql(), reconciliationVariables(args[1], args[2])),
      ),
    );
    return;
  }
  check(
    process.env.SCHOOL_S07_DENIAL_WRITE === 'AUTHORIZED',
    'Explicit denial authorization required',
  );
  const tenantId = process.env.SCHOOL_S07_TENANT_ID,
    trustSha256 = process.env.SCHOOL_S07_ACTIVATION_TRUST_SHA256;
  const trustBytes = bytes(args[2]),
    reviewBytes = bytes(args[1]);
  const signers = activationTrust(trustBytes, tenantId, trustSha256, Date.now());
  const env = productionEnv();
  const current = selectActivationSessions(
    execute(env, activationSessionSql(), sessionVariables(tenantId, releaseCommit, signers)),
    signers,
    Date.now(),
  );
  const variables = validateDenial(reviewBytes, trustBytes, {
    tenantId,
    releaseCommit,
    trustSha256,
    nowMs: Date.now(),
    sessions: current.sessions,
  });
  const rows = execute(env, denialSql(), variables);
  check(
    rows.length === 1 &&
      rows[0].status === 'DENIAL_RECORDED' &&
      rows[0].reviewId === variables.review_id,
    'Denial outcome uncertain; use read-only reconciliation',
  );
  console.log(JSON.stringify(rows[0]));
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(
      'S07 operations stopped: ' + (error instanceof Error ? error.message : 'Unknown error'),
    );
    process.exitCode = 1;
  }
}
