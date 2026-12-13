#!/usr/bin/env node
// Offline verification only. Never connects to PostgreSQL, issues an approval
// event, deploys a Worker, or confers Production authorization.
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import process from 'node:process';

const root = fileURLToPath(new URL('../', import.meta.url));
const project = 'fzwvenbipiaqgexkpuhb';
const purpose = 'school-s07-recurring-fee-release-review-v1';
const sourcePaths = [
  'infra/database/post-integration-migrations/202612080001_S07-01_recurring_fee.sql',
  'infra/database/verification/s07-tenant-release-admission-candidate.sql',
  'infra/database/verification/s07-atomic-writer-gate-candidate.sql',
  'infra/database/verification/s07-http-release-status-candidate.sql',
  'infra/database/verification/s07-authoritative-termly-candidate.sql',
];
const roles = ['operator', 'reviewer'];
const hex = (value, size) =>
  typeof value === 'string' && new RegExp('^[a-f0-9]{' + size + '}$').test(value);
const uuid = (value) =>
  typeof value === 'string' &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value);
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const fields = (value, names) =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.keys(value).length === names.length &&
  names.every((name) => Object.hasOwn(value, name));
const requireValid = (condition, reason) => {
  if (!condition) throw Error(reason);
};
const instant = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value))
    return NaN;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value ? parsed : NaN;
};

// Fixed ordered arrays avoid property-order ambiguity and bind both signer
// identity and role to the exact same review scope.
export function s07AttestationBytes(review, role, accountId) {
  return new TextEncoder().encode(
    JSON.stringify([
      purpose,
      project,
      review.tenantId,
      review.releaseCommit,
      review.proposalSha256,
      review.evidenceSha256,
      review.trustSha256,
      review.reviewId,
      review.issuedAt,
      review.expiresAt,
      review.decision,
      role,
      accountId,
    ]),
  );
}

export function s07ProposalDigest() {
  const sources = sourcePaths.map((file) => [file, digest(readFileSync(path.join(root, file)))]);
  return { sources, proposalSha256: digest(JSON.stringify(sources)) };
}

