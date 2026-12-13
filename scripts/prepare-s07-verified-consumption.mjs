// Pure verification-to-consumption bridge. No connection, deployment or
// production authorization is performed here. The caller must independently
// establish the target, current trust registry and authenticated sessions.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  s07ProposalDigest,
  validateS07ReleaseAttestation,
} from './validate-s07-release-attestation.mjs';

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const pin = '860c05feed7f51600570fd0c3d2baef6474dbd6d3e8296096d3a7dd178ebe641';
const source = new URL(
  '../infra/database/verification/s07-signed-review-consumption-candidate.sql',
  import.meta.url,
);
const uuid = (value) =>
  typeof value === 'string' &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value);
const exact = (value, keys) =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.keys(value).length === keys.length &&
  keys.every((key) => Object.hasOwn(value, key));
function requireValid(condition, reason) {
  if (!condition) throw Error(reason);
}
function parse(bytes) {
  requireValid(
    bytes instanceof Uint8Array && bytes.length > 0 && bytes.length <= 65536,
    'Invalid bounded evidence bytes',
  );
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

/**
 * expected contains independent target/commit/trust/evidence pins, current
 * clock and the two session identities resolved by the trusted caller, not
 * from the submitted review packet. PostgreSQL rechecks session validity and
 * permissions while consuming the immutable review.
 */
export function prepareS07VerifiedConsumption(reviewBytes, trustBytes, evidenceBytes, expected) {
  requireValid(hash(readFileSync(source)) === pin, 'Consumption candidate source drift');
  requireValid(
    expected?.proposalSha256 === s07ProposalDigest().proposalSha256,
    'Reviewed proposal source drift',
  );
  const review = parse(reviewBytes);
  const evidence = parse(evidenceBytes);
  requireValid(hash(evidenceBytes) === expected.evidenceSha256, 'Evidence bytes mismatch');
  requireValid(
    exact(evidence, [
      'schemaVersion',
      'purpose',
      'projectRef',
      'tenantId',
      'releaseCommit',
      'reviewId',
      'consumptionSha256',
      'sessions',
    ]) &&
      evidence.schemaVersion === 1 &&
      evidence.purpose === 'school-s07-consumption-evidence-v1' &&
      evidence.projectRef === 'fzwvenbipiaqgexkpuhb' &&
      evidence.tenantId === expected.tenantId &&
      evidence.releaseCommit === expected.releaseCommit &&
      evidence.reviewId === review.reviewId &&
      evidence.consumptionSha256 === pin &&
      Array.isArray(evidence.sessions) &&
      evidence.sessions.length === 2 &&
      Array.isArray(expected.sessions) &&
      expected.sessions.length === 2,
    'Invalid scoped consumption evidence',
  );
  validateS07ReleaseAttestation(review, trustBytes, expected);
  const sessions = ['operator', 'reviewer'].map((role) => {
    const signed = evidence.sessions.filter((s) => s?.role === role);
    const authenticated = expected.sessions.filter((s) => s?.role === role);
    const approval = review.approvals.find((a) => a.role === role);
    requireValid(
      signed.length === 1 &&
        authenticated.length === 1 &&
        exact(signed[0], ['role', 'accountId', 'sessionId']) &&
        exact(authenticated[0], ['role', 'accountId', 'sessionId']) &&
        uuid(signed[0].sessionId) &&
        signed[0].accountId === approval.accountId &&
        authenticated[0].accountId === signed[0].accountId &&
        authenticated[0].sessionId === signed[0].sessionId,
      'Authenticated session does not match signed evidence',
    );
    return signed[0];
  });
  requireValid(sessions[0].sessionId !== sessions[1].sessionId, 'Independent sessions required');
  // Canonical digest is insensitive to packet JSON formatting/key ordering.
  // Review ID remains globally unique in the database regardless of encoding.
  const packetSha256 = hash(
    JSON.stringify([
      review.purpose,
      review.projectRef,
      review.tenantId,
      review.releaseCommit,
      review.proposalSha256,
      review.evidenceSha256,
      review.trustSha256,
      review.reviewId,
      review.issuedAt,
      review.expiresAt,
      review.decision,
      ...sessions.map((s) => [
        s.role,
        s.accountId,
        review.approvals.find((a) => a.role === s.role).signature,
      ]),
    ]),
  );
  return Object.freeze({
    status: 'VERIFIED_CONSUMPTION_ARGUMENTS',
    productionAuthorized: false,
    applied: false,
    args: Object.freeze([
      review.reviewId,
      review.tenantId,
      sessions[0].accountId,
      sessions[1].accountId,
      sessions[0].sessionId,
      sessions[1].sessionId,
      review.releaseCommit,
      review.proposalSha256,
      review.evidenceSha256,
      review.trustSha256,
      packetSha256,
      review.issuedAt,
      review.expiresAt,
    ]),
  });
}
