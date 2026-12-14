#!/usr/bin/env node
// Disposable native-owner enrollment and single-signature schema/allow/deny QA.
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import process from 'node:process';
import console from 'node:console';
import {
  ownerBundle,
  ownerApprovalBytes,
  validateOwnerReview,
  ownerInspectSql,
  ownerSchemaSql,
  ownerDecisionSql,
  ownerReconcileSql,
} from '../../scripts/owner-school-s07.mjs';

/** @param {unknown} condition @param {string} message */
function check(condition, message) {
  if (!condition) throw Error(message);
}
/** @param {unknown} value @returns {Record<string,unknown>} */
function record(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw Error('Expected result object');
  return /** @type {Record<string,unknown>} */ (value);
}
/** @param {unknown} value */
function string(value) {
  if (typeof value !== 'string') throw Error('Expected result string');
  return value;
}
const name = process.env.SCHOOL_V1_PG_CONTAINER ?? '';
const clone = 's07_single_owner_qa';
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
  const params = Object.entries(vars).flatMap(([k, v]) => ['-v', k + '=' + string(v)]);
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
  check(r.status === 0, 'Owner QA SQL failed: ' + r.stderr.slice(-650));
  return r.stdout.trim();
}
/** @param {string} sql @param {Record<string,unknown>} [vars] */
function json(sql, vars = {}) {
  const rows = ok(clone, sql, vars)
    .split('\n')
    .filter((l) => l.startsWith('{'));
  check(rows.length === 1, 'One JSON row required');
  /** @type {unknown} */
  const parsed = JSON.parse(rows[0]);
  return record(parsed);
}
/** @param {unknown} v */
const encode = (v) => new TextEncoder().encode(JSON.stringify(v));
/** @param {Uint8Array} b */
const sha = (b) => createHash('sha256').update(b).digest('hex');
const key = generateKeyPairSync('ed25519');
const commit = 'a'.repeat(40);
const bundle = ownerBundle().bundleSha256;
let created = false;
try {
  ok('postgres', 'CREATE DATABASE ' + clone + ' TEMPLATE postgres;');
  created = true;
  // The early S07 rehearsal fixture precedes native AUTH migrations. Bring
  // this clone (not the source database) to the existing native baseline.
  for (const migration of [
    '202612030001_AUTH-09_native_school_owner.sql',
    '202612030002_AUTH-10_native_staff_invitation.sql',
    '202612030003_AUTH-11_native_password_reset.sql',
    '202612030004_AUTH-12_optional_native_mfa.sql',
    '202612030005_AUTH-13_native_owner_cashier_access.sql',
  ]) {
    ok(
      clone,
      'BEGIN;\n' +
        readFileSync('infra/database/post-integration-migrations/' + migration, 'utf8') +
        '\nCOMMIT;',
    );
  }
  const enrolled = json(`SET ROLE app_production_runtime;
 DO $fixture$
 DECLARE d text:=repeat('3',64);pw text:='scrypt:32768:8:3:'||repeat('a',32)||':'||repeat('b',64);
 n record;m record;s uuid:=gen_random_uuid();
 BEGIN
 IF NOT iam.school_native_begin('s07-single-owner@example.test','S07 Single Owner QA','Owner QA',d)
 OR NOT iam.school_native_complete(d,pw,NULL,NULL) THEN RAISE EXCEPTION 'Owner signup failed'; END IF;
 SELECT * INTO n FROM iam.school_native_lookup('s07-single-owner@example.test');
 SELECT * INTO m FROM iam.resolve_oidc_memberships('urn:ozzyl:school:identity',n.subject);
 IF NOT iam.school_native_admit_session(n.subject,pw,NULL,NULL,s,m.account_id,m.tenant_id,m.membership_id,m.campus_id,m.role_ids,clock_timestamp(),clock_timestamp()+interval '25 minutes')
 THEN RAISE EXCEPTION 'Owner AAL1 login failed'; END IF;
 PERFORM set_config('s07.qa.owner',jsonb_build_object('tenant',m.tenant_id,'owner',m.account_id,'session',s)::text,false);
 END $fixture$;
 RESET ROLE;
 SELECT current_setting('s07.qa.owner')::jsonb;`);
  const tenant = string(enrolled.tenant),
    owner = string(enrolled.owner),
    aal1 = string(enrolled.session);
  const scoped = { tenant, owner };
  const before = json(ownerInspectSql(), scoped);
  check(
    Array.isArray(before.sessions) && before.sessions.length === 0,
    'Ordinary AAL1 must not be a release session',
  );
  const baseline = string(before.baselineSha256);
  const now = Date.now();
  const trust = encode({
    schemaVersion: 1,
    purpose: 'school-s07-original-owner-release-v1',
    projectRef: 'fzwvenbipiaqgexkpuhb',
    tenantId: tenant,
    ownerAccountId: owner,
    publicKeyPem: key.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    validFrom: new Date(now - 60000).toISOString(),
    validUntil: new Date(now + 1200000).toISOString(),
  });
  const recovery = encode({ synthetic: true, scope: 'isolated-owner-release' });
  /** @param {string} session @param {'schema-only'|'allow'|'deny'} decision @param {string|null} previous */
  function approval(session, decision, previous = null) {
    const time = Date.now(),
      review = {
        schemaVersion: 1,
        purpose: 'school-s07-original-owner-release-v1',
        projectRef: 'fzwvenbipiaqgexkpuhb',
        tenantId: tenant,
        ownerAccountId: owner,
        ownerSessionId: session,
        releaseCommit: commit,
        bundleSha256: bundle,
        trustSha256: sha(trust),
        reviewId: randomUUID(),
        issuedAt: new Date(time).toISOString(),
        expiresAt: new Date(time + 300000).toISOString(),
        decision,
        baselineSha256: decision === 'schema-only' ? baseline : null,
        recoverySha256: decision === 'schema-only' ? sha(recovery) : null,
        previousEventToken: previous,
        signature: '',
      };
    review.signature = sign(null, ownerApprovalBytes(review), key.privateKey).toString('base64');
    const vars = validateOwnerReview(
      encode(review),
      trust,
      decision === 'schema-only' ? recovery : null,
      {
        tenantId: tenant,
        ownerAccountId: owner,
        ownerSessionId: session,
        releaseCommit: commit,
        trustSha256: sha(trust),
        decision,
        nowMs: time,
        baselineSha256: baseline,
      },
    );
    return { vars, review };
  }
  const low = approval(aal1, 'schema-only');
  const rejected = run(clone, ownerSchemaSql(), low.vars);
  check(
    rejected.status !== 0 && rejected.stderr.includes('S07_ORIGINAL_OWNER_REQUIRED'),
    'Owner AAL1 approved release without step-up',
  );
  const elevated = json(
    `SET ROLE app_production_runtime;
 DO $fixture$
 DECLARE pw text:='scrypt:32768:8:3:'||repeat('a',32)||':'||repeat('b',64);
 env text:=repeat('b',24)||':'||repeat('c',64)||':'||repeat('d',32);
 ctr bigint:=floor(extract(epoch from clock_timestamp())/30);
 n record;m record;s uuid:=gen_random_uuid();old_session uuid;
 BEGIN
 old_session:=current_setting('s07.qa.aal1')::uuid;
 SELECT * INTO n FROM iam.school_native_lookup('s07-single-owner@example.test');
 SELECT * INTO m FROM iam.resolve_oidc_memberships('urn:ozzyl:school:identity',n.subject);
 IF NOT iam.school_native_enable_mfa(old_session,pw,env,ctr-1)
 OR NOT iam.school_native_admit_session(n.subject,pw,env,ctr,s,m.account_id,m.tenant_id,m.membership_id,m.campus_id,m.role_ids,clock_timestamp(),clock_timestamp()+interval '25 minutes')
 THEN RAISE EXCEPTION 'Owner AAL2 native login failed'; END IF;
 PERFORM set_config('s07.qa.owner',jsonb_build_object('session',s)::text,false);
 END $fixture$;
 RESET ROLE;
 SELECT current_setting('s07.qa.owner')::jsonb;`.replace(
      'SET ROLE app_production_runtime;',
      "SELECT set_config('s07.qa.aal1',:'aal1',false); SET ROLE app_production_runtime;",
    ),
    { aal1 },
  );
  const session = string(elevated.session);
  const pre = json(ownerInspectSql(), scoped);
  check(
    Array.isArray(pre.sessions) &&
      pre.sessions.length === 1 &&
      record(pre.sessions[0]).sessionId === session &&
      pre.baselineSha256 === baseline,
    'Canonical owner session or baseline mismatch',
  );
  const schema = approval(session, 'schema-only');
  const applied = json(ownerSchemaSql(), schema.vars);
  check(
    applied.status === 'OWNER_SCHEMA_APPLIED' &&
      applied.activationAuthorized === false &&
      applied.releaseEvents === 0,
    'Schema-only approval enabled billing',
  );
  check(
    ok(clone, 'SELECT count(*) FROM platform.s07_tenant_release_event;') === '0',
    'Unexpected activation during schema',
  );
  // A separate synthetic native Admin has a real AAL2 registry session in
  // this same tenant but no original-owner enrollment event. The private
  // owner path must reject that identity even when the CLI is bypassed.
  const admin = json(
    `
SELECT set_config('s07.qa.tenant',:'tenant',false);
DO $fixture$
DECLARE t uuid:=current_setting('s07.qa.tenant')::uuid; a uuid:=gen_random_uuid();
 m uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); s uuid:=gen_random_uuid();
 c uuid; r uuid; pw text:='scrypt:32768:8:3:'||repeat('c',32)||':'||repeat('d',64);
 env text:=repeat('e',24)||':'||repeat('f',64)||':'||repeat('a',32);
 ctr bigint:=floor(extract(epoch from clock_timestamp())/30);
BEGIN
 SELECT campus_id INTO c FROM tenancy.campus WHERE tenant_id=t;
 SELECT role_id INTO r FROM iam.role WHERE tenant_id=t AND role_key='admin';
 INSERT INTO iam.account(account_id,provider,provider_subject,email,assurance_level)
 VALUES(a,'urn:ozzyl:school:identity',a::text,'s07-nonowner-admin@example.test','aal2');
 INSERT INTO iam.school_native_credential(account_id,email,owner_name,password_hash,mfa_envelope,last_mfa_counter)
 VALUES(a,'s07-nonowner-admin@example.test','Non-owner QA',pw,env,ctr-1);
 INSERT INTO iam.membership(tenant_id,membership_id,account_id,campus_id,status) VALUES(t,m,a,c,'active');
 INSERT INTO iam.membership_role(tenant_id,membership_id,role_id) VALUES(t,m,r);
 INSERT INTO iam.oidc_membership_binding(binding_id,provider_issuer,provider_subject,account_id,tenant_id,membership_id,campus_id,status)
 VALUES(b,'urn:ozzyl:school:identity',a::text,a,t,m,c,'active');
 INSERT INTO iam.oidc_membership_role_binding(tenant_id,binding_id,role_id) VALUES(t,b,r);
 IF NOT iam.school_native_admit_session(a::text,pw,env,ctr,s,a,t,m,c,ARRAY[r],clock_timestamp(),clock_timestamp()+interval '10 minutes')
 THEN RAISE EXCEPTION 'Non-owner Admin AAL2 fixture failed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM platform.resolve_operator_domain_command_session(s) WHERE account_id=a AND tenant_id=t AND assurance_level='aal2')
 THEN RAISE EXCEPTION 'Non-owner Admin registry session invalid'; END IF;
 PERFORM set_config('s07.qa.admin',jsonb_build_object('account',a,'session',s)::text,false);
END $fixture$;
SELECT current_setting('s07.qa.admin')::jsonb;`,
    scoped,
  );
  const allow = approval(session, 'allow');
  const nonOwner = json(ownerDecisionSql(), {
    ...allow.vars,
    owner: string(admin.account),
    session: string(admin.session),
  });
  check(
    nonOwner.reason === 'owner-required',
    'Native AAL2 Admin without original-owner provenance admitted',
  );
  const wrong = json(ownerDecisionSql(), { ...allow.vars, owner: randomUUID() });
  check(wrong.reason === 'owner-required', 'Different account impersonated original owner');
  const cross = json(ownerDecisionSql(), { ...allow.vars, tenant: randomUUID() });
  check(cross.reason === 'owner-required', 'Cross-tenant owner decision accepted');
  const forged = run(
    clone,
    `INSERT INTO platform.s07_tenant_release_event(tenant_id,event_token,decision,proposal_sha256,operator_key,reviewer_key,reason)
 VALUES(:'tenant'::uuid,'s07-owner:forged-event','allow','310495a90c8b5a9689539e222801e3a301e96af07de8428003fb6574c4114157',:'owner',NULL,'Forged owner release test');`,
    scoped,
  );
  check(
    forged.status !== 0 && forged.stderr.includes('S07_VERIFIED_OWNER_REVIEW_REQUIRED'),
    'Forged owner event accepted',
  );
  const activated = json(ownerDecisionSql(), allow.vars);
  check(
    activated.ok === true && activated.approvalMode === 'single-owner',
    'Single owner activation failed',
  );
  check(
    ok(
      clone,
      "SELECT count(*) FROM platform.s07_tenant_release_event WHERE tenant_id=:'tenant'::uuid AND reviewer_key IS NULL AND decision='allow';",
      scoped,
    ) === '1',
    'Owner ledger fabricated reviewer',
  );
  const replay = json(ownerDecisionSql(), allow.vars);
  check(replay.reason === 'review-consumed', 'Owner review replay accepted');
  const old = json(ownerDecisionSql(), approval(session, 'deny').vars);
  check(old.reason === 'stale-review', 'Stale denial accepted');
  const deny = approval(session, 'deny', 's07-owner:' + allow.review.reviewId);
  const disabled = json(ownerDecisionSql(), deny.vars);
  check(disabled.ok === true && disabled.decision === 'deny', 'Single owner disable failed');
  const recorded = json(ownerReconcileSql(), { tenant, review_id: allow.review.reviewId });
  check(
    recorded.currentlyAdmitted === false && record(recorded.event).decision === 'allow',
    'Historical allow incorrectly reported active',
  );
  const denied = json(ownerReconcileSql(), { tenant, review_id: deny.review.reviewId });
  check(
    denied.currentlyAdmitted === false && record(denied.event).decision === 'deny',
    'Denial receipt missing',
  );
  const immutable = run(
    clone,
    "UPDATE platform.s07_verified_owner_review SET decision='allow' WHERE review_id=:'review_id'::uuid;",
    { review_id: deny.review.reviewId },
  );
  check(
    immutable.status !== 0 && immutable.stderr.includes('S07_RELEASE_EVENT_APPEND_ONLY'),
    'Owner approval history mutable',
  );
  ok(clone, "SELECT iam.revoke_browser_session(:'session'::uuid,'s07-owner-qa-revoke');", {
    session,
  });
  const revoked = json(
    ownerDecisionSql(),
    approval(session, 'allow', 's07-owner:' + deny.review.reviewId).vars,
  );
  check(revoked.reason === 'owner-required', 'Revoked owner session still eligible');
  console.log(
    'S07 single original owner signed schema, allow/deny, AAL1/cross-tenant/forged/replay/revoked guards PASS',
  );
} finally {
  if (created) ok('postgres', 'DROP DATABASE ' + clone + ';');
}