export function validateS07ReleaseAttestation(review, trustBytes, expected) {
  requireValid(
    expected &&
      uuid(expected.tenantId) &&
      hex(expected.releaseCommit, 40) &&
      hex(expected.proposalSha256, 64) &&
      hex(expected.evidenceSha256, 64) &&
      hex(expected.trustSha256, 64) &&
      Number.isFinite(expected.nowMs),
    'Independent review expectations required',
  );
  requireValid(
    trustBytes instanceof Uint8Array &&
      trustBytes.length <= 65536 &&
      digest(trustBytes) === expected.trustSha256,
    'Independent trust pin mismatch',
  );
  const trust = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(trustBytes));
  requireValid(
    fields(trust, ['schemaVersion', 'projectRef', 'tenantId', 'signers']) &&
      trust.schemaVersion === 1 &&
      trust.projectRef === project &&
      trust.tenantId === expected.tenantId &&
      Array.isArray(trust.signers) &&
      trust.signers.length === 2,
    'Invalid scoped trust registry',
  );
  requireValid(
    fields(review, [
      'schemaVersion',
      'purpose',
      'projectRef',
      'tenantId',
      'releaseCommit',
      'proposalSha256',
      'evidenceSha256',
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
      review.tenantId === expected.tenantId &&
      review.releaseCommit === expected.releaseCommit &&
      review.proposalSha256 === expected.proposalSha256 &&
      review.evidenceSha256 === expected.evidenceSha256 &&
      review.trustSha256 === expected.trustSha256 &&
      uuid(review.reviewId) &&
      review.decision === 'allow' &&
      Array.isArray(review.approvals) &&
      review.approvals.length === 2,
    'Review scope or source mismatch',
  );
  const issued = instant(review.issuedAt);
  const expires = instant(review.expiresAt);
  requireValid(
    issued <= expected.nowMs &&
      expected.nowMs < expires &&
      expires - issued > 0 &&
      expires - issued <= 86400000,
    'Review expired, future-dated or exceeds 24 hours',
  );

  const accounts = new Set();
  const fingerprints = new Set();
  for (const role of roles) {
    const signers = trust.signers.filter((signer) => signer?.role === role);
    const approvals = review.approvals.filter((approval) => approval?.role === role);
    requireValid(
      signers.length === 1 && approvals.length === 1,
      'Independent role signatures required',
    );
    const signer = signers[0];
    const approval = approvals[0];
    requireValid(
      fields(signer, ['role', 'accountId', 'publicKeyPem', 'validFrom', 'validUntil']) &&
        uuid(signer.accountId) &&
        typeof signer.publicKeyPem === 'string' &&
        signer.publicKeyPem.length <= 1024 &&
        /^-----BEGIN PUBLIC KEY-----\n[A-Za-z0-9+/=\n]+-----END PUBLIC KEY-----\n?$/.test(
          signer.publicKeyPem,
        ) &&
        fields(approval, ['role', 'accountId', 'signature']) &&
        approval.accountId === signer.accountId &&
        typeof approval.signature === 'string' &&
        /^[A-Za-z0-9+/]{86}==$/.test(approval.signature),
      'Invalid signer or signature shape',
    );
    requireValid(
      instant(signer.validFrom) <= issued && expires <= instant(signer.validUntil),
      'Signer not trusted throughout review window',
    );
    const key = createPublicKey(signer.publicKeyPem);
    requireValid(key.asymmetricKeyType === 'ed25519', 'Only Ed25519 review keys are supported');
    const fingerprint = digest(key.export({ type: 'spki', format: 'der' }));
    requireValid(
      !accounts.has(signer.accountId) && !fingerprints.has(fingerprint),
      'Signer independence required',
    );
    accounts.add(signer.accountId);
    fingerprints.add(fingerprint);
    const signature = Buffer.from(approval.signature, 'base64');
    requireValid(
      signature.length === 64 &&
        signature.toString('base64') === approval.signature &&
        verify(null, s07AttestationBytes(review, role, signer.accountId), key, signature),
      'Signature verification failed',
    );
  }
  return { status: 'SIGNATURES_VERIFIED_OFFLINE', productionAuthorized: false, applied: false };
}

function main(args) {
  const git = (...params) => execFileSync('git', params, { cwd: root, encoding: 'utf8' }).trim();
  const releaseCommit = git('rev-parse', 'HEAD');
  requireValid(
    git('status', '--porcelain=v1', '--untracked-files=all') === '',
    'Clean exact checkout required',
  );
  const proposal = s07ProposalDigest();
  if (args.length === 1 && args[0] === '--plan') {
    console.log(
      JSON.stringify({
        purpose,
        projectRef: project,
        releaseCommit,
        ...proposal,
        productionAuthorized: false,
        applied: false,
      }),
    );
    return;
  }
  requireValid(
    args.length === 6 && args[0] === '--verify',
    'Use --plan or --verify REVIEW TRUST TENANT TRUST_SHA256 EVIDENCE_SHA256',
  );
  const [, reviewFile, trustFile, tenantId, trustSha256, evidenceSha256] = args;
  const reviewBytes = readFileSync(reviewFile);
  requireValid(reviewBytes.length <= 65536, 'Review exceeds size limit');
  const result = validateS07ReleaseAttestation(
    JSON.parse(reviewBytes.toString('utf8')),
    readFileSync(trustFile),
    {
      tenantId,
      trustSha256,
      evidenceSha256,
      releaseCommit,
      proposalSha256: proposal.proposalSha256,
      nowMs: Date.now(),
    },
  );
  console.log(JSON.stringify(result));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    main(process.argv.slice(2));
  } catch {
    // Invalid external evidence must not echo raw keys, identities or paths.
    console.error(
      'S07 offline review verification blocked. No release or database change performed.',
    );
    process.exitCode = 1;
  }
}
