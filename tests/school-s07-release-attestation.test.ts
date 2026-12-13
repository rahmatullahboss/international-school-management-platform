import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  s07AttestationBytes,
  s07ProposalDigest,
  validateS07ReleaseAttestation,
} from '../scripts/validate-s07-release-attestation.mjs';

const tenant = '2d6a8024-d4ce-4b53-858f-940af3dbb1f1';
const other = '2d6a8024-d4ce-4b53-858f-940af3dbb1f2';
const operator = '2d6a8024-d4ce-4b53-858f-940af3dbb1f3';
const reviewer = '2d6a8024-d4ce-4b53-858f-940af3dbb1f4';
const project = 'fzwvenbipiaqgexkpuhb';
const keys = [generateKeyPairSync('ed25519'), generateKeyPairSync('ed25519')];
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const nowMs = Date.parse('2026-12-13T05:00:00.000Z');

function fixture() {
  const trust = {
    schemaVersion: 1,
    projectRef: project,
    tenantId: tenant,
    signers: ['operator', 'reviewer'].map((role, i) => ({
      role,
      accountId: i === 0 ? operator : reviewer,
      publicKeyPem: keys[i].publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      validFrom: '2026-12-12T00:00:00.000Z',
      validUntil: '2026-12-14T00:00:00.000Z',
    })),
  };
  const expected = {
    tenantId: tenant,
    releaseCommit: 'a'.repeat(40),
    proposalSha256: 'b'.repeat(64),
    evidenceSha256: 'c'.repeat(64),
    trustSha256: '',
    nowMs,
  };
  const review = {
    schemaVersion: 1,
    purpose: 'school-s07-recurring-fee-release-review-v1',
    projectRef: project,
    tenantId: tenant,
    releaseCommit: expected.releaseCommit,
    proposalSha256: expected.proposalSha256,
    evidenceSha256: expected.evidenceSha256,
    trustSha256: '',
    reviewId: '2d6a8024-d4ce-4b53-858f-940af3dbb1f5',
    issuedAt: '2026-12-13T04:00:00.000Z',
    expiresAt: '2026-12-13T10:00:00.000Z',
    decision: 'allow',
    approvals: [
      { role: 'operator', accountId: operator, signature: '' },
      { role: 'reviewer', accountId: reviewer, signature: '' },
    ],
  };
  let trustBytes = new Uint8Array(0);
  function reseal(sameKey = false) {
    trustBytes = new TextEncoder().encode(JSON.stringify(trust));
    expected.trustSha256 = digest(trustBytes);
    review.trustSha256 = expected.trustSha256;
    for (const [i, approval] of review.approvals.entries()) {
      approval.signature = sign(
        null,
        s07AttestationBytes(review, approval.role, approval.accountId),
        keys[sameKey ? 0 : i].privateKey,
      ).toString('base64');
    }
  }
  reseal();
  return {
    review,
    trust,
    expected,
    reseal,
    validate: () => validateS07ReleaseAttestation(review, trustBytes, expected),
  };
}

describe('S07 offline identity-bound review evidence (not release authorization)', () => {
  it('verifies independent Ed25519 attestations without granting Production access', () => {
    expect(fixture().validate()).toEqual({
      status: 'SIGNATURES_VERIFIED_OFFLINE',
      productionAuthorized: false,
      applied: false,
    });
  });
  it('pins all five reviewed candidate SQL files in order', () => {
    const proposal = s07ProposalDigest();
    expect(proposal.sources).toHaveLength(5);
    expect(proposal.sources[0][1]).toBe(
      '310495a90c8b5a9689539e222801e3a301e96af07de8428003fb6574c4114157',
    );
    expect(proposal.proposalSha256).toMatch(/^[a-f0-9]{64}$/);
  });
  it('rejects an unpinned or substituted trust registry', () => {
    const f = fixture();
    f.expected.trustSha256 = '0'.repeat(64);
    expect(f.validate).toThrow('Independent trust pin mismatch');
  });
  for (const field of ['releaseCommit', 'proposalSha256', 'evidenceSha256'] as const) {
    it('rejects independent ' + field + ' mismatch even with valid signatures', () => {
      const f = fixture();
      f.expected[field] = 'd'.repeat(f.expected[field].length);
      expect(f.validate).toThrow();
    });
  }
  it('rejects cross-tenant scope even when correctly signed', () => {
    const f = fixture();
    f.review.tenantId = other;
    f.reseal();
    expect(f.validate).toThrow();
  });
  it('rejects a different project or decision', () => {
    const f = fixture();
    f.review.projectRef = 'unapproved-project';
    f.reseal();
    expect(f.validate).toThrow();
    f.review.projectRef = project;
    f.review.decision = 'deny';
    f.reseal();
    expect(f.validate).toThrow();
  });
  it('rejects changes to signed review ID or timestamps', () => {
    const f = fixture();
    f.review.reviewId = other;
    expect(f.validate).toThrow('Signature verification failed');
    f.reseal();
    f.review.expiresAt = '2026-12-13T11:00:00.000Z';
    expect(f.validate).toThrow('Signature verification failed');
  });
  it('rejects missing approval, invalid signatures, and role swaps', () => {
    const f = fixture();
    const removed = f.review.approvals.pop();
    expect(f.validate).toThrow();
    if (!removed) throw Error('fixture');
    f.review.approvals.push(removed);
    f.review.approvals[0].signature = f.review.approvals[1].signature;
    expect(f.validate).toThrow();
    f.reseal();
    f.review.approvals[0].role = 'reviewer';
    expect(f.validate).toThrow();
  });
  it('rejects two roles attributed to the same account', () => {
    const f = fixture();
    f.trust.signers[1].accountId = operator;
    f.review.approvals[1].accountId = operator;
    f.reseal();
    expect(f.validate).toThrow('Signer independence required');
  });
  it('rejects two account identities using the same public key', () => {
    const f = fixture();
    f.trust.signers[1].publicKeyPem = f.trust.signers[0].publicKeyPem;
    f.reseal(true);
    expect(f.validate).toThrow('Signer independence required');
  });
  it('rejects expired, future, and overly long reviews', () => {
    const f = fixture();
    f.expected.nowMs = Date.parse(f.review.expiresAt);
    expect(f.validate).toThrow();
    f.expected.nowMs = nowMs - 7200000;
    expect(f.validate).toThrow();
    f.expected.nowMs = nowMs;
    f.review.expiresAt = '2026-12-14T05:00:00.000Z';
    f.reseal();
    expect(f.validate).toThrow();
  });
  it('rejects keys that expire within the review window', () => {
    const f = fixture();
    f.trust.signers[1].validUntil = '2026-12-13T06:00:00.000Z';
    f.reseal();
    expect(f.validate).toThrow('Signer not trusted throughout review window');
  });
  it('rejects unknown fields rather than treating them as additional permission', () => {
    const f = fixture();
    Object.assign(f.review, { productionAuthorized: true });
    expect(f.validate).toThrow();
  });
});
